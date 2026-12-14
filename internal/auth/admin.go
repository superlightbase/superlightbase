package auth

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"errors"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"golang.org/x/time/rate"
	"superlightbase/internal/schema"
	"superlightbase/internal/storage"
)

var uuidPattern = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

const adminPrefix = "slb_admin_"

// IssueAdminToken is only used by the CLI with direct database access.
func IssueAdminToken(ctx context.Context, url string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 6*time.Second)
	defer cancel()
	conn, err := pgx.Connect(ctx, url)
	if err != nil {
		return "", errors.New("koneksi PostgreSQL gagal")
	}
	defer conn.Close(ctx)
	token := adminPrefix + base64.RawURLEncoding.EncodeToString(randomBytes(32))
	digest := sha256.Sum256([]byte(token))
	_, err = conn.Exec(ctx, `WITH expired AS (DELETE FROM slb_auth.studio_admin_tokens WHERE expires_at<=now())
 INSERT INTO slb_auth.studio_admin_tokens(digest) VALUES($1)`, digest[:])
	if err != nil {
		return "", errors.New("gagal menerbitkan token admin, periksa izin database dan jalankan slb start untuk migrasi")
	}
	return token, nil
}

type account struct {
	ID       string    `json:"id"`
	Email    string    `json:"email"`
	Created  time.Time `json:"created_at"`
	MFA      bool      `json:"mfa"`
	Verified bool      `json:"verified"`
	Active   int       `json:"active"`
}

func (s *Service) accounts(ctx context.Context, search string, offset int) ([]account, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT u.id,u.email,u.created_at,u.verified_at IS NOT NULL, EXISTS(SELECT FROM slb_auth.totp f WHERE f.user_id=u.id AND f.pending_session IS NULL),
 (SELECT count(*) FROM slb_auth.sessions s WHERE s.user_id=u.id AND s.expires_at>now())
 FROM slb_auth.users u WHERE strpos(u.email,lower($1))>0
 ORDER BY u.created_at DESC,u.id LIMIT 21 OFFSET $2`, search, offset)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []account{}
	for rows.Next() {
		var a account
		if err := rows.Scan(&a.ID, &a.Email, &a.Created, &a.Verified, &a.MFA, &a.Active); err != nil {
			return nil, err
		}
		list = append(list, a)
	}
	return list, rows.Err()
}

func (s *Service) MountAdmin(router chi.Router, logs http.HandlerFunc, store *storage.Store) {
	limit := rate.NewLimiter(1, 10)
	router.Route("/studio/admin", func(r chi.Router) {
		r.Use(func(next http.Handler) http.Handler {
			return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
				if !ok || !strings.HasPrefix(token, adminPrefix) || len(token) != len(adminPrefix)+43 || s.IsApp(r.Header.Get("Authorization")) {
					reply(w, nil, unauthorized)
					return
				}
				timeout := 6 * time.Second
				if r.Method != "GET" && (r.URL.Path == "/studio/admin/schema" || r.URL.Path == "/studio/admin/schema/rollback") {
					timeout = 2 * time.Minute
				}
				ctx, cancel := context.WithTimeout(r.Context(), timeout)
				defer cancel()
				digest := sha256.Sum256([]byte(token))
				var ttl int
				err := s.db.QueryRowContext(ctx, `SELECT ceil(extract(epoch FROM expires_at-now()))::int
 FROM slb_auth.studio_admin_tokens WHERE digest=$1 AND expires_at>now()`, digest[:]).Scan(&ttl)
				if errors.Is(err, sql.ErrNoRows) {
					err = unauthorized
				}
				if err != nil {
					reply(w, nil, err)
					return
				}
				if timeout > 10*time.Second {
					if ttl < 2 {
						reply(w, nil, unauthorized)
						return
					}
					deadline := time.Now().Add(min(timeout, time.Duration(ttl-1)*time.Second))
					if err := http.NewResponseController(w).SetWriteDeadline(deadline.Add(3 * time.Second)); err != nil {
						reply(w, nil, err)
						return
					}
					var stop context.CancelFunc
					ctx, stop = context.WithDeadline(ctx, deadline)
					defer stop()
				}
				w.Header().Set("X-Admin-TTL", strconv.Itoa(ttl))
				s.audit(w, r.WithContext(ctx), next, digest)
			})
		})
		r.Delete("/users/{user}/mfa", s.resetMFA)
		s.mountSettings(r)
		s.mountProviders(r)
		s.Hooks.Mount(r)
		r.Get("/agents", s.agents)
		r.Post("/agents/retention", s.setAgentRetention)
		r.Post("/agents/{agent}/{action}", s.changeAgent)
		r.Post("/agents", s.createAgent)
		r.Delete("/agents/{agent}", s.revokeAgent)
		r.Get("/security", s.accessOverview)
		r.Post("/security/keys/{action}", s.changeKey)
		schema.Mount(r, s.db, store.MigrationBackup)
		store.MountAdmin(r)
		r.Get("/logs", logs)
		r.Delete("/token", func(w http.ResponseWriter, r *http.Request) {
			digest := sha256.Sum256([]byte(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")))
			_, err := s.db.ExecContext(r.Context(), "DELETE FROM slb_auth.studio_admin_tokens WHERE digest=$1", digest[:])
			reply(w, map[string]bool{"ok": true}, err)
		})
		r.Get("/users", func(w http.ResponseWriter, r *http.Request) {
			q := r.URL.Query()
			offset := 0
			var err error
			if q.Has("offset") {
				offset, err = strconv.Atoi(q.Get("offset"))
			}
			if err != nil || offset < 0 || len(q.Get("search")) > 254 {
				reply(w, nil, invalid)
				return
			}
			list, err := s.accounts(r.Context(), strings.TrimSpace(q.Get("search")), offset)
			more := len(list) > 20
			if more {
				list = list[:20]
			}
			reply(w, map[string]any{"users": list, "more": more}, err)
		})
		r.Post("/users", func(w http.ResponseWriter, r *http.Request) {
			if !limit.Allow() {
				reply(w, nil, busy)
				return
			}
			var input struct{ Email, Password string }
			if err := decode(w, r, &input); err != nil {
				reply(w, nil, err)
				return
			}
			result, err := s.credentials(r.Context(), adminCreate, input.Email, input.Password)
			reply(w, map[string]string{"id": result.User.ID, "email": result.User.Email}, err)
		})
		r.Get("/users/{user}/sessions", func(w http.ResponseWriter, r *http.Request) {
			id := chi.URLParam(r, "user")
			if !uuidPattern.MatchString(id) {
				reply(w, nil, invalid)
				return
			}
			list, err := s.sessions(r.Context(), Identity{ID: id})
			reply(w, list, err)
		})
		r.Delete("/users/{user}/sessions/{session}", func(w http.ResponseWriter, r *http.Request) {
			user, id := chi.URLParam(r, "user"), chi.URLParam(r, "session")
			if !uuidPattern.MatchString(user) || !uuidPattern.MatchString(id) {
				reply(w, nil, invalid)
				return
			}
			result, err := s.db.ExecContext(r.Context(), "DELETE FROM slb_auth.sessions WHERE user_id=$1 AND id=$2 AND expires_at>now()", user, id)
			if err != nil {
				reply(w, nil, err)
				return
			}
			n, err := result.RowsAffected()
			reply(w, map[string]bool{"revoked": n == 1}, err)
		})
	})
}
