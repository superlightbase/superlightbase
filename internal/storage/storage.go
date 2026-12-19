// Package storage keeps file metadata in PostgreSQL and bytes on disk or in S3.
package storage

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base32"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"mime"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

const MaxSize = 8 << 20

var bucketName = regexp.MustCompile("^[a-z][a-z0-9_-]{0,62}$")
var objectID = regexp.MustCompile("^[A-Z2-7]{26}$")

type Store struct {
	backups *backups
	db      *sql.DB
	root    *os.Root
	remote  *remote
}

func Open(db *sql.DB, path string) (*Store, error) {
	remote, err := configure()
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(path, 0700); err != nil {
		return nil, err
	}
	root, err := os.OpenRoot(path)
	if err != nil {
		return nil, err
	}
	return &Store{db: db, root: root, remote: remote}, nil
}
func (s *Store) Close() error {
	if m := s.backups; m != nil {
		m.cancel()
		m.wg.Wait()
	}
	return s.root.Close()
}

func send(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(data)
}
func fail(w http.ResponseWriter, status int, msg string) {
	send(w, status, map[string]string{"error": msg})
}
func report(w http.ResponseWriter, err error) {
	var pg *pgconn.PgError
	switch {
	case errors.Is(err, sql.ErrNoRows):
		fail(w, 404, "Bucket atau file tidak ditemukan.")
	case errors.As(err, &pg) && pg.Code == "23505":
		fail(w, 409, "Nama sudah digunakan.")
	case errors.As(err, &pg) && pg.Code == "23503":
		fail(w, 409, "Bucket masih berisi file.")
	default:
		fail(w, 503, "Penyimpanan tidak tersedia.")
	}
}

func jsonBody(w http.ResponseWriter, r *http.Request, value any) bool {
	kind, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	d.DisallowUnknownFields()
	if kind != "application/json" || d.Decode(value) != nil || d.Decode(new(any)) != io.EOF {
		fail(w, 400, "Periksa format JSON.")
		return false
	}
	return true
}
func validName(name string) bool {
	if name == "" || name == "." || name == ".." || len(name) > 255 || !utf8.ValidString(name) || strings.TrimSpace(name) != name || strings.ContainsAny(name, "/\\:") {
		return false
	}
	for _, r := range name {
		if unicode.IsControl(r) || unicode.Is(unicode.Cf, r) {
			return false
		}
	}
	return true
}

func (s *Store) bucket(w http.ResponseWriter, r *http.Request) {
	name := chi.URLParam(r, "bucket")
	var input struct{ Name, Access string }
	var query string
	var args []any
	switch r.Method {
	case "POST", "PATCH":
		if !jsonBody(w, r, &input) {
			return
		}
		if r.Method == "POST" {
			name = input.Name
			if input.Access == "" {
				input.Access = "private"
			}
			query = "INSERT INTO slb_storage.buckets(name,access) VALUES($1,$2) RETURNING name"
		} else {
			query = "UPDATE slb_storage.buckets SET access=$2 WHERE name=$1 RETURNING name"
		}
		if !bucketName.MatchString(name) || (input.Access != "private" && input.Access != "read" && input.Access != "upload") {
			fail(w, 400, "Nama atau izin bucket tidak valid.")
			return
		}
		args = []any{name, input.Access}
	case "DELETE":
		query = "DELETE FROM slb_storage.buckets WHERE name=$1 RETURNING name"
		args = []any{name}
	}
	if err := s.db.QueryRowContext(r.Context(), query, args...).Scan(&name); err != nil {
		report(w, err)
		return
	}
	send(w, 200, map[string]string{"name": name})
}

type bucket struct {
	Name   string `json:"name"`
	Access string `json:"access"`
	Count  int64  `json:"count"`
	Size   int64  `json:"size"`
}

func (s *Store) catalog(w http.ResponseWriter, r *http.Request) {
	rows, err := s.db.QueryContext(r.Context(), `SELECT b.name,b.access,count(f.id),coalesce(sum(f.size_bytes),0)
 FROM slb_storage.buckets b LEFT JOIN slb_storage.files f ON f.bucket=b.name
 GROUP BY b.name ORDER BY b.name`)
	if err != nil {
		report(w, err)
		return
	}
	defer rows.Close()
	list := []bucket{}
	for rows.Next() {
		var b bucket
		if err = rows.Scan(&b.Name, &b.Access, &b.Count, &b.Size); err != nil {
			report(w, err)
			return
		}
		list = append(list, b)
	}
	if err = rows.Err(); err != nil {
		report(w, err)
		return
	}
	name := r.URL.Query().Get("bucket")
	if name == "" && len(list) > 0 {
		name = list[0].Name
	}
	s.list(w, r, name, true, list)
}

func (s *Store) list(w http.ResponseWriter, r *http.Request, name string, admin bool, buckets []bucket) {
	q := r.URL.Query()
	offset, err := strconv.Atoi(q.Get("offset"))
	if !q.Has("offset") {
		offset = 0
		err = nil
	}
	if err != nil || offset < 0 || len(q.Get("q")) > 255 {
		fail(w, 400, "Filter tidak valid.")
		return
	}
	active := ""
	if s.remote != nil {
		active = s.remote.target
	}
	rows, err := s.db.QueryContext(r.Context(), `SELECT json_build_object('id',f.id,'name',f.name,'size',f.size_bytes,'created',f.created_at,'sha256',f.sha256,'restricted',f.restricted,'backend',split_part(f.target,':',1),'available',f.target='local' OR f.target=$5)
 FROM slb_storage.files f JOIN slb_storage.buckets b ON b.name=f.bucket
 WHERE f.bucket=$1 AND ($2 OR (b.access<>'private' AND NOT f.restricted)) AND strpos(lower(f.name),lower($3))>0
 ORDER BY f.created_at DESC,f.id LIMIT 21 OFFSET $4`, name, admin, q.Get("q"), offset, active)
	if err != nil {
		report(w, err)
		return
	}
	defer rows.Close()
	files := []json.RawMessage{}
	for rows.Next() {
		var data []byte
		if err = rows.Scan(&data); err != nil {
			report(w, err)
			return
		}
		files = append(files, data)
	}
	if err = rows.Err(); err != nil {
		report(w, err)
		return
	}
	result := map[string]any{"files": files[:min(len(files), 20)], "more": len(files) > 20}
	if admin {
		stats, err := s.providers(r.Context())
		if err != nil {
			report(w, err)
			return
		}
		result["providers"] = stats
		result["bucket"] = name
		result["buckets"] = buckets
		result["max_size"] = MaxSize
		result["backend"] = "local"
		if s.remote != nil {
			result["backend"] = "s3"
		}
	}
	send(w, 200, result)
}

func (s *Store) upload(w http.ResponseWriter, r *http.Request, b string, admin bool) {
	name, err := url.PathUnescape(r.Header.Get("X-File-Name"))
	if err != nil || !validName(name) {
		fail(w, 400, "Nama file tidak valid.")
		return
	}
	restricted := r.Header.Get("X-Restricted")
	if restricted != "" && (!admin || restricted != "true") {
		fail(w, 400, "Izin file tidak valid.")
		return
	}
	if r.ContentLength > MaxSize {
		fail(w, 413, "Batas file 8 MiB.")
		return
	}
	var key [16]byte
	rand.Read(key[:])
	id := base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(key[:])
	remote := s.remote
	if choice := r.Header.Get("X-Storage-Backend"); choice != "" {
		if !admin {
			fail(w, 403, "Hanya admin dapat memilih penyimpanan.")
			return
		}
		switch choice {
		case "local":
			remote = nil
		case "s3":
			if remote == nil {
				fail(w, 409, "S3 belum dikonfigurasi.")
				return
			}
		default:
			fail(w, 400, "Tujuan tidak valid.")
			return
		}
	}
	target := "local"
	var f *os.File
	if remote == nil {
		if !s.sameDirectory() {
			report(w, unavailable)
			return
		}
		f, err = s.root.OpenFile(id, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	} else {
		target = remote.target
		f, err = os.CreateTemp("", "slb-upload-*")
		if err == nil {
			defer f.Close()
			err = os.Remove(f.Name())
		}
	}
	if err != nil {
		report(w, err)
		return
	}
	keep, published := false, false
	defer func() {
		if keep {
			return
		}
		if target == "local" {
			s.root.Remove(id)
		} else if published {
			ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
			defer cancel()
			if err := s.removeRemote(ctx, target, id); err != nil {
				slog.Warn("Pembersihan objek S3 gagal", "object", id)
			}
		}
	}()
	digest := sha256.New()
	n, err := io.Copy(io.MultiWriter(f, digest), http.MaxBytesReader(w, r.Body, MaxSize))
	var closeErr error
	if remote == nil {
		if err == nil {
			err = f.Sync()
		}
		closeErr = f.Close()
	}
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) {
		fail(w, 413, "Batas file 8 MiB.")
		return
	}
	if err != nil || closeErr != nil {
		fail(w, 503, "Unggahan gagal.")
		return
	}
	if n == 0 {
		fail(w, 400, "File kosong.")
		return
	}
	if remote != nil {
		if err = remote.put(r.Context(), id, f, n); err != nil {
			report(w, err)
			return
		}
		published = true
	}
	if remote == nil && !s.sameDirectory() {
		report(w, unavailable)
		return
	}
	// Check permissions again after streaming, before publishing metadata.
	sum := hex.EncodeToString(digest.Sum(nil))
	result, err := s.db.ExecContext(r.Context(), `INSERT INTO slb_storage.files(id,bucket,name,size_bytes,sha256,restricted,target)
 SELECT $1,name,$3,$4,$5,$6,$8 FROM slb_storage.buckets WHERE name=$2 AND ($7 OR access='upload')`, id, b, name, n, sum, restricted == "true", admin, target)
	if err != nil {
		// A transport failure may occur after PostgreSQL has committed. Don't
		// remove a file on an uncertain commit.
		var pg *pgconn.PgError
		keep = !errors.As(err, &pg)
		report(w, err)
		return
	}
	if count, _ := result.RowsAffected(); count == 0 {
		fail(w, 403, "Unggahan ditolak.")
		return
	}
	keep = true
	send(w, 201, map[string]any{"id": id, "name": name, "size": n, "sha256": sum})
}

func (s *Store) download(w http.ResponseWriter, r *http.Request, b, id string, admin bool) {
	var name, target, sum string
	var size int64
	err := s.db.QueryRowContext(r.Context(), `SELECT f.name,f.size_bytes,f.target,f.sha256 FROM slb_storage.files f
 JOIN slb_storage.buckets b ON b.name=f.bucket WHERE f.bucket=$1 AND f.id=$2
 AND ($3 OR (b.access<>'private' AND NOT f.restricted))`, b, id, admin).Scan(&name, &size, &target, &sum)
	if err != nil {
		report(w, err)
		return
	}
	f, err := s.openFile(r.Context(), target, id, size, sum)
	if err != nil {
		report(w, err)
		return
	}
	defer f.Close()
	stat, err := f.Stat()
	if err != nil || !stat.Mode().IsRegular() || stat.Size() != size {
		fail(w, 503, "File tidak tersedia.")
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": name}))
	w.Header().Set("Content-Length", strconv.FormatInt(size, 10))
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "sandbox; default-src 'none'")
	io.Copy(w, f)
}

func (s *Store) files(admin bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		b, id := chi.URLParam(r, "bucket"), chi.URLParam(r, "id")
		if !bucketName.MatchString(b) || id != "" && !objectID.MatchString(id) {
			report(w, sql.ErrNoRows)
			return
		}
		var access string
		err := s.db.QueryRowContext(r.Context(), "SELECT access FROM slb_storage.buckets WHERE name=$1", b).Scan(&access)
		if err != nil {
			report(w, err)
			return
		}
		if !admin && (access == "private" || r.Method == "POST" && access != "upload") {
			fail(w, 403, "Akses bucket ditolak.")
			return
		}
		switch r.Method {
		case "GET":
			if id == "" {
				s.list(w, r, b, admin, nil)
			} else {
				s.download(w, r, b, id, admin)
			}
		case "POST":
			s.upload(w, r, b, admin)
		case "PATCH":
			var input struct{ Restricted *bool }
			if !jsonBody(w, r, &input) {
				return
			}
			if input.Restricted == nil {
				fail(w, 400, "Pilih izin file.")
				return
			}
			err = s.db.QueryRowContext(r.Context(), "UPDATE slb_storage.files SET restricted=$3 WHERE bucket=$1 AND id=$2 RETURNING id", b, id, *input.Restricted).Scan(&id)
			if err != nil {
				report(w, err)
				return
			}
			send(w, 200, map[string]bool{"ok": true})
		case "DELETE":
			if err = s.deleteFile(r.Context(), b, id); err != nil {
				report(w, err)
				return
			}
			send(w, 200, map[string]bool{"ok": true})
		}
	}
}

func (s *Store) MountAdmin(r chi.Router) {
	if s.backups != nil {
		s.backups.mount(r)
	}
	r.Get("/storage", s.catalog)
	r.Get("/storage/usage", func(w http.ResponseWriter, r *http.Request) {
		stats, err := s.providers(r.Context())
		if err != nil {
			report(w, err)
			return
		}
		delete(stats, "bucket")
		send(w, 200, stats)
	})
	r.Post("/storage/providers/check", s.checkS3)
	r.Post("/storage/{bucket}/files/{id}/migrate", s.migrate)
	r.Post("/storage", s.bucket)
	r.Patch("/storage/{bucket}", s.bucket)
	r.Delete("/storage/{bucket}", s.bucket)
	handle := s.files(true)
	r.Post("/storage/{bucket}/files", handle)
	r.Get("/storage/{bucket}/files/{id}", handle)
	r.Patch("/storage/{bucket}/files/{id}", handle)
	r.Delete("/storage/{bucket}/files/{id}", handle)
}

func (s *Store) MountApp(r chi.Router, authorized func(http.ResponseWriter, *http.Request) (bool, bool)) {
	files := s.files(false)
	handler := func(w http.ResponseWriter, r *http.Request) {
		app, done := authorized(w, r)
		if done {
			return
		}
		if !app {
			fail(w, 401, "Kunci aplikasi tidak valid.")
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
		defer cancel()
		files(w, r.WithContext(ctx))
	}
	r.Get("/storage/v1/{bucket}/files", handler)
	r.Post("/storage/v1/{bucket}/files", handler)
	r.Get("/storage/v1/{bucket}/files/{id}", handler)
}
