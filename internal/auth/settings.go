package auth

import (
	"context"
	"database/sql"
	"encoding/json"
	"net"
	"net/http"
	"net/mail"
	"os"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"
)

func configuredRelay() string {
	value := os.Getenv("SLB_SMTP_RELAY")
	host, port, err := net.SplitHostPort(value)
	n, parseErr := strconv.Atoi(port)
	if err != nil || parseErr != nil || n < 1 || n > 65535 || host == "" || strings.ContainsAny(value, "@/ ?#\\\r\n") {
		return ""
	}
	return value
}

type settings struct {
	Days         int    `json:"days"`
	Minutes      int    `json:"minutes"`
	Relay        string `json:"relay"`
	Sender       string `json:"sender"`
	Verification string `json:"verification"`
	Recovery     string `json:"recovery"`
}

func (s *Service) settings(ctx context.Context) (settings, error) {
	var v settings
	err := s.db.QueryRowContext(ctx, "SELECT days,minutes,relay,sender,verification,recovery FROM slb_auth.settings WHERE singleton").Scan(&v.Days, &v.Minutes, &v.Relay, &v.Sender, &v.Verification, &v.Recovery)
	return v, err
}

func validTemplate(v string) bool {
	return strings.Count(v, "{{code}}") == 1 && len(v) <= 2048 && !strings.ContainsAny(v, "\x00\r")
}
func validAddress(v string) bool {
	a, err := mail.ParseAddress(v)
	return err == nil && a.Address == v && len(v) <= 254 && !strings.ContainsAny(v, "\r\n")
}

func (s *Service) mountSettings(r chi.Router) {
	r.Get("/auth-settings", func(w http.ResponseWriter, r *http.Request) {
		cfg, err := s.settings(r.Context())
		if err != nil {
			reply(w, nil, err)
			return
		}
		var events json.RawMessage
		err = s.db.QueryRowContext(r.Context(), `SELECT coalesce(json_agg(e),'[]') FROM (
  SELECT u.email,l.success,l.created_at FROM slb_auth.login_events l JOIN slb_auth.users u ON l.user_id=u.id ORDER BY l.id DESC LIMIT 20) e`).Scan(&events)
		reply(w, map[string]any{"settings": cfg, "events": events, "available": configuredRelay()}, err)
	})
	r.Put("/auth-settings", func(w http.ResponseWriter, r *http.Request) {
		var cfg settings
		if decode(w, r, &cfg) != nil || cfg.Days < 1 || cfg.Days > 90 || cfg.Minutes < 5 || cfg.Minutes > 60 || !validTemplate(cfg.Verification) || !validTemplate(cfg.Recovery) ||
			(cfg.Relay != "" && (cfg.Relay != configuredRelay() || !validAddress(cfg.Sender))) || (cfg.Sender != "" && !validAddress(cfg.Sender)) {
			reply(w, nil, invalidSettings)
			return
		}
		_, err := s.db.ExecContext(r.Context(), `UPDATE slb_auth.settings SET days=$1,minutes=$2,relay=$3,sender=$4,verification=$5,recovery=$6 WHERE singleton`, cfg.Days, cfg.Minutes, cfg.Relay, cfg.Sender, cfg.Verification, cfg.Recovery)
		reply(w, map[string]bool{"ok": true}, err)
	})
}

func logLogin(ctx context.Context, db *sql.DB, id string, success bool) error {
	_, err := db.ExecContext(ctx, `WITH added AS (INSERT INTO slb_auth.login_events(user_id,success) VALUES($1,$2) RETURNING id)
 DELETE FROM slb_auth.login_events WHERE id <= (SELECT id-1000 FROM added)`, id, success)
	return err
}
