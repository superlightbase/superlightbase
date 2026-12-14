package storage

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

type job struct {
	Action string `json:"action"`
	ID     string `json:"id"`
	S3     bool   `json:"s3"`

	Running  bool   `json:"running"`
	Error    string `json:"error,omitempty"`
	Database string `json:"database,omitempty"`
}
type schedule struct {
	At   string `json:"at"`
	S3   bool   `json:"s3"`
	Last string `json:"last,omitempty"`
}
type backups struct {
	store         *Store
	pg            *pgx.ConnConfig
	dir, settings string
	ctx           context.Context
	cancel        context.CancelFunc
	mu            sync.Mutex
	task          job
	daily         schedule
	wg            sync.WaitGroup
}

var archiveID = regexp.MustCompile("^[0-9]{8}T[0-9]{6}Z-[A-Z2-7]{12}$")
var clockTime = regexp.MustCompile("^([01][0-9]|2[0-3]):[0-5][0-9]$")

func (s *Store) StartBackups(parent context.Context, pg *pgx.ConnConfig, port int) {
	ctx, cancel := context.WithCancel(parent)
	dir := filepath.Clean(s.root.Name()) + "-backups"
	m := &backups{store: s, pg: pg, dir: dir, settings: filepath.Join(dir, "schedule-"+strconv.Itoa(port)+".json"), ctx: ctx, cancel: cancel}
	s.backups = m
	if data, err := os.ReadFile(m.settings); err == nil {
		json.Unmarshal(data, &m.daily)
	}
	m.wg.Add(1)
	go func() {
		defer m.wg.Done()
		ticker := time.NewTicker(15 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case now := <-ticker.C:
				m.tick(now)
			}
		}
	}()
}

func (m *backups) save(d schedule) error {
	if err := os.MkdirAll(m.dir, 0700); err != nil {
		return err
	}
	data, _ := json.Marshal(d)
	if err := writePrivate(m.settings, data); err != nil {
		return err
	}
	m.daily = d
	return nil
}

func (m *backups) tick(now time.Time) {
	m.mu.Lock()
	defer m.mu.Unlock()
	d := m.daily
	if d.At != now.Format("15:04") || d.Last == now.Format("2006-01-02") || m.task.Running {
		return
	}
	d.Last = now.Format("2006-01-02")
	if err := m.save(d); err != nil {
		slog.Error("Gagal menyimpan jadwal backup")
		return
	}
	m.start(job{Action: "create", S3: d.S3})
}

// Called with mu held. Jobs belong to Core, not the short admin HTTP request.
func (m *backups) start(j job) {
	if j.Action == "create" {
		j.ID = archiveName()
	}
	j.Running = true
	m.task = j
	m.wg.Add(1)
	go func() {
		defer m.wg.Done()
		ctx, cancel := context.WithTimeout(m.ctx, 30*time.Minute)
		defer cancel()
		err := os.MkdirAll(m.dir, 0700)
		if err == nil {
			j.Database, err = m.run(ctx, j)
		}
		if err != nil {
			var path *os.PathError
			var dbErr *pgconn.PgError
			j.Error = err.Error()
			if errors.As(err, &dbErr) {
				j.Error = "PostgreSQL menolak operasi backup."
			}
			if errors.As(err, &path) {
				j.Error = "Periksa direktori backup dan ruang disk."
			}
			slog.Warn("Pekerjaan backup gagal", "id", j.ID, "action", j.Action)
		}
		j.Running = false
		m.mu.Lock()
		m.task = j
		m.mu.Unlock()
	}()
}

func (m *backups) history(w http.ResponseWriter, r *http.Request) {
	m.mu.Lock()
	result := map[string]any{"job": m.task, "schedule": m.daily, "timezone": time.Now().Format("MST -07:00"), "dir": m.dir, "s3": m.store.remote != nil}
	m.mu.Unlock()
	items := []map[string]any{}
	entries, err := os.ReadDir(m.dir)
	if err != nil && !os.IsNotExist(err) {
		report(w, err)
		return
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].Name() > entries[j].Name() })
	seen := map[string]bool{}
	for _, e := range entries {
		name := strings.TrimSuffix(e.Name(), ".s3")
		id, ok := strings.CutSuffix(name, ".age")
		if !ok || !archiveID.MatchString(id) || seen[id] || !e.Type().IsRegular() {
			continue
		}
		seen[id] = true
		path := filepath.Join(m.dir, name)
		marker, _ := os.ReadFile(path + ".s3")
		target, length, _ := strings.Cut(string(marker), " ")
		size, _ := strconv.ParseInt(length, 10, 64)
		stat, err := os.Lstat(path)
		local := err == nil && stat.Mode().IsRegular()
		if local {
			size = stat.Size()
		}
		created, _ := time.Parse("20060102T150405Z", id[:16])
		items = append(items, map[string]any{"id": id, "local": local, "size": size, "created": created, "s3": len(marker) > 0, "available": m.store.remote != nil && target == m.store.remote.target})
	}
	result["items"] = items
	send(w, 200, result)
}

func (m *backups) mount(r chi.Router) {
	r.Get("/backups", m.history)
	r.Post("/backups", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			Action, ID, Confirm string
			S3                  bool
		}
		if !jsonBody(w, r, &in) {
			return
		}
		if in.Action != "create" && ((in.Action != "verify" && in.Action != "restore") || !archiveID.MatchString(in.ID)) || in.Action == "restore" && in.Confirm != "PULIHKAN" {
			fail(w, 400, "Periksa aksi, arsip dan konfirmasi.")
			return
		}
		if in.S3 && m.store.remote == nil {
			fail(w, 409, "S3 belum dikonfigurasi.")
			return
		}
		m.mu.Lock()
		defer m.mu.Unlock()
		if m.task.Running || m.ctx.Err() != nil {
			fail(w, 409, "Pekerjaan lain sedang berlangsung.")
			return
		}
		m.start(job{Action: in.Action, ID: in.ID, S3: in.S3})
		send(w, 202, m.task)
	})
	r.Put("/backups/schedule", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			At string
			S3 bool
		}
		if !jsonBody(w, r, &in) {
			return
		}
		if in.At != "" && !clockTime.MatchString(in.At) || in.S3 && m.store.remote == nil {
			fail(w, 400, "Jadwal tidak valid.")
			return
		}
		m.mu.Lock()
		defer m.mu.Unlock()
		if err := m.save(schedule{At: in.At, S3: in.S3, Last: m.daily.Last}); err != nil {
			report(w, err)
			return
		}
		send(w, 200, m.daily)
	})
}

// MigrationBackup returns only after a local encrypted archive passes the
// same integrity checks as a manual verification. Both jobs use the shared
// PostgreSQL backup lock. A conflict aborts the migration.
func (s *Store) MigrationBackup(ctx context.Context) (string, error) {
	m := s.backups
	if m == nil {
		return "", errors.New("backup unavailable")
	}
	if err := os.MkdirAll(m.dir, 0700); err != nil {
		return "", err
	}
	id := archiveName()
	for _, action := range []string{"create", "verify"} {
		if _, err := m.run(ctx, job{Action: action, ID: id}); err != nil {
			return "", err
		}
	}
	return id, nil
}
func archiveName() string {
	return time.Now().UTC().Format("20060102T150405Z") + "-" + rand.Text()[:12]
}
