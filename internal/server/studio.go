package server

import (
	"context"
	"database/sql"
	"embed"
	"encoding/json"
	"io/fs"
	"net"
	"net/http"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"superlightbase/internal/auth"
	"superlightbase/internal/storage"
)

// dist.txt matches before Vite generates the dist directory.
//
//go:embed dist*
var studioFS embed.FS

type sample struct {
	P95    float64 `json:"p95_ms"`
	Errors float64 `json:"error_pct"`
	CPU    float64 `json:"cpu_pct"`
	RPS    float64 `json:"rps"`
	Time   int64   `json:"time"`
	Bytes  uint64  `json:"bytes"`
}
type monitor struct {
	sync.Mutex
	checks                checks
	history               [451]sample
	next, size            int
	api                   *performance
	lastCPU               float64
	lastTime              time.Time
	lastTotal, lastErrors uint64
	start                 time.Time
}

func (m *monitor) record() {
	now := time.Now()
	cpu := cpuSeconds()
	stats := m.api.snapshot()
	total := stats.Total
	point := sample{P95: stats.P95, Time: now.UnixMilli(), Bytes: heapBytes()}
	m.Lock()
	defer m.Unlock()
	if !m.lastTime.IsZero() {
		seconds := now.Sub(m.lastTime).Seconds()
		point.CPU = rate((cpu-m.lastCPU)*100, seconds)
		point.Errors = rate(100*float64(stats.Errors-m.lastErrors), float64(total-m.lastTotal))
		point.RPS = rate(float64(total-m.lastTotal), seconds)
	}
	m.lastErrors = stats.Errors
	m.lastTime, m.lastCPU, m.lastTotal = now, cpu, total
	m.history[m.next] = point
	m.next = (m.next + 1) % len(m.history)
	m.size = min(m.size+1, len(m.history))
}

func (m *monitor) samples() []sample {
	m.Lock()
	defer m.Unlock()
	points := make([]sample, m.size)
	start := (m.next + len(m.history) - m.size) % len(m.history)
	n := copy(points, m.history[start:])
	copy(points[n:], m.history[:m.next])
	return points
}

func (m *monitor) run(ctx context.Context) {
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			m.record()
		}
	}
}

func mountStudio(router chi.Router, db *sql.DB, m *monitor, sessions *auth.Service, logs *requestLog, store *storage.Store, project string) {
	assets, _ := fs.Sub(studioFS, "dist")
	files := http.FileServer(http.FS(assets))
	router.Group(func(r chi.Router) {
		r.Use(func(next http.Handler) http.Handler {
			return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				host, _, err := net.SplitHostPort(r.Host)
				if err != nil {
					host = r.Host
				}
				if host != "localhost" && host != "127.0.0.1" {
					http.Error(w, "Local only", 403)
					return
				}
				w.Header().Set("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
				w.Header().Set("X-Content-Type-Options", "nosniff")
				w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
				next.ServeHTTP(w, r)
			})
		})
		sessions.MountAdmin(r, logs.serve, store)
		r.Get("/", files.ServeHTTP)
		r.Get("/assets/*", files.ServeHTTP)
		r.Get("/studio/readiness", func(w http.ResponseWriter, r *http.Request) {
			state := m.checks.snapshot()
			code := 200
			if state.Status != "ok" {
				code = 503
			}
			w.Header().Set("Cache-Control", "no-store")
			respond(w, code, state)
		})
		r.With(sessions.StudioOnly).Get("/studio/live", func(w http.ResponseWriter, r *http.Request) {
			points := m.samples()
			respond(w, 200, map[string]any{"history": points, "readiness": m.checks.snapshot(), "uptime": int(time.Since(m.start).Seconds())})
		})
		r.Get("/studio/catalog", func(w http.ResponseWriter, r *http.Request) {
			ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
			defer cancel()
			v, err := overview(ctx, db)
			if err != nil {
				respond(w, 503, map[string]string{"error": "PostgreSQL unavailable"})
				return
			}
			tables := make([]map[string]any, 0, len(v.Tables))
			for _, t := range v.Tables {
				tables = append(tables, map[string]any{"name": t.Name, "columns": t.Columns, "rls": t.RLS, "app": t.App})
			}
			respond(w, 200, map[string]any{"tables": tables})
		})
		r.With(sessions.StudioOnly).Get("/studio/overview", func(w http.ResponseWriter, r *http.Request) {
			ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
			defer cancel()
			v, err := overview(ctx, db)
			if err != nil {
				respond(w, 503, map[string]string{"error": "PostgreSQL unavailable"})
				return
			}
			v.Project = project
			respond(w, 200, v)
		})
	})
}

type table struct {
	Name    string          `json:"name"`
	Size    int64           `json:"size"`
	Columns json.RawMessage `json:"columns"`
	RLS     bool            `json:"rls"`
	App     bool            `json:"app"`
}
type summary struct {
	Project  string  `json:"project,omitempty"`
	Name     string  `json:"name"`
	Postgres string  `json:"postgres"`
	Size     int64   `json:"size"`
	Users    int64   `json:"users"`
	Sessions int64   `json:"sessions"`
	Tables   []table `json:"tables"`
}

func overview(ctx context.Context, db *sql.DB) (summary, error) {
	v := summary{Tables: []table{}}
	err := db.QueryRowContext(ctx, `SELECT current_database(),split_part(current_setting('server_version'),' ',1),
 pg_database_size(current_database()),(SELECT count(*) FROM slb_auth.users),
 (SELECT count(*) FROM slb_auth.sessions WHERE expires_at>now())`).Scan(&v.Name, &v.Postgres, &v.Size, &v.Users, &v.Sessions)
	if err != nil {
		return v, err
	}
	rows, err := db.QueryContext(ctx, `SELECT c.relname,pg_total_relation_size(c.oid),
 (SELECT json_agg(json_build_object('name',attname,'type',format_type(atttypid,atttypmod),
 'primary',EXISTS(SELECT FROM pg_constraint k WHERE k.conrelid=c.oid AND k.contype='p' AND attnum=ANY(k.conkey)),
 'nullable',NOT attnotnull,
 'generated',attgenerated<>'' OR attidentity<>'','optional',atthasdef OR NOT attnotnull) ORDER BY attnum) FROM pg_attribute WHERE attrelid=c.oid AND attnum>0 AND NOT attisdropped),
 c.relrowsecurity,bool_or(grantee=to_regrole('slb_api_user')) IS TRUE
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 CROSS JOIN LATERAL aclexplode(c.relacl) acl
 WHERE n.nspname='slb_api' AND c.relkind IN ('r','p') AND c.relname ~ '^[a-z_][a-z0-9_]{0,62}$'
 AND acl.privilege_type='SELECT' AND grantee IN (to_regrole('slb_api_user'),to_regrole('slb_authenticated'))
 AND EXISTS(SELECT FROM pg_constraint WHERE conrelid=c.oid AND contype='p')
 AND (c.relkind='p' OR NOT EXISTS (SELECT FROM pg_inherits WHERE inhparent=c.oid))
 GROUP BY c.oid ORDER BY c.relname`)
	if err != nil {
		return v, err
	}
	defer rows.Close()
	for rows.Next() {
		var t table
		var fields []byte
		if err := rows.Scan(&t.Name, &t.Size, &fields, &t.RLS, &t.App); err != nil {
			return v, err
		}
		t.Columns = fields
		v.Tables = append(v.Tables, t)
	}
	return v, rows.Err()
}
