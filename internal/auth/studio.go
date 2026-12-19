package auth

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"errors"
	"fmt"
	"net/http"
	"net/mail"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"golang.org/x/time/rate"
)

func ValidateOwner(email, password string) error {
	a, err := mail.ParseAddress(email)
	if err != nil || a.Address != email || len(email) > 254 || !utf8.ValidString(password) || utf8.RuneCountInString(password) < 12 || len(password) > 1024 {
		return errors.New("gunakan email valid dan kata sandi minimal 12 karakter (maksimal 1024 byte)")
	}
	return nil
}

// SetStudioOwner requires direct database access. Never promote a signup.
func SetStudioOwner(ctx context.Context, url, email, password string, reset bool) error {
	email = strings.ToLower(strings.TrimSpace(email))
	if err := ValidateOwner(email, password); err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	failure := errors.New("gagal menyimpan admin, periksa database dan migrasi Core")
	conn, err := pgx.Connect(ctx, url)
	if err != nil {
		return failure
	}
	defer conn.Close(ctx)
	tx, err := conn.Begin(ctx)
	if err != nil {
		return failure
	}
	defer tx.Rollback(ctx)
	salt := randomBytes(16)
	query := "INSERT INTO slb_auth.studio_admins(email,salt,password_hash) VALUES($1,$2,$3) ON CONFLICT DO NOTHING"
	if reset {
		query = "UPDATE slb_auth.studio_admins SET email=$1,salt=$2,password_hash=$3,factor=NULL,last_step=-1,recovery='{}' WHERE role='owner'"
	}
	tag, err := tx.Exec(ctx, query, email, salt, passwordHash(password, salt))
	if err != nil {
		return failure
	}
	if tag.RowsAffected() != 1 {
		return errors.New("gunakan --reset hanya untuk mengganti akun admin yang sudah ada")
	}
	if _, err = tx.Exec(ctx, "DELETE FROM slb_auth.studio_admin_tokens WHERE browser"); err != nil || tx.Commit(ctx) != nil {
		return failure
	}
	return nil
}

const studioTTL = 8 * time.Hour

func studioCookie(r *http.Request) *http.Cookie {
	// Local installations may share a host but use different ports.
	id := sha256.Sum256([]byte(r.Host))
	return &http.Cookie{Name: fmt.Sprintf("slb_studio_%x", id[:6]), Path: "/studio", HttpOnly: true, Secure: r.TLS != nil, SameSite: http.SameSiteStrictMode, MaxAge: -1}
}

func studioRequest(r *http.Request) bool {
	scheme := "http://"
	if r.TLS != nil {
		scheme = "https://"
	}
	site, origin := r.Header.Get("Sec-Fetch-Site"), r.Header.Get("Origin")
	return r.Header.Get("X-SLB-Studio") == "1" && (site == "" || site == "same-origin") && (origin == scheme+r.Host || origin == "" && r.Method == "GET")
}

func (s *Service) studioAccess(r *http.Request) ([32]byte, int, error) {
	var digest [32]byte
	var ttl int
	header := r.Header.Get("Authorization")
	browser := header == ""
	if browser {
		c, err := r.Cookie(studioCookie(r).Name)
		if err != nil || !studioRequest(r) || len(c.Value) != 43 {
			return digest, 0, unauthorized
		}
		digest = sha256.Sum256([]byte("studio:" + c.Value))
	} else {
		token, ok := strings.CutPrefix(header, "Bearer ")
		if !ok || !strings.HasPrefix(token, adminPrefix) || len(token) != len(adminPrefix)+43 || s.IsApp(header) {
			return digest, 0, unauthorized
		}
		digest = sha256.Sum256([]byte(token))
	}
	var role string
	err := s.db.QueryRowContext(r.Context(), `SELECT ceil(extract(epoch FROM t.expires_at-now()))::int,coalesce(a.role,'cli')
 FROM slb_auth.studio_admin_tokens t LEFT JOIN slb_auth.studio_admins a ON a.id=t.admin_id
 WHERE t.digest=$1 AND t.browser=$2 AND t.expires_at>now()`, digest[:], browser).Scan(&ttl, &role)
	if err == nil && !studioAllowed(role, r.Method, r.URL.Path) {
		err = studioDenied
	}
	if errors.Is(err, sql.ErrNoRows) {
		err = unauthorized
	}
	return digest, ttl, err
}

func (s *Service) StudioOnly(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		_, ttl, err := s.studioAccess(r)
		if err != nil {
			reply(w, nil, err)
			return
		}
		w.Header().Set("X-Admin-TTL", fmt.Sprint(ttl))
		next.ServeHTTP(w, r)
	})
}

func (s *Service) mountLogin(router chi.Router) {
	limit := rate.NewLimiter(rate.Every(6*time.Second), 6)
	router.With(s.StudioOnly).Get("/studio/session", func(w http.ResponseWriter, r *http.Request) { reply(w, map[string]bool{"ok": true}, nil) })
	router.Post("/studio/session", func(w http.ResponseWriter, r *http.Request) {
		if !studioRequest(r) {
			reply(w, nil, unauthorized)
			return
		}
		if !limit.Allow() {
			reply(w, nil, busy)
			return
		}
		var in struct{ Email, Password, Code string }
		if decode(w, r, &in) != nil || len(in.Password) > 1024 {
			reply(w, nil, invalid)
			return
		}
		cookie := studioCookie(r)
		cookie.Value = base64.RawURLEncoding.EncodeToString(randomBytes(32))
		cookie.MaxAge = int(studioTTL.Seconds())
		digest := sha256.Sum256([]byte("studio:" + cookie.Value))
		err := s.signInStudio(r, digest, in.Email, in.Password, in.Code)
		if errors.Is(err, needFactor) {
			w.Header().Set("Cache-Control", "no-store")
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusAccepted)
			_, _ = w.Write([]byte(`{"challenge":"totp"}`))
			return
		}
		if err != nil {
			reply(w, nil, err)
			return
		}
		http.SetCookie(w, cookie)
		w.Header().Set("X-Admin-TTL", fmt.Sprint(cookie.MaxAge))
		reply(w, map[string]bool{"ok": true}, nil)
	})
}
