package server

import (
	"context"
	"database/sql"
	"embed"
	"encoding/json"
	"io/fs"
	"net"
	"net/http"
	"runtime/metrics"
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
	Time  int64  `json:"time"`
	Bytes uint64 `json:"bytes"`
}
type monitor struct {
	sync.Mutex
	history []sample
	start   time.Time
}

func (m *monitor) record() {
	values := []metrics.Sample{{Name: "/memory/classes/heap/objects:bytes"}}
	metrics.Read(values)
	m.Lock()
	defer m.Unlock()
	if len(m.history) >= 451 {
		m.history = m.history[1:]
	}
	m.history = append(m.history, sample{time.Now().UnixMilli(), values[0].Value.Uint64()})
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

func mountStudio(router chi.Router, db *sql.DB, m *monitor, sessions *auth.Service, logs *requestLog, store *storage.Store) {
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
		r.Get("/studio/live", func(w http.ResponseWriter, r *http.Request) {
			m.Lock()
			points := append([]sample(nil), m.history...)
			m.Unlock()
			respond(w, 200, map[string]any{"history": points, "uptime": int(time.Since(m.start).Seconds())})
		})
		r.Get("/studio/overview", func(w http.ResponseWriter, r *http.Request) {
			ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
			defer cancel()
			v, err := overview(ctx, db)
			if err != nil {
				respond(w, 503, map[string]string{"error": "PostgreSQL unavailable"})
				return
			}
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
