package server

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"
	ratelimit "golang.org/x/time/rate"
	"superlightbase/internal/auth"
	"superlightbase/internal/config"
	"superlightbase/migrations"
)

type setupInput struct {
	Project, Database, User, Password, Email, OwnerPassword string
	Port, Connections                                       int
}

var dbName = regexp.MustCompile("^[a-z][a-z0-9_]{0,62}$")

func (in setupInput) valid() bool {
	return in.Port > 0 && in.Port <= 65535 && in.Connections >= 1 && in.Connections <= 100 &&
		dbName.MatchString(in.Database) && in.User != "" && len(in.User) <= 63 && len(in.Password) <= 1024 &&
		!strings.ContainsAny(in.User+in.Password, "\x00\r\n") && in.Project != "" && utf8.RuneCountInString(in.Project) <= 64 &&
		!strings.ContainsAny(in.Project, "\x00\r\n")
}

func (in setupInput) dsn(database string) string {
	u := url.URL{Scheme: "postgresql", Host: net.JoinHostPort("127.0.0.1", strconv.Itoa(in.Port)), Path: "/" + database, User: url.User(in.User), RawQuery: "sslmode=disable"}
	if in.Password != "" {
		u.User = url.UserPassword(in.User, in.Password)
	}
	return u.String()
}

type setupHandler struct {
	mu                sync.Mutex
	path, host, token string
	port              int
	expires           time.Time
	limit             *ratelimit.Limiter
	files             http.Handler
	done              chan error
	closed            bool
}

func missing(path string) bool {
	_, err := os.Lstat(path)
	return errors.Is(err, os.ErrNotExist)
}

// Setup is an explicit, short-lived CLI mode. Core never mounts these handlers.
func Setup(ctx context.Context, path string, port uint16, out io.Writer) error {
	if !missing(path) {
		return errors.New("konfigurasi sudah ada atau tidak dapat diperiksa, gunakan slb start atau direktori baru")
	}
	for _, key := range []string{"SLB_DATABASE_URL", "SLB_DATABASE_PASSWORD_FILE", "SLB_PORT", "SLB_MAX_CONNECTIONS", "SLB_API_KEY", "SLB_API_KEY_FILE", "SLB_STORAGE_DIR", "SLB_STORAGE_BACKEND", "PGSERVICE"} {
		if _, ok := os.LookupEnv(key); ok {
			return fmt.Errorf("setup lokal memerlukan lingkungan tanpa %s", key)
		}
	}
	listener, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1), Port: int(port)})
	if err != nil {
		return err
	}
	defer listener.Close()
	// Retain the original socket across the switch to Core. Shutdown closes the copy.
	file, err := listener.File()
	if err != nil {
		return err
	}
	temporary, err := net.FileListener(file)
	file.Close()
	if err != nil {
		return err
	}
	defer temporary.Close()
	assets, err := fs.Sub(studioFS, "dist")
	if err != nil {
		return err
	}
	if _, err = fs.Stat(assets, "index.html"); err != nil {
		return errors.New("build Studio terlebih dahulu")
	}
	w := &setupHandler{
		path: path, host: listener.Addr().String(), port: listener.Addr().(*net.TCPAddr).Port,
		token: rand.Text() + rand.Text(), expires: time.Now().Add(15 * time.Minute),
		files: http.FileServer(http.FS(assets)), limit: ratelimit.NewLimiter(1, 8),
		done: make(chan error, 1),
	}
	srv := &http.Server{Handler: w, ReadHeaderTimeout: 3 * time.Second, ReadTimeout: 8 * time.Second, WriteTimeout: 55 * time.Second, IdleTimeout: 15 * time.Second}
	fmt.Fprintf(out, "Buka tautan privat ini dalam 15 menit. Jangan bagikan.\nhttp://%s/setup#%s\n", w.host, w.token)
	exited := make(chan error, 1)
	go func() { exited <- srv.Serve(temporary) }()
	timer := time.NewTimer(time.Until(w.expires))
	defer timer.Stop()

	select {
	case err = <-exited:
		return err
	case <-ctx.Done():
		srv.Close()
		return ctx.Err()
	case <-timer.C:
		err = errors.New("waktu penyiapan habis, jalankan slb setup kembali")
	case err = <-w.done:
	}
	shutdown, stop := context.WithTimeout(context.Background(), 55*time.Second)
	defer stop()
	if e := srv.Shutdown(shutdown); e != nil {
		srv.Close()
		return e
	}
	// A request accepted before expiry may have finished during shutdown.
	select {
	case err = <-w.done:
	default:
	}
	if err != nil {
		return err
	}
	cfg, err := config.Load(path)
	if err != nil {
		return err
	}
	return runCore(ctx, cfg, listener)
}

func (s *setupHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
	if r.Host != s.host {
		http.Error(w, "Local only", 403)
		return
	}
	if r.Method == "GET" && (r.URL.Path == "/setup" || strings.HasPrefix(r.URL.Path, "/assets/")) {
		if r.URL.Path == "/setup" {
			r.URL.Path = "/"
		}
		s.files.ServeHTTP(w, r)
		return
	}
	fail := func(status int, key string) { respond(w, status, map[string]string{"error": key}) }
	finish := r.URL.Path == "/setup/finish"
	if r.Method != "POST" || (!finish && r.URL.Path != "/setup/check") {
		http.NotFound(w, r)
		return
	}
	if r.Header.Get("Origin") != "http://"+s.host || r.Header.Get("Content-Type") != "application/json" || subtle.ConstantTimeCompare([]byte(r.Header.Get("X-SLB-Setup")), []byte(s.token)) != 1 {
		fail(403, "link")
		return
	}
	if !s.mu.TryLock() {
		fail(409, "busy")
		return
	}
	defer s.mu.Unlock()
	if s.closed || time.Now().After(s.expires) {
		fail(410, "link")
		return
	}
	if !s.limit.Allow() {
		fail(429, "busy")
		return
	}
	if !missing(s.path) {
		fail(409, "config")
		return
	}
	var in setupInput
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 12<<10))
	dec.DisallowUnknownFields()
	if dec.Decode(&in) != nil || dec.Decode(new(any)) != io.EOF {
		fail(400, "invalid")
		return
	}
	in.Project = strings.TrimSpace(in.Project)
	in.User = strings.TrimSpace(in.User)
	in.Email = strings.ToLower(strings.TrimSpace(in.Email))
	if !in.valid() {
		fail(400, "invalid")
		return
	}
	if finish && auth.ValidateOwner(in.Email, in.OwnerPassword) != nil {
		fail(400, "owner")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
	defer cancel()
	conn, err := pgx.Connect(ctx, in.dsn("postgres"))
	if err != nil {
		fail(422, "connect")
		return
	}
	defer conn.Close(context.Background())
	var exists, permitted bool
	var version string
	err = conn.QueryRow(ctx, `SELECT EXISTS(SELECT FROM pg_catalog.pg_database WHERE datname=$1),
 rolcreatedb OR rolsuper,split_part(current_setting('server_version'),' ',1)
 FROM pg_catalog.pg_roles WHERE rolname=current_user`, in.Database).Scan(&exists, &permitted, &version)
	if err != nil {
		fail(422, "connect")
		return
	}
	if exists {
		fail(409, "exists")
		return
	}
	if !permitted {
		fail(403, "permission")
		return
	}
	if !finish {
		respond(w, 200, map[string]string{"version": version})
		return
	}
	// Stage credentials privately on the same filesystem before creating anything.
	cfg := config.Config{DatabaseURL: in.dsn(in.Database), MaxConnections: in.Connections, Project: in.Project, Port: s.port}
	dir, err := os.MkdirTemp(filepath.Dir(s.path), ".slb-init-*")
	if err != nil {
		fail(500, "directory")
		return
	}
	defer os.Remove(dir)
	staged := filepath.Join(dir, "config")
	if err = config.InitProject(staged, cfg); err != nil {
		fail(500, "directory")
		return
	}
	defer os.Remove(staged)
	if !missing(s.path) {
		fail(409, "config")
		return
	}
	if _, err = conn.Exec(ctx, "CREATE DATABASE "+pgx.Identifier{in.Database}.Sanitize()+" TEMPLATE template0 ENCODING 'UTF8'"); err != nil {
		fail(409, "create")
		return
	}
	s.closed = true
	result := errors.New("konfigurasi dibuat, periksa database lalu jalankan slb start dan slb studio-admin")
	defer func() { s.done <- result }()
	if os.Link(staged, s.path) != nil {
		result = errors.New("database dibuat, konfigurasi gagal disimpan. Periksa folder proyek")
		fail(500, "save")
		return
	}
	// Once the database exists, finish initialization even if the tab closes.
	initCtx, stop := context.WithTimeout(context.Background(), 30*time.Second)
	defer stop()
	pg, err := pgx.ParseConfig(cfg.DatabaseURL)
	if err != nil {
		fail(500, "initialize")
		return
	}
	pg.RuntimeParams["search_path"] = "pg_catalog,public"
	db := stdlib.OpenDB(*pg)
	defer db.Close()
	if _, err = migrations.Apply(initCtx, db); err != nil {
		fail(500, "initialize")
		return
	}
	if auth.SetStudioOwner(initCtx, cfg.DatabaseURL, in.Email, in.OwnerPassword, false) != nil {
		fail(500, "initialize")
		return
	}
	result = nil
	respond(w, 201, map[string]bool{"ok": true})
}
