package auth

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
)

const appPrefix = "slb_app_"

var staleKey = errors.New("key no longer active")

func (s *Service) registerConfigured(ctx context.Context) error {
	if s.key == "" {
		return nil
	}
	if strings.HasPrefix(s.key, adminPrefix) || strings.HasPrefix(s.key, appPrefix) {
		return errors.New("gunakan kunci konfigurasi yang berbeda dari token admin atau kunci Studio")
	}
	sum := sha256.Sum256([]byte(s.key))
	_, err := s.db.ExecContext(ctx, "INSERT INTO slb_auth.app_keys(name,digest,configured) VALUES('Konfigurasi Core',$1,true) ON CONFLICT (digest) DO NOTHING", sum[:])
	return err
}

// AppAccess returns (is app, response already written). JWT and admin tokens
// bypass this path. A configured key must also match the current process.
func (s *Service) AppAccess(w http.ResponseWriter, r *http.Request) (bool, bool) {
	app, retry, err := s.CheckApp(r.Context(), r.Header.Get("Authorization"), true)
	if err != nil {
		if retry > 0 {
			w.Header().Set("Retry-After", strconv.Itoa(retry))
		}
		reply(w, nil, err)
		return false, true
	}
	return app, false
}

// CheckApp charges the initial subscription, but not periodic revocation checks.
func (s *Service) CheckApp(parent context.Context, header string, charge bool) (bool, int, error) {
	key, ok := strings.CutPrefix(header, "Bearer ")
	configured := s.IsApp(header)
	if !ok || !configured && (!strings.HasPrefix(key, appPrefix) || len(key) != len(appPrefix)+43) {
		return false, 0, nil
	}
	sum := sha256.Sum256([]byte(key))
	ctx, cancel := context.WithTimeout(parent, 3*time.Second)
	defer cancel()
	var rpm int
	err := s.db.QueryRowContext(ctx, "SELECT rpm FROM slb_auth.app_keys WHERE digest=$1 AND configured=$2 AND revoked_at IS NULL", sum[:], configured).Scan(&rpm)
	if errors.Is(err, sql.ErrNoRows) {
		return false, 0, nil
	}
	if err != nil {
		return false, 0, err
	}
	if !charge || rpm == 0 {
		return true, 0, nil
	}
	// A single row lock serializes the quota across Core processes.
	var allowed bool
	err = s.db.QueryRowContext(ctx, `UPDATE slb_auth.app_keys SET
 requests=CASE WHEN window_start IS NULL OR window_start<=now()-interval '1 minute' THEN 1 ELSE requests+1 END,
 window_start=CASE WHEN window_start IS NULL OR window_start<=now()-interval '1 minute' THEN now() ELSE window_start END
 WHERE digest=$1 AND revoked_at IS NULL AND (rpm=0 OR window_start IS NULL OR window_start<=now()-interval '1 minute' OR requests<rpm)
 RETURNING true`, sum[:]).Scan(&allowed)
	if errors.Is(err, sql.ErrNoRows) {
		var seconds int
		err = s.db.QueryRowContext(ctx, "SELECT greatest(1,ceil(extract(epoch FROM window_start+interval '1 minute'-now()))::int) FROM slb_auth.app_keys WHERE digest=$1 AND revoked_at IS NULL", sum[:]).Scan(&seconds)
		if errors.Is(err, sql.ErrNoRows) {
			return false, 0, nil
		}
		if err == nil {
			return false, seconds, busy
		}
	}
	if err != nil {
		return false, 0, err
	}
	return allowed, 0, nil
}

func (s *Service) audit(w http.ResponseWriter, r *http.Request, next http.Handler, digest [32]byte) {
	if r.Method == "GET" || r.Method == "HEAD" {
		next.ServeHTTP(w, r)
		return
	}
	response := middleware.NewWrapResponseWriter(w, r.ProtoMajor)
	next.ServeHTTP(response, r)
	route := chi.RouteContext(r.Context()).RoutePattern()
	if route == "" || strings.HasSuffix(route, "/*") {
		return
	}
	if strings.HasSuffix(route, "/agents/{agent}/{action}") {
		switch action := chi.URLParam(r, "action"); action {
		case "rotate", "quota":
			route = strings.TrimSuffix(route, "{action}") + action
		}
	}
	if strings.HasSuffix(route, "/security/keys/{action}") {
		switch a := chi.URLParam(r, "action"); a {
		case "create", "rotate", "limit", "revoke":
			route = strings.TrimSuffix(route, "{action}") + a
		}
	}
	status := response.Status()
	if status == 0 {
		status = 200
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	_, err := s.db.ExecContext(ctx, "INSERT INTO slb_auth.admin_events(actor,method,route,status) VALUES($1,$2,$3,$4)", hex.EncodeToString(digest[:6]), r.Method, route, status)
	if err != nil {
		slog.Warn("Gagal mencatat aktivitas admin")
	}
}

func (s *Service) accessOverview(w http.ResponseWriter, r *http.Request) {
	sum := sha256.Sum256([]byte(s.key))
	var data json.RawMessage
	err := s.db.QueryRowContext(r.Context(), `SELECT json_build_object(
 'keys',COALESCE((SELECT json_agg(k) FROM (
 SELECT id,name,configured,rpm,created_at,revoked_at FROM slb_auth.app_keys
 WHERE NOT configured OR digest=$1 ORDER BY revoked_at NULLS FIRST, created_at DESC) k),'[]'),
 'tables',COALESCE((SELECT json_agg(t) FROM (
 SELECT c.relname AS name,c.relrowsecurity AS enabled,c.relforcerowsecurity AS forced,
 COALESCE((SELECT json_agg(json_build_object('name',p.policyname,'roles',p.roles,'command',p.cmd,'mode',p.permissive,'using',p.qual,'check',p.with_check) ORDER BY p.policyname)
 FROM pg_policies p WHERE p.schemaname='slb_api' AND p.tablename=c.relname),'[]') AS policies
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='slb_api' AND c.relkind IN ('r','p') ORDER BY c.relname) t),'[]'),
 'events',COALESCE((SELECT json_agg(e) FROM (
 SELECT created_at,actor,method,route,status FROM slb_auth.admin_events ORDER BY id DESC LIMIT 50) e),'[]'))`, sum[:]).Scan(&data)
	reply(w, data, err)
}

func (s *Service) changeKey(w http.ResponseWriter, r *http.Request) {
	var in struct {
		ID, Name string
		RPM      *int
	}
	action := chi.URLParam(r, "action")
	if err := decode(w, r, &in); err != nil {
		reply(w, nil, err)
		return
	}
	in.Name = strings.TrimSpace(in.Name)
	badID := action != "create" && !uuidPattern.MatchString(in.ID)
	badName := action == "create" && (in.Name == "" || utf8.RuneCountInString(in.Name) > 64 || strings.IndexFunc(in.Name, unicode.IsControl) >= 0)
	badQuota := (action == "limit" || action == "create") && (in.RPM == nil || *in.RPM < 0 || *in.RPM > 100000)
	if badID || badName || badQuota {
		reply(w, nil, invalid)
		return
	}
	ctx := r.Context()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		reply(w, nil, err)
		return
	}
	defer tx.Rollback()
	config := sha256.Sum256([]byte(s.key))
	var rpm int
	var name, id string
	result := map[string]string{}
	switch action {
	case "limit":
		err = tx.QueryRowContext(ctx, "UPDATE slb_auth.app_keys SET rpm=$2,requests=0,window_start=NULL WHERE id=$1 AND revoked_at IS NULL AND (NOT configured OR digest=$3) RETURNING id", in.ID, *in.RPM, config[:]).Scan(&id)
	case "rotate", "revoke":
		err = tx.QueryRowContext(ctx, "UPDATE slb_auth.app_keys SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL AND (NOT configured OR digest=$2) RETURNING name,rpm", in.ID, config[:]).Scan(&name, &rpm)
	case "create":
		name, rpm = in.Name, *in.RPM
	default:
		reply(w, nil, invalid)
		return
	}
	if errors.Is(err, sql.ErrNoRows) {
		reply(w, nil, staleKey)
		return
	}
	if err == nil && (action == "rotate" || action == "create") {
		raw := appPrefix + base64.RawURLEncoding.EncodeToString(randomBytes(32))
		digest := sha256.Sum256([]byte(raw))
		err = tx.QueryRowContext(ctx, "INSERT INTO slb_auth.app_keys(name,rpm,digest) VALUES($1,$2,$3) RETURNING id", name, rpm, digest[:]).Scan(&id)
		result["key"] = raw
	}
	if err == nil {
		err = tx.Commit()
	}
	result["id"] = id
	reply(w, result, err)
}
