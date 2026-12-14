// Package api serves explicitly granted objects in the slb_api schema.
package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"superlightbase/internal/auth"
)

var (
	invalid    = errors.New("invalid request")
	missing    = errors.New("not found")
	identifier = regexp.MustCompile("^[a-z_][a-z0-9_]{0,62}$")
)

func Mount(router chi.Router, db *sql.DB, sessions *auth.Service) *Queue {
	queue := newQueue(db.Stats().MaxOpenConnections)
	serve := func(w http.ResponseWriter, r *http.Request, editor bool) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		ctx, cancel := context.WithTimeout(r.Context(), 4*time.Second)
		defer cancel()
		header := r.Header.Get("Authorization")

		var userID string
		app, done := sessions.AppAccess(w, r)
		if done {
			return
		}
		if !app {
			user, err := sessions.Verify(ctx, header)
			if err != nil {
				if auth.InvalidSession(err) {
					w.Header().Set("WWW-Authenticate", "Bearer")
					fail(w, 401, "Kunci API atau sesi tidak valid")
				} else {
					fail(w, 503, "Layanan autentikasi tidak tersedia")
				}
				return
			}
			userID = user.ID
		}
		query, err := url.ParseQuery(r.URL.RawQuery)
		if err != nil {
			fail(w, 400, "Parameter tidak valid")
			return
		}
		var body map[string]json.RawMessage
		if r.Method == "PATCH" || r.Method == "POST" {
			kind, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
			if kind != "application/json" {
				fail(w, 415, "Gunakan application/json")
				return
			}
			data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 65536))
			if err != nil {
				fail(w, 413, "Batas isi 64 KiB")
				return
			}
			if json.Unmarshal(data, &body) != nil || body == nil {
				fail(w, 400, "Masukkan objek JSON")
				return
			}
		}

		if err := queue.acquire(ctx); err != nil {
			report(w, err)
			return
		}
		var result []byte
		var status int
		func() {
			defer queue.release()
			tx, beginErr := db.BeginTx(ctx, &sql.TxOptions{ReadOnly: editor || r.Method == "GET"})
			if beginErr != nil {
				err = beginErr
				status = 503
				return
			}
			defer tx.Rollback()
			if err = applyIdentity(ctx, tx, userID); err != nil {
				return
			}
			if editor {
				result, status, err = runSelect(ctx, tx, body)
			} else {
				result, status, err = execute(ctx, tx, r.Method, chi.URLParam(r, "table"), chi.URLParam(r, "function"), query, body)
			}
			if err == nil {
				err = tx.Commit()
			}
		}()
		if err != nil {
			if status == 503 {
				fail(w, 503, "Database tidak tersedia")
			} else {
				report(w, err)
			}
			return
		}
		w.WriteHeader(status)
		w.Write(result)
	}
	router.Post("/studio/query", func(w http.ResponseWriter, r *http.Request) { serve(w, r, true) })
	handler := func(w http.ResponseWriter, r *http.Request) { serve(w, r, false) }
	router.Get("/agent/v1/{table}", agentRecords(db))
	router.Get("/rest/v1/{table}", handler)
	router.Post("/rest/v1/{table}", handler)
	router.Patch("/rest/v1/{table}", handler)
	router.Delete("/rest/v1/{table}", handler)
	router.Post("/rest/v1/rpc/{function}", handler)
	return queue
}

func fail(w http.ResponseWriter, status int, message string) {
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(map[string]string{"error": message})
}

func report(w http.ResponseWriter, err error) {
	var pg *pgconn.PgError
	switch {
	case errors.Is(err, badSelect):
		fail(w, 400, "Periksa sintaks SELECT, kolom dan LIMIT (1–100)")
	case errors.Is(err, invalid):
		fail(w, 400, "Periksa kolom, filter, atau primary key")
	case errors.Is(err, missing), errors.Is(err, sql.ErrNoRows):
		fail(w, 404, "Objek atau baris tidak ditemukan")
	case errors.Is(err, context.DeadlineExceeded):
		fail(w, 504, "Batas waktu terlampaui")
	case errors.As(err, &pg):
		switch {
		case pg.Code == "42501":
			fail(w, 403, "Akses ditolak")
		case pg.Code == "23505" || pg.Code == "23503" || pg.Code == "40001" || pg.Code == "40P01":
			fail(w, 409, "Konflik data")
		case strings.HasPrefix(pg.Code, "22") || strings.HasPrefix(pg.Code, "23") || pg.Code == "42883":
			fail(w, 400, "Nilai tidak valid")
		default:
			fail(w, 500, "Operasi PostgreSQL gagal")
		}
	default:
		fail(w, 500, "Operasi gagal")
	}
}

func execute(ctx context.Context, tx *sql.Tx, method, table, function string, q url.Values, body map[string]json.RawMessage) ([]byte, int, error) {
	if function != "" {
		if !identifier.MatchString(function) || len(q) != 0 {
			return nil, 0, invalid
		}
		// Only single-argument JSONB functions. Exclude overloads with defaults.
		var allowed bool
		err := tx.QueryRowContext(ctx, `SELECT count(*)=1 AND bool_and(p.prokind='f' AND NOT p.proretset
 AND p.pronargs=1 AND p.proargtypes[0]='jsonb'::regtype AND p.prorettype='jsonb'::regtype
 AND has_function_privilege(p.oid,'EXECUTE')
 AND EXISTS (SELECT FROM aclexplode(p.proacl) acl WHERE acl.grantee=current_user::regrole AND acl.privilege_type='EXECUTE'))
 FROM pg_proc p JOIN pg_namespace n ON p.pronamespace=n.oid
 WHERE n.nspname='slb_api' AND p.proname=$1`, function).Scan(&allowed)
		if err != nil {
			return nil, 0, err
		}
		if !allowed {
			return nil, 0, missing
		}
		payload, err := json.Marshal(body)
		if err != nil {
			return nil, 0, invalid
		}
		var result []byte
		err = tx.QueryRowContext(ctx, `SELECT COALESCE(slb_api.`+quote(function)+`($1::jsonb),'null'::jsonb)`, payload).Scan(&result)
		return result, 200, err
	}
	meta, err := describe(ctx, tx, table)
	if err != nil {
		return nil, 0, err
	}
	if method == "GET" {
		return meta.list(ctx, tx, q)
	}
	return meta.write(ctx, tx, method, q, body)
}

// Both REST and Realtime must bind the same transaction-local role and user.
func applyIdentity(ctx context.Context, tx *sql.Tx, userID string) error {
	role := "slb_api_user"
	if userID != "" {
		role = "slb_authenticated"
	}
	// Bind the session context in one round trip, scoped to this transaction.
	_, err := tx.ExecContext(ctx, `SELECT pg_catalog.set_config('role',$1,true),
 pg_catalog.set_config('search_path','pg_catalog',true),
 pg_catalog.set_config('slb.user_id',$2,true)`, role, userID)
	return err
}
