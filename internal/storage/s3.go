package storage

import (
	"context"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/s3"
)

type remote struct {
	client                   *s3.Client
	bucket, target, provider string
}

var unavailable = errors.New("storage target unavailable")

func configure() (*remote, error) {
	switch os.Getenv("SLB_STORAGE_BACKEND") {
	case "", "local":
		return nil, nil
	case "s3":
	default:
		return nil, errors.New("SLB_STORAGE_BACKEND harus local atau s3")
	}
	endpoint := strings.TrimSuffix(os.Getenv("SLB_S3_ENDPOINT"), "/")

	bucket, region := os.Getenv("SLB_S3_BUCKET"), os.Getenv("SLB_S3_REGION")
	provider := os.Getenv("SLB_S3_PROVIDER")
	switch provider {
	case "", "compatible":
		provider = "S3"
	case "emulator":
		provider = "AWS Emulator"
	case "aws":
		provider = "Amazon S3"
		if !regexp.MustCompile("^[a-z0-9-]+$").MatchString(region) {
			return nil, errors.New("region AWS tidak valid")
		}
		endpoint = "https://s3." + region + ".amazonaws.com"
	case "r2":
		provider = "Cloudflare R2"
		account := os.Getenv("SLB_R2_ACCOUNT_ID")
		if !regexp.MustCompile("^[a-f0-9]{32}$").MatchString(account) {
			return nil, errors.New("SLB_R2_ACCOUNT_ID tidak valid")
		}
		region = "auto"
		endpoint = "https://" + account + ".r2.cloudflarestorage.com"
	case "minio":
		provider = "MinIO"
		if region == "" {
			region = "us-east-1"
		}
	default:
		return nil, errors.New("SLB_S3_PROVIDER tidak valid")
	}
	u, err := url.Parse(endpoint)
	key, secret := os.Getenv("SLB_S3_ACCESS_KEY_ID"), os.Getenv("SLB_S3_SECRET_ACCESS_KEY")
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.Path != "" || u.RawQuery != "" || u.Fragment != "" || u.ForceQuery ||
		!regexp.MustCompile("^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$").MatchString(bucket) || region == "" || key == "" || secret == "" {
		return nil, errors.New("periksa endpoint HTTPS, bucket, region dan kredensial SLB_S3")
	}
	tlsConfig := &tls.Config{MinVersion: tls.VersionTLS12}
	if file := os.Getenv("SLB_S3_CA_FILE"); file != "" {
		pem, err := os.ReadFile(file)
		tlsConfig.RootCAs = x509.NewCertPool()
		if err != nil || !tlsConfig.RootCAs.AppendCertsFromPEM(pem) {
			return nil, errors.New("SLB_S3_CA_FILE tidak valid")
		}
	}
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.Proxy = nil
	transport.TLSClientConfig = tlsConfig
	client := s3.New(s3.Options{
		BaseEndpoint: aws.String(endpoint), UsePathStyle: true, Region: region,
		Credentials:      credentials.NewStaticCredentialsProvider(key, secret, os.Getenv("SLB_S3_SESSION_TOKEN")),
		HTTPClient:       &http.Client{Transport: transport, Timeout: 6 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }},
		RetryMaxAttempts: 1, RequestChecksumCalculation: aws.RequestChecksumCalculationWhenRequired,
	})
	return &remote{client, bucket, fmt.Sprintf("s3:%x", sha256.Sum256([]byte(endpoint+"\n"+region+"\n"+bucket))), provider}, nil
}

func objectKey(id string) *string { return aws.String("superlightbase/v1/" + id) }

func (r *remote) put(ctx context.Context, id string, f *os.File, n int64) error {
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return err
	}
	_, err := r.client.PutObject(ctx, &s3.PutObjectInput{Bucket: &r.bucket, Key: objectKey(id), Body: f, ContentLength: &n, IfNoneMatch: aws.String("*")})
	return err
}

// Verify the entire object before sending headers, including when the endpoint
// does not support S3 checksums. Stage only in a private, unlinked temporary file.
func (s *Store) openFile(ctx context.Context, target, id string, size int64, sum string) (*os.File, error) {
	if target == "local" {
		return s.root.Open(id)
	}
	r := s.remote
	if r == nil || target != r.target {
		return nil, unavailable
	}
	obj, err := r.client.GetObject(ctx, &s3.GetObjectInput{Bucket: &r.bucket, Key: objectKey(id)})
	if err != nil {
		return nil, err
	}
	defer obj.Body.Close()
	f, err := os.CreateTemp("", "slb-read-*")
	if err != nil {
		return nil, err
	}
	if err = os.Remove(f.Name()); err != nil {
		f.Close()
		return nil, err
	}
	digest := sha256.New()
	n, err := io.Copy(io.MultiWriter(f, digest), io.LimitReader(obj.Body, size+1))
	if err != nil || n != size || hex.EncodeToString(digest.Sum(nil)) != sum {
		f.Close()
		return nil, unavailable
	}
	if _, err = f.Seek(0, io.SeekStart); err != nil {
		f.Close()
		return nil, err
	}
	return f, nil
}

func (s *Store) removeRemote(ctx context.Context, target, id string) error {
	r := s.remote
	if r == nil || target != r.target {
		return unavailable
	}
	_, err := r.client.DeleteObject(ctx, &s3.DeleteObjectInput{Bucket: &r.bucket, Key: objectKey(id)})
	return err
}

// Keep metadata on S3 errors so an administrator can retry the delete.
func (s *Store) deleteFile(ctx context.Context, b, id string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var target string
	if err = tx.QueryRowContext(ctx, "DELETE FROM slb_storage.files WHERE bucket=$1 AND id=$2 RETURNING target", b, id).Scan(&target); err != nil {
		return err
	}
	if target == "local" {
		if !s.sameDirectory() {
			return unavailable
		}
		err = s.root.Remove(id)
		if errors.Is(err, os.ErrNotExist) {
			err = nil
		}
	} else {
		err = s.removeRemote(ctx, target, id)
	}
	if err != nil {
		return err
	}
	return tx.Commit()
}
