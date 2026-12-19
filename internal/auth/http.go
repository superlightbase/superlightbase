package auth

import (
	"context"
	"crypto/subtle"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"net/mail"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"golang.org/x/crypto/argon2"
	"golang.org/x/time/rate"
)

var (
	invalidSettings = errors.New("invalid auth settings")
	invalid         = errors.New("invalid input")
	duplicate       = errors.New("duplicate account")
	busy            = errors.New("busy")
)

func passwordHash(password string, salt []byte) []byte {
	return argon2.IDKey([]byte(password), salt, 2, 19*1024, 1, 32)
}

type credentialMode int

const (
	loginMode credentialMode = iota
	signupMode
	adminCreate
)

func (s *Service) credentials(ctx context.Context, mode credentialMode, email, password string) (tokens, error) {
	signup := mode != loginMode
	email = strings.ToLower(strings.TrimSpace(email))
	address, err := mail.ParseAddress(email)
	_, domain, found := strings.Cut(email, "@")
	if err != nil || address.Address != email || len(email) > 254 || !found || !strings.Contains(domain, ".") || utf8.RuneCountInString(password) < 12 || len(password) > 1024 {
		return tokens{}, invalid
	}
	select {
	case s.hashing <- struct{}{}:
		defer func() { <-s.hashing }()
	default:
		return tokens{}, busy
	}
	user := Identity{Email: email}
	salt := randomBytes(16)
	var expected []byte
	if !signup {
		err = s.db.QueryRowContext(ctx, "SELECT id,salt,argon2id_v1 FROM slb_auth.users WHERE email=$1 AND has_password", email).Scan(&user.ID, &salt, &expected)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return tokens{}, err
		}
	}
	// v1: same work for unknown accounts, bounded to two hashes at a time.
	hash := passwordHash(password, salt)
	if !signup && subtle.ConstantTimeCompare(hash, expected) != 1 {
		if user.ID != "" {
			_ = logLogin(ctx, s.db, user.ID, false)
		}
		return tokens{}, unauthorized
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return tokens{}, err
	}
	defer tx.Rollback()
	if signup {
		err = tx.QueryRowContext(ctx, `INSERT INTO slb_auth.users(email,salt,argon2id_v1)
 VALUES($1,$2,$3) ON CONFLICT(email) DO NOTHING RETURNING id`, email, salt, hash).Scan(&user.ID)
		if errors.Is(err, sql.ErrNoRows) {
			return tokens{}, duplicate
		}
		if err != nil {
			return tokens{}, err
		}
	}
	if !signup {
		// Serialize with password reset. A hash checked before reset must not create a session afterwards.
		var locked string
		if err = tx.QueryRowContext(ctx, "SELECT id FROM slb_auth.users WHERE id=$1 AND argon2id_v1=$2 FOR UPDATE", user.ID, expected).Scan(&locked); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return tokens{}, unauthorized
			}
			return tokens{}, err
		}
	}
	if mode == adminCreate {
		return tokens{User: user}, tx.Commit()
	}
	return s.beginSession(ctx, tx, user, !signup)
}
func (s *Service) beginSession(ctx context.Context, tx *sql.Tx, user Identity, login bool) (tokens, error) {
	// Both password and OAuth hold the account lock at this point.
	if login {
		var enabled bool
		if err := tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT FROM slb_auth.totp WHERE user_id=$1 AND pending_session IS NULL)", user.ID).Scan(&enabled); err != nil {
			return tokens{}, err
		}
		if enabled {
			return newChallenge(ctx, tx, user.ID)
		}
	}
	return s.openSession(ctx, tx, user, login)
}
func (s *Service) openSession(ctx context.Context, tx *sql.Tx, user Identity, login bool) (tokens, error) {
	if _, err := tx.ExecContext(ctx, "DELETE FROM slb_auth.sessions WHERE expires_at<=now()"); err != nil {
		return tokens{}, err
	}
	var until time.Time
	err := tx.QueryRowContext(ctx, "INSERT INTO slb_auth.sessions(user_id,expires_at) SELECT $1,now()+days*interval '1 day' FROM slb_auth.settings WHERE singleton RETURNING id,expires_at", user.ID).Scan(&user.Session, &until)
	if err != nil {
		return tokens{}, err
	}
	result, err := s.issue(ctx, tx, user, until)
	if login && err == nil {
		_ = logLogin(ctx, s.db, user.ID, true)
	}
	return result, err
}

type session struct {
	ID      string    `json:"id"`
	Current bool      `json:"current"`
	Created time.Time `json:"created_at"`
	Expires time.Time `json:"expires_at"`
}

func (s *Service) sessions(ctx context.Context, user Identity) ([]session, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id,created_at,expires_at FROM slb_auth.sessions
 WHERE user_id=$1 AND expires_at>now() ORDER BY created_at DESC`, user.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []session{}
	for rows.Next() {
		var item session
		if err := rows.Scan(&item.ID, &item.Created, &item.Expires); err != nil {
			return nil, err
		}
		item.Current = item.ID == user.Session
		list = append(list, item)
	}
	return list, rows.Err()
}

func decode(w http.ResponseWriter, r *http.Request, value any) error {
	return decodeLimited(w, r, value, 8192)
}

func decodeLimited(w http.ResponseWriter, r *http.Request, value any, limit int64) error {
	kind, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if kind != "application/json" {
		return invalid
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, limit))
	decoder.DisallowUnknownFields()
	if decoder.Decode(value) != nil || decoder.Decode(new(any)) != io.EOF {
		return invalid
	}
	return nil
}

func reply(w http.ResponseWriter, value any, err error) {
	status := http.StatusOK
	if err != nil {
		message := "Layanan autentikasi tidak tersedia"
		status = 503
		switch err {
		case studioDenied:
			status, message = 403, "Akses administrator ditolak"
		case invalidAgent:
			status, message = 400, "Periksa nama agen, kuota, tabel dan kolom aplikasi"
		case invalidOAuth:
			status, message = 400, "OAuth tidak tersedia atau permintaan sudah kedaluwarsa"
		case identityConflict:
			status, message = 409, "Identitas tidak dapat ditautkan. Masuk dengan metode akun sebelumnya."
		case invalidMFA:
			status, message = 400, "Kode MFA tidak valid, sudah digunakan, atau kedaluwarsa"
		case staleMFA:
			status, message = 409, "Periksa status MFA dan masuk ulang sebelum mendaftarkan perangkat"
		case invalidSettings:
			status, message = 400, "Periksa pengaturan sesi, SMTP dan templat email"
		case invalid:
			status, message = 400, "Periksa isian, format email dan kata sandi (minimal 12 karakter)"
		case unauthorized:
			status, message = 401, "Kredensial atau sesi tidak valid"
		case staleKey:
			status, message = 409, "Kunci tidak aktif atau tidak ditemukan"
		case duplicate:
			status, message = 409, "Email sudah terdaftar"
		case busy:
			status, message = 429, "Coba lagi nanti"
		}
		value = map[string]string{"error": message}
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(value)
}

func (s *Service) Mount(router chi.Router) {
	limit := rate.NewLimiter(1, 10)
	passwordHandler := func(mode credentialMode) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			if mode == signupMode {
				app, done := s.AppAccess(w, r)
				if done {
					return
				}
				if !app {
					reply(w, nil, unauthorized)
					return
				}
			}
			if !limit.Allow() {
				reply(w, nil, busy)
				return
			}
			var input struct{ Email, Password string }
			if err := decode(w, r, &input); err != nil {
				reply(w, nil, err)
				return
			}
			result, err := s.credentials(r.Context(), mode, input.Email, input.Password)
			reply(w, result, err)
		}
	}
	router.Route("/auth/v1", func(r chi.Router) {
		r.Use(func(next http.Handler) http.Handler {
			return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				ctx, cancel := context.WithTimeout(r.Context(), 6*time.Second)
				defer cancel()
				next.ServeHTTP(w, r.WithContext(ctx))
			})
		})
		s.mountMFA(r)
		s.mountEmail(r)
		s.mountOAuth(r)
		r.Post("/signup", passwordHandler(signupMode))
		r.Post("/login", passwordHandler(loginMode))
		r.Post("/refresh", func(w http.ResponseWriter, r *http.Request) {
			var input struct {
				Refresh string `json:"refresh_token"`
			}
			if err := decode(w, r, &input); err != nil {
				reply(w, nil, err)
				return
			}
			result, err := s.rotate(r.Context(), input.Refresh)
			reply(w, result, err)
		})
		r.Get("/me", s.protected(func(user Identity, w http.ResponseWriter, r *http.Request) { reply(w, user, nil) }))
		r.Get("/sessions", s.protected(func(user Identity, w http.ResponseWriter, r *http.Request) {
			result, err := s.sessions(r.Context(), user)
			reply(w, result, err)
		}))
		revoke := s.protected(func(user Identity, w http.ResponseWriter, r *http.Request) {
			id := user.Session
			if r.Method == "DELETE" {
				id = chi.URLParam(r, "id")
			}
			_, err := s.db.ExecContext(r.Context(), "DELETE FROM slb_auth.sessions WHERE user_id=$1 AND id::text=$2", user.ID, id)
			reply(w, map[string]bool{"ok": true}, err)
		})
		r.Delete("/sessions/{id}", revoke)
		r.Post("/logout", revoke)
	})
}

func (s *Service) protected(next func(Identity, http.ResponseWriter, *http.Request)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		user, err := s.Verify(r.Context(), r.Header.Get("Authorization"))
		if err != nil {
			reply(w, nil, err)
			return
		}
		next(user, w, r)
	}
}
