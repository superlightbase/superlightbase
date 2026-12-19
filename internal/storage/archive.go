package storage

import (
	"archive/tar"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"

	"filippo.io/age"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/jackc/pgx/v5"
)

var corrupt = errors.New("arsip atau kunci tidak valid")
var toolsFailed = errors.New("periksa pg_dump, pg_restore, versi PostgreSQL dan hak akses")
var storageFailed = errors.New("periksa koneksi Storage, izin dan SHA-256 file sumber")

// Use a dedicated environment. Credentials must not be in argv or logs.
// This first release supports the local cluster only.
func (m *backups) command(ctx context.Context, db, tool string, args ...string) *exec.Cmd {
	c := exec.CommandContext(ctx, tool, args...)
	c.Env = []string{"PATH=" + os.Getenv("PATH"), "PGHOST=" + m.pg.Host, "PGPORT=" + strconv.Itoa(int(m.pg.Port)), "PGUSER=" + m.pg.User, "PGPASSWORD=" + m.pg.Password, "PGDATABASE=" + db, "PGCONNECT_TIMEOUT=5", "PGAPPNAME=slb-backup", "PGSSLMODE=prefer", "PGPASSFILE=/dev/null"}
	return c
}

func writePrivate(path string, data []byte) error {
	f, err := os.CreateTemp(filepath.Dir(path), ".pending-")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	defer f.Close()
	if _, err = f.Write(data); err != nil {
		return err
	}
	if err = f.Sync(); err != nil {
		return err
	}
	return os.Rename(f.Name(), path)
}

func (m *backups) key(create bool) (string, error) {
	path := filepath.Join(m.dir, "backup.key")
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) && create {
		old, _ := filepath.Glob(filepath.Join(m.dir, "*.age*"))
		if len(old) > 0 {
			return "", corrupt
		}
		data = []byte(rand.Text() + rand.Text())
		err = writePrivate(path, data)
	}
	if err != nil || len(data) < 44 {
		return "", corrupt
	}
	return string(data), nil
}

func addEntry(z *tar.Writer, name string, size int64, r io.Reader, sum string) error {
	if err := z.WriteHeader(&tar.Header{Name: name, Mode: 0600, Size: size}); err != nil {
		return err
	}
	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(z, h), io.LimitReader(r, size+1))
	if err != nil || n != size || sum != "" && hex.EncodeToString(h.Sum(nil)) != sum {
		return storageFailed
	}
	return nil
}

func (m *backups) pack(ctx context.Context, conn *pgx.Conn, dir, id string, out *os.File) error {
	key, err := m.key(true)
	if err != nil {
		return err
	}
	recipient, err := age.NewScryptRecipient(key)
	if err != nil {
		return err
	}
	recipient.SetWorkFactor(14) // random 256-bit key, bounded memory on Pi
	enc, err := age.Encrypt(out, recipient)
	if err != nil {
		return err
	}
	z := tar.NewWriter(enc)
	tx, err := conn.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead})
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	// Hold Storage mutations until every referenced byte has been captured.
	if _, err = tx.Exec(ctx, "LOCK TABLE slb_storage.files IN SHARE MODE"); err != nil {
		return err
	}
	var snapshot string
	if err = tx.QueryRow(ctx, "SELECT pg_export_snapshot()").Scan(&snapshot); err != nil {
		return err
	}
	dump := filepath.Join(dir, "database.dump")
	args := []string{"--no-password", "--format=custom", "--snapshot=" + snapshot, "--file=" + dump}
	for _, table := range []string{"webhooks", "deliveries", "app_keys", "studio_admin_tokens", "studio_admins", "signing_key", "sessions", "refresh_tokens"} {
		args = append(args, "--exclude-table-data=slb_auth."+table)
	}
	if err = m.command(ctx, m.pg.Database, "pg_dump", args...).Run(); err != nil {
		return toolsFailed
	}
	f, err := os.Open(dump)
	if err != nil {
		return err
	}
	defer f.Close()
	stat, err := f.Stat()
	if err != nil {
		return err
	}
	if err = addEntry(z, id+".dump", stat.Size(), f, ""); err != nil {
		return err
	}
	rows, err := tx.Query(ctx, "SELECT id,target,size_bytes,sha256 FROM slb_storage.files ORDER BY id")
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var oid, target, sum string
		var size int64
		if err = rows.Scan(&oid, &target, &size, &sum); err != nil {
			return err
		}
		if !objectID.MatchString(oid) || size < 1 || size > MaxSize {
			return storageFailed
		}
		src, err := m.store.openFile(ctx, target, oid, size, sum)
		if err != nil {
			return storageFailed
		}
		err = addEntry(z, oid, size, src, sum)
		src.Close()
		if err != nil {
			return err
		}
	}
	if err = rows.Err(); err != nil {
		return err
	}
	if err = tx.Commit(ctx); err != nil {
		return err
	}
	if err = z.Close(); err != nil {
		return err
	}
	if err = enc.Close(); err != nil {
		return err
	}
	return out.Sync()
}

func (m *backups) unpack(ctx context.Context, src io.Reader, dir, id string) error {
	key, err := m.key(false)
	if err != nil {
		return err
	}
	identity, err := age.NewScryptIdentity(key)
	if err != nil {
		return err
	}
	identity.SetMaxWorkFactor(14)
	dec, err := age.Decrypt(src, identity)
	if err != nil {
		return corrupt
	}
	z := tar.NewReader(dec)
	for i := 0; ; i++ {
		h, err := z.Next()
		if err == io.EOF && i > 0 {
			break
		}
		if err != nil || h.Typeflag != tar.TypeReg || h.Size < 1 {
			return corrupt
		}
		path := filepath.Join(dir, "database.dump")
		if i == 0 {
			if h.Name != id+".dump" {
				return corrupt
			}
		} else {
			if !objectID.MatchString(h.Name) || h.Size > MaxSize {
				return corrupt
			}
			path = filepath.Join(dir, "files", h.Name)
		}
		f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if err != nil {
			return err
		}
		n, err := io.Copy(f, z)
		closeErr := f.Close()
		if err != nil || n != h.Size || closeErr != nil {
			return corrupt
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
	}
	// Read to authenticated EOF even when tar has already seen its end marker.
	if n, err := io.Copy(io.Discard, dec); err != nil || n != 0 {
		return corrupt
	}
	if m.command(ctx, m.pg.Database, "pg_restore", "--list", filepath.Join(dir, "database.dump")).Run() != nil {
		return corrupt
	}
	return nil
}

func (m *backups) restore(ctx context.Context, conn *pgx.Conn, dir string) (string, error) {
	db := "slb_restore_" + strings.ToLower(rand.Text()[:14])
	if _, err := conn.Exec(ctx, "CREATE DATABASE "+db+" TEMPLATE template0"); err != nil {
		return "", errors.New("tidak dapat membuat database baru, periksa CREATEDB")
	}
	// Never replace or drop an existing database, even on failure.
	failure := fmt.Errorf("pemulihan belum lengkap, periksa database baru %s", db)
	if _, err := conn.Exec(ctx, "REVOKE CONNECT ON DATABASE "+db+" FROM PUBLIC"); err != nil {
		return "", failure
	}
	if err := m.command(ctx, db, "pg_restore", "--no-password", "--single-transaction", "--no-owner", "--dbname="+db, filepath.Join(dir, "database.dump")).Run(); err != nil {
		return "", failure
	}
	cfg := m.pg.Copy()
	cfg.Database = db
	restored, err := pgx.ConnectConfig(ctx, cfg)
	if err != nil {
		return "", failure
	}
	defer restored.Close(ctx)
	rows, err := restored.Query(ctx, "SELECT id,size_bytes,sha256 FROM slb_storage.files")
	if err != nil {
		return "", failure
	}
	for rows.Next() {
		var oid, sum string
		var size int64
		if rows.Scan(&oid, &size, &sum) != nil || !objectID.MatchString(oid) {
			return "", failure
		}
		data, err := os.ReadFile(filepath.Join(dir, "files", oid))
		if err != nil || int64(len(data)) != size || fmt.Sprintf("%x", sha256.Sum256(data)) != sum {
			return "", failure
		}
	}
	if rows.Err() != nil {
		return "", failure
	}
	if _, err = restored.Exec(ctx, "UPDATE slb_storage.files SET target='local'"); err != nil {
		return "", failure
	}
	if err = os.Rename(filepath.Join(dir, "files"), filepath.Join(m.dir, db)); err != nil {
		return "", failure
	}
	return db, nil
}

func backupKey(id string) *string { v := "superlightbase/backups/" + id + ".age"; return &v }

func (m *backups) run(ctx context.Context, j job) (string, error) {
	for _, fallback := range m.pg.Fallbacks {
		if fallback.Host != m.pg.Host || fallback.Port != m.pg.Port {
			return "", toolsFailed
		}
	}
	if m.pg.Host != "localhost" && m.pg.Host != "127.0.0.1" && m.pg.Host != "::1" && !strings.HasPrefix(m.pg.Host, "/") {
		return "", errors.New("backup memerlukan PostgreSQL lokal")
	}
	conn, err := pgx.ConnectConfig(ctx, m.pg.Copy())
	if err != nil {
		return "", toolsFailed
	}
	defer conn.Close(context.Background())
	var locked bool
	if err = conn.QueryRow(ctx, "SELECT pg_try_advisory_lock(834562169)").Scan(&locked); err != nil || !locked {
		return "", errors.New("proses backup lain sedang berjalan")
	}
	dir, err := os.MkdirTemp(m.dir, ".job-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(dir)
	if err = os.Mkdir(filepath.Join(dir, "files"), 0700); err != nil {
		return "", err
	}
	path := filepath.Join(m.dir, j.ID+".age")
	r := m.store.remote
	if j.S3 && r == nil {
		return "", storageFailed
	}
	if j.Action == "create" {
		tmp := filepath.Join(dir, "bundle")
		f, err := os.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_RDWR, 0600)
		if err != nil {
			return "", err
		}
		defer f.Close()
		if err = m.pack(ctx, conn, dir, j.ID, f); err != nil {
			return "", err
		}
		if err = os.Rename(tmp, path); err != nil {
			return "", err
		}
		if j.S3 {
			if _, err = f.Seek(0, 0); err != nil {
				return "", err
			}
			_, err = r.client.PutObject(ctx, &s3.PutObjectInput{Bucket: &r.bucket, Key: backupKey(j.ID), Body: f, IfNoneMatch: ptrStar()})
			if err != nil {
				return "", errors.New("backup lokal tersimpan, penyalinan ke S3 gagal")
			}
			stat, err := f.Stat()
			if err != nil {
				return "", err
			}
			if err = writePrivate(path+".s3", []byte(fmt.Sprintf("%s %d", r.target, stat.Size()))); err != nil {
				return "", err
			}
		}
	}
	var src io.ReadCloser
	if j.S3 {
		marker, err := os.ReadFile(path + ".s3")
		if err != nil || !strings.HasPrefix(string(marker), r.target+" ") {
			return "", storageFailed
		}
		obj, err := r.client.GetObject(ctx, &s3.GetObjectInput{Bucket: &r.bucket, Key: backupKey(j.ID)})
		if err != nil {
			return "", storageFailed
		}
		src = obj.Body
	} else {
		f, err := os.Open(path)
		if err != nil {
			return "", err
		}
		src = f
	}
	defer src.Close()
	if err = os.Remove(filepath.Join(dir, "database.dump")); err != nil && !os.IsNotExist(err) {
		return "", err
	}
	if err = m.unpack(ctx, src, dir, j.ID); err != nil {
		return "", err
	}
	if j.Action == "restore" {
		return m.restore(ctx, conn, dir)
	}
	return "", nil
}
func ptrStar() *string { v := "*"; return &v }
