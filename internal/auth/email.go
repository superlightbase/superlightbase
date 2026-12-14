package auth

import (
	"context"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"database/sql"
	"encoding/base64"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"net/smtp"
	"os"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"

	"golang.org/x/time/rate"
)

func sendEmail(ctx context.Context, cfg settings, to, subject, text string) error {
	if cfg.Relay == "" || cfg.Relay != configuredRelay() || !validAddress(to) || !validAddress(cfg.Sender) {
		return invalidSettings
	}
	host, port, err := net.SplitHostPort(cfg.Relay)
	if err != nil {
		return err
	}
	conn, err := new(net.Dialer).DialContext(ctx, "tcp", cfg.Relay)
	if err != nil {
		return err
	}
	defer conn.Close()
	if deadline, ok := ctx.Deadline(); ok {
		conn.SetDeadline(deadline)
	}
	secure := &tls.Config{ServerName: host, MinVersion: tls.VersionTLS12}
	if file := os.Getenv("SLB_SMTP_CA_FILE"); file != "" {
		pem, err := os.ReadFile(file)
		if err != nil {
			return err
		}
		secure.RootCAs = x509.NewCertPool()
		if !secure.RootCAs.AppendCertsFromPEM(pem) {
			return invalidSettings
		}
	}
	if port == "465" {
		conn = tls.Client(conn, secure)
	}
	client, err := smtp.NewClient(conn, host)
	if err != nil {
		return err
	}
	defer client.Close()
	if port != "465" {
		if err = client.StartTLS(secure); err != nil {
			return err
		}
	}
	username, password := os.Getenv("SLB_SMTP_USER"), os.Getenv("SLB_SMTP_PASSWORD")
	if username != "" || password != "" {
		if username == "" || password == "" {
			return invalidSettings
		}
		if err = client.Auth(smtp.PlainAuth("", username, password, host)); err != nil {
			return err
		}
	}
	if err = client.Mail(cfg.Sender); err != nil {
		return err
	}
	if err = client.Rcpt(to); err != nil {
		return err
	}
	w, err := client.Data()
	if err != nil {
		return err
	}
	msg := "From: " + cfg.Sender + "\r\nTo: " + to + "\r\nSubject: " + subject + "\r\nDate: " + time.Now().Format(time.RFC1123Z) + "\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n"
	payload := base64.StdEncoding.EncodeToString([]byte(text))
	for len(payload) > 76 {
		msg += payload[:76] + "\r\n"
		payload = payload[76:]
	}
	if _, err = w.Write([]byte(msg + payload + "\r\n")); err != nil {
		return err
	}
	return w.Close()
}

func (s *Service) deliver(cfg settings, email, purpose string) {
	ctx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
	defer cancel()
	code := base64.RawURLEncoding.EncodeToString(randomBytes(24))
	sum := sha256.Sum256([]byte(code))
	var id string
	err := s.db.QueryRowContext(ctx, `INSERT INTO slb_auth.email_codes AS c(user_id,purpose,digest)
 SELECT id,$2,$3 FROM slb_auth.users WHERE email=$1 AND ($2='reset' OR verified_at IS NULL)
 ON CONFLICT(user_id,purpose) DO UPDATE SET digest=excluded.digest,issued_at=now()
 WHERE c.issued_at<now()-interval '1 minute' RETURNING user_id`, email, purpose, sum[:]).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return
	}
	subject, body := "Superlightbase - Verifikasi email", cfg.Verification
	if purpose == "reset" {
		subject, body = "Superlightbase - Reset password", cfg.Recovery
	}
	if err != nil || sendEmail(ctx, cfg, email, subject, strings.ReplaceAll(body, "{{code}}", code)) != nil {
		slog.Warn("Pengiriman email autentikasi gagal", "purpose", purpose)
	}
}

func (s *Service) consume(ctx context.Context, email, purpose, code, password string) error {
	if len(code) != 32 {
		return invalid
	}
	sum := sha256.Sum256([]byte(code))
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var id string
	err = tx.QueryRowContext(ctx, `SELECT id FROM slb_auth.users WHERE email=$1 FOR UPDATE`, email).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return invalid
	}
	if err != nil {
		return err
	}
	result, err := tx.ExecContext(ctx, `DELETE FROM slb_auth.email_codes WHERE user_id=$1 AND purpose=$2 AND digest=$3 AND issued_at>now()-interval '15 minutes'`, id, purpose, sum[:])
	if err != nil {
		return err
	}
	if n, _ := result.RowsAffected(); n != 1 {
		return invalid
	}
	if purpose == "reset" {
		if utf8.RuneCountInString(password) < 12 || len(password) > 1024 {
			return invalid
		}
		select {
		case s.hashing <- struct{}{}:
			defer func() { <-s.hashing }()
		default:
			return busy
		}
		salt := randomBytes(16)
		hash := passwordHash(password, salt)
		if _, err = tx.ExecContext(ctx, "UPDATE slb_auth.users SET has_password=true,salt=$2,argon2id_v1=$3 WHERE id=$1", id, salt, hash); err != nil {
			return err
		}
		if _, err = tx.ExecContext(ctx, "DELETE FROM slb_auth.mfa_challenges WHERE user_id=$1", id); err != nil {
			return err
		}
		if _, err = tx.ExecContext(ctx, "DELETE FROM slb_auth.sessions WHERE user_id=$1", id); err != nil {
			return err
		}
	} else {
		if _, err = tx.ExecContext(ctx, "UPDATE slb_auth.users SET verified_at=now() WHERE id=$1", id); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (s *Service) mountEmail(r chi.Router) {
	requests := rate.NewLimiter(rate.Every(3*time.Second), 6)
	attempts := rate.NewLimiter(1, 10)
	slots := make(chan struct{}, 4)
	request := func(w http.ResponseWriter, r *http.Request, email, purpose string) {
		if !requests.Allow() {
			reply(w, nil, busy)
			return
		}
		cfg, err := s.settings(r.Context())
		if err != nil || cfg.Relay == "" || cfg.Relay != configuredRelay() {
			reply(w, nil, errors.New("mail unavailable"))
			return
		}
		select {
		case slots <- struct{}{}:
			go func() { defer func() { <-slots }(); s.deliver(cfg, email, purpose) }()
		default:
			reply(w, nil, busy)
			return
		}
		reply(w, map[string]bool{"ok": true}, nil)
	}
	r.Post("/forgot-password", func(w http.ResponseWriter, r *http.Request) {
		var in struct{ Email string }
		if decode(w, r, &in) != nil {
			reply(w, nil, invalid)
			return
		}
		email := strings.ToLower(strings.TrimSpace(in.Email))
		if !validAddress(email) {
			reply(w, nil, invalid)
			return
		}
		request(w, r, email, "reset")
	})
	r.Post("/reset-password", func(w http.ResponseWriter, r *http.Request) {
		if !attempts.Allow() {
			reply(w, nil, busy)
			return
		}
		var in struct{ Email, Code, Password string }
		if decode(w, r, &in) != nil {
			reply(w, nil, invalid)
			return
		}
		err := s.consume(r.Context(), strings.ToLower(strings.TrimSpace(in.Email)), "reset", in.Code, in.Password)
		reply(w, map[string]bool{"ok": true}, err)
	})
	r.Post("/request-verification", s.protected(func(user Identity, w http.ResponseWriter, r *http.Request) { request(w, r, user.Email, "verify") }))
	r.Post("/verify-email", s.protected(func(user Identity, w http.ResponseWriter, r *http.Request) {
		if !attempts.Allow() {
			reply(w, nil, busy)
			return
		}
		var in struct{ Code string }
		if decode(w, r, &in) != nil {
			reply(w, nil, invalid)
			return
		}
		err := s.consume(r.Context(), user.Email, "verify", in.Code, "")
		reply(w, map[string]bool{"ok": true}, err)
	}))
	r.Get("/email-status", s.protected(func(user Identity, w http.ResponseWriter, r *http.Request) {
		var verified bool
		err := s.db.QueryRowContext(r.Context(), "SELECT verified_at IS NOT NULL FROM slb_auth.users WHERE id=$1", user.ID).Scan(&verified)
		reply(w, map[string]bool{"verified": verified}, err)
	}))
}
