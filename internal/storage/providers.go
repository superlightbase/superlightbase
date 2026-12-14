package storage

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"io"
	"log/slog"
	"net/http"
	"syscall"
	"time"

	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/go-chi/chi/v5"
)

type usage struct {
	Count int64 `json:"count"`
	Size  int64 `json:"size"`
}

func (s *Store) providers(ctx context.Context) (map[string]any, error) {
	var local, cloud, other usage
	target := ""
	out := map[string]any{"local": &local, "cloud": &cloud, "other": &other}
	if r := s.remote; r != nil {
		target = r.target
		out["provider"] = r.provider
		out["bucket"] = r.bucket
	}
	var fs syscall.Statfs_t
	if syscall.Statfs(s.root.Name(), &fs) == nil {
		out["free"] = uint64(fs.Bavail) * uint64(fs.Bsize)
		out["capacity"] = uint64(fs.Blocks) * uint64(fs.Bsize)
	}
	err := s.db.QueryRowContext(ctx, `SELECT
 count(*) FILTER (WHERE target='local'), coalesce(sum(size_bytes) FILTER (WHERE target='local'),0),
 count(*) FILTER (WHERE target=$1), coalesce(sum(size_bytes) FILTER (WHERE target=$1),0),
 count(*) FILTER (WHERE target NOT IN ('local',$1)), coalesce(sum(size_bytes) FILTER (WHERE target NOT IN ('local',$1)),0)
 FROM slb_storage.files`, target).Scan(&local.Count, &local.Size, &cloud.Count, &cloud.Size, &other.Count, &other.Size)
	return out, err
}

func (s *Store) checkS3(w http.ResponseWriter, r *http.Request) {
	if s.remote == nil {
		fail(w, 409, "S3 belum dikonfigurasi.")
		return
	}
	start := time.Now()
	_, err := s.remote.client.HeadBucket(r.Context(), &s3.HeadBucketInput{Bucket: &s.remote.bucket})
	if err != nil {
		fail(w, 503, "Bucket tidak dapat diperiksa. Periksa koneksi dan izin HeadBucket.")
		return
	}
	send(w, 200, map[string]any{"ms": time.Since(start).Milliseconds()})
}

// Serialize moves and deletes for this file. Keep the local source until the
// verified remote copy has been committed. Never guess an uncertain commit.
func (s *Store) migrate(w http.ResponseWriter, r *http.Request) {
	b, id := chi.URLParam(r, "bucket"), chi.URLParam(r, "id")
	if !bucketName.MatchString(b) || !objectID.MatchString(id) {
		report(w, sql.ErrNoRows)
		return
	}
	if s.remote == nil {
		fail(w, 409, "S3 belum dikonfigurasi.")
		return
	}
	var input struct{ Confirm string }
	if !jsonBody(w, r, &input) {
		return
	}
	if input.Confirm != id {
		fail(w, 400, "Konfirmasi file diperlukan.")
		return
	}
	ctx := r.Context()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		report(w, err)
		return
	}
	defer tx.Rollback()
	var target, sum string
	var size int64
	err = tx.QueryRowContext(ctx, "SELECT target,sha256,size_bytes FROM slb_storage.files WHERE bucket=$1 AND id=$2 FOR UPDATE", b, id).Scan(&target, &sum, &size)
	if err != nil {
		report(w, err)
		return
	}
	if target != "local" {
		fail(w, 409, "File sudah berada di S3.")
		return
	}
	src, err := s.root.Open(id)
	if err != nil {
		report(w, err)
		return
	}
	defer src.Close()
	digest := sha256.New()
	n, err := io.Copy(digest, io.LimitReader(src, size+1))
	if err != nil || n != size || hex.EncodeToString(digest.Sum(nil)) != sum {
		fail(w, 409, "Isi file lokal berubah. Migrasi dibatalkan.")
		return
	}
	dest := s.remote.target
	if err = s.remote.put(ctx, id, src, size); err != nil {
		report(w, err)
		return
	}
	keep := false
	defer func() {
		if !keep {
			cleanup, cancel := context.WithTimeout(context.Background(), 6*time.Second)
			defer cancel()
			if err := s.removeRemote(cleanup, dest, id); err != nil {
				slog.Warn("Pembersihan migrasi S3 gagal", "object", id)
			}
		}
	}()
	copyFile, err := s.openFile(ctx, dest, id, size, sum)
	if err != nil {
		fail(w, 503, "Verifikasi S3 gagal. File lokal dipertahankan.")
		return
	}
	copyFile.Close()
	if _, err = tx.ExecContext(ctx, "UPDATE slb_storage.files SET target=$1 WHERE id=$2", dest, id); err != nil {
		report(w, err)
		return
	}
	keep = true
	if err = tx.Commit(); err != nil {
		fail(w, 503, "Status migrasi belum pasti. Muat ulang daftar file.")
		return
	}
	err = s.root.Remove(id)
	send(w, 200, map[string]bool{"local_retained": err != nil})
}
