package auth

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"

	"github.com/go-chi/chi/v5"
	"golang.org/x/time/rate"
)

var invalidOAuth = errors.New("invalid OAuth request")
var identityConflict = errors.New("identity conflict")
var pkcePattern = regexp.MustCompile(`^[A-Za-z0-9_-]{43}$`)

func (s *Service) mountProviders(r chi.Router) {
	r.Get("/oauth", func(w http.ResponseWriter, r *http.Request) {
		rows, err := s.db.QueryContext(r.Context(), `SELECT name,enabled,(SELECT count(*) FROM slb_auth.identities WHERE provider=name) FROM slb_auth.oauth_providers ORDER BY name DESC`)
		if err != nil {
			reply(w, nil, err)
			return
		}
		defer rows.Close()
		list := []map[string]any{}
		for rows.Next() {
			var name string
			var enabled bool
			var count int
			if err = rows.Scan(&name, &enabled, &count); err != nil {
				reply(w, nil, err)
				return
			}
			p := configFor(name)
			list = append(list, map[string]any{"name": name, "enabled": enabled, "configured": p.ready(), "callback": p.callback(), "count": count})
		}
		reply(w, list, rows.Err())
	})
	r.Put("/oauth/{provider}", func(w http.ResponseWriter, r *http.Request) {
		p := configFor(chi.URLParam(r, "provider"))
		var in struct{ Enabled *bool }
		if decode(w, r, &in) != nil || in.Enabled == nil || p.name == "" || (*in.Enabled && !p.ready()) {
			reply(w, nil, invalidOAuth)
			return
		}
		_, err := s.db.ExecContext(r.Context(), "UPDATE slb_auth.oauth_providers SET enabled=$2 WHERE name=$1", p.name, *in.Enabled)
		reply(w, map[string]bool{"ok": true}, err)
	})
}

// Send the authorization code to the initiating same-origin tab only. No
// session tokens in URLs, no caller-provided redirect targets or script data.
func callback(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	nonce := base64.StdEncoding.EncodeToString(randomBytes(18))
	w.Header().Set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'; script-src 'nonce-"+nonce+"'")
	w.Write([]byte(`<!doctype html><meta charset=utf-8><title>Superlightbase</title><p>Kembali ke tab aplikasi. Anda dapat menutup jendela ini.</p><script nonce="` + nonce + `">
 const q=new URLSearchParams(location.search),state=q.get("state");
 history.replaceState(null,"",location.pathname);
 if(/^[a-zA-Z0-9_-]{43}$/.test(state)){
 const ch=new BroadcastChannel("slb-oauth-"+state);
 ch.postMessage({state,provider:location.pathname.split("/").at(-2),code:q.get("code"),error:q.has("error")});
 ch.close();window.close()
 }
 </script>`))
}

func (s *Service) mountOAuth(r chi.Router) {
	limit := rate.NewLimiter(2, 20)
	r.Get("/oauth/{provider}/callback", callback)
	r.Post("/oauth/{provider}/{action}", func(w http.ResponseWriter, r *http.Request) {
		if !limit.Allow() {
			reply(w, nil, busy)
			return
		}
		p := configFor(chi.URLParam(r, "provider"))
		var enabled bool
		ctx := r.Context()
		if !p.ready() || s.db.QueryRowContext(ctx, "SELECT enabled FROM slb_auth.oauth_providers WHERE name=$1", p.name).Scan(&enabled) != nil || !enabled {
			reply(w, nil, invalidOAuth)
			return
		}
		var user Identity
		if r.Header.Get("Authorization") != "" {
			var err error
			user, err = s.Verify(ctx, r.Header.Get("Authorization"))
			if err != nil {
				reply(w, nil, err)
				return
			}
		}
		switch chi.URLParam(r, "action") {
		case "start":
			var in struct{ Challenge string }
			if decode(w, r, &in) != nil || !pkcePattern.MatchString(in.Challenge) {
				reply(w, nil, invalidOAuth)
				return
			}
			state := base64.RawURLEncoding.EncodeToString(randomBytes(32))
			sum := sha256.Sum256([]byte(state))
			_, err := s.db.ExecContext(ctx, `WITH expired AS (DELETE FROM slb_auth.oauth_requests WHERE expires_at<=now())
 INSERT INTO slb_auth.oauth_requests(digest,provider,challenge,session_id) VALUES($1,$2,$3,NULLIF($4,'')::uuid)`, sum[:], p.name, in.Challenge, user.Session)
			reply(w, map[string]string{"url": p.startURL(state, in.Challenge), "state": state}, err)
		case "exchange":
			var in struct{ State, Verifier, Code string }
			if decode(w, r, &in) != nil || !pkcePattern.MatchString(in.State) || !pkcePattern.MatchString(in.Verifier) || in.Code == "" || len(in.Code) > 2048 {
				reply(w, nil, invalidOAuth)
				return
			}
			sum := sha256.Sum256([]byte(in.State))
			challenge := sha256.Sum256([]byte(in.Verifier))
			res, err := s.db.ExecContext(ctx, `DELETE FROM slb_auth.oauth_requests WHERE digest=$1 AND provider=$2 AND challenge=$3 AND expires_at>now() AND session_id IS NOT DISTINCT FROM NULLIF($4,'')::uuid`, sum[:], p.name, base64.RawURLEncoding.EncodeToString(challenge[:]), user.Session)
			if err != nil {
				reply(w, nil, err)
				return
			}
			if n, _ := res.RowsAffected(); n != 1 {
				reply(w, nil, invalidOAuth)
				return
			}
			subject, email, err := p.exchange(ctx, in.Code, in.Verifier, s.providerTransport)
			if err != nil {
				reply(w, nil, err)
				return
			}
			result, err := s.social(ctx, p.name, subject, email, user)
			reply(w, result, err)
		default:
			reply(w, nil, invalidOAuth)
		}
	})
	r.Get("/identities", s.protected(func(user Identity, w http.ResponseWriter, r *http.Request) {
		var data json.RawMessage
		err := s.db.QueryRowContext(r.Context(), `SELECT coalesce(json_agg(i),'[]') FROM (SELECT provider,created_at FROM slb_auth.identities WHERE user_id=$1 ORDER BY provider)i`, user.ID).Scan(&data)
		reply(w, data, err)
	}))
	r.Delete("/identities/{provider}", s.protected(func(user Identity, w http.ResponseWriter, r *http.Request) {
		err := s.unlink(r.Context(), user, chi.URLParam(r, "provider"))
		reply(w, map[string]bool{"ok": true}, err)
	}))
}

func (s *Service) unlink(ctx context.Context, user Identity, name string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var password bool
	if err = tx.QueryRowContext(ctx, "SELECT has_password FROM slb_auth.users WHERE id=$1 FOR UPDATE", user.ID).Scan(&password); err != nil {
		return err
	}
	if !password {
		var other string
		err = tx.QueryRowContext(ctx, `SELECT i.provider FROM slb_auth.identities i JOIN slb_auth.oauth_providers p ON p.name=i.provider
 WHERE i.user_id=$1 AND i.provider<>$2 AND p.enabled FOR SHARE OF p`, user.ID, name).Scan(&other)
		if errors.Is(err, sql.ErrNoRows) || err == nil && !configFor(other).ready() {
			return identityConflict
		}
		if err != nil {
			return err
		}
	}
	res, err := tx.ExecContext(ctx, `DELETE FROM slb_auth.identities WHERE user_id=$1 AND provider=$2`, user.ID, name)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return identityConflict
	}
	return tx.Commit()
}

func (s *Service) social(ctx context.Context, name, subject, email string, user Identity) (any, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	var enabled bool
	if err = tx.QueryRowContext(ctx, "SELECT enabled FROM slb_auth.oauth_providers WHERE name=$1 FOR SHARE", name).Scan(&enabled); err != nil {
		return nil, err
	}
	if !enabled {
		return nil, invalidOAuth
	}
	linking := user.ID != ""
	if linking {
		if email != user.Email {
			return nil, identityConflict
		}
		res, err := tx.ExecContext(ctx, `UPDATE slb_auth.users SET verified_at=coalesce(verified_at,now()) WHERE id=$1 AND email=$2 AND EXISTS(SELECT FROM slb_auth.sessions WHERE id=$3 AND user_id=$1 AND expires_at>now())`, user.ID, email, user.Session)
		if err != nil {
			return nil, err
		}
		if n, _ := res.RowsAffected(); n != 1 {
			return nil, unauthorized
		}
	} else {
		// Provider subject is stable. Never merge an existing local account by email.
		err = tx.QueryRowContext(ctx, `SELECT u.id,u.email FROM slb_auth.identities i JOIN slb_auth.users u ON u.id=i.user_id WHERE i.provider=$1 AND i.subject=$2 FOR UPDATE OF u,i`, name, subject).Scan(&user.ID, &user.Email)
		if err == nil {
			if user.Email != email {
				return nil, identityConflict
			}
			return s.beginSession(ctx, tx, user, true)
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return nil, err
		}
		err = tx.QueryRowContext(ctx, `INSERT INTO slb_auth.users(email,salt,argon2id_v1,has_password,verified_at) VALUES($1,$2,$3,false,now()) ON CONFLICT DO NOTHING RETURNING id`, email, randomBytes(16), randomBytes(32)).Scan(&user.ID)
		if errors.Is(err, sql.ErrNoRows) {
			return nil, identityConflict
		}
		if err != nil {
			return nil, err
		}
		user.Email = email
	}
	res, err := tx.ExecContext(ctx, `INSERT INTO slb_auth.identities(provider,subject,user_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING`, name, subject, user.ID)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return nil, identityConflict
	}
	if linking {
		return map[string]bool{"ok": true}, tx.Commit()
	}
	return s.beginSession(ctx, tx, user, true)
}
