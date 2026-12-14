package webhook

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"time"
)

type target struct {
	URL    string `json:"url"`
	Secret string `json:"secret"`
}

func (t target) fingerprint() string { return fmt.Sprintf("%x", sha256.Sum256([]byte(t.URL))) }

type Service struct {
	db      *sql.DB
	targets map[string]target
	client  *http.Client
}

var alias = regexp.MustCompile(`^[a-z][a-z0-9_-]{0,62}$`)

func New(db *sql.DB) (*Service, error) {
	s := &Service{db: db, targets: map[string]target{}, client: &http.Client{Timeout: 5 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
	raw := os.Getenv("SLB_WEBHOOK_TARGETS")
	if raw == "" {
		return s, nil
	}
	bad := errors.New("periksa SLB_WEBHOOK_TARGETS")
	if json.Unmarshal([]byte(raw), &s.targets) != nil || s.targets == nil {
		return nil, bad
	}
	for name, t := range s.targets {
		u, err := url.Parse(t.URL)
		if err != nil || !alias.MatchString(name) || len(t.Secret) < 32 || u.User != nil || u.Fragment != "" || u.Hostname() == "" {
			return nil, bad
		}
		if u.Scheme != "https" && !(u.Scheme == "http" && (u.Hostname() == "127.0.0.1" || u.Hostname() == "::1")) {
			return nil, bad
		}
	}
	return s, nil
}

type job struct {
	id, name string
	body     []byte
	attempt  int
}

func signature(secret, stamp string, body []byte) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(stamp + "."))
	mac.Write(body)
	return "sha256=" + hex.EncodeToString(mac.Sum(nil))
}

func (s *Service) send(ctx context.Context, j job) (string, bool, bool) {
	t := s.targets[j.name]
	req, err := http.NewRequestWithContext(ctx, "POST", t.URL, bytes.NewReader(j.body))
	if err != nil {
		return "invalid_target", false, false
	}
	stamp := strconv.FormatInt(time.Now().Unix(), 10)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-SLB-Delivery", j.id)
	req.Header.Set("X-SLB-Timestamp", stamp)
	req.Header.Set("X-SLB-Signature", signature(t.Secret, stamp, j.body))
	res, err := s.client.Do(req)
	if err != nil {
		return "network_error", false, true
	}
	defer res.Body.Close()
	io.Copy(io.Discard, io.LimitReader(res.Body, 4096))
	n := res.StatusCode
	return strconv.Itoa(n), n >= 200 && n < 300, n == 408 || n == 429 || n >= 500
}

// Lease one committed event. Do not keep a transaction open during HTTP.
// The attempt number fences late completions after a lease is reclaimed.
func (s *Service) deliver(ctx context.Context, pins []string) (bool, error) {
	var j job
	err := s.db.QueryRowContext(ctx, `WITH next AS (
 SELECT d.id,h.target FROM slb_auth.deliveries d JOIN slb_auth.webhooks h ON h.id=d.hook
 WHERE h.enabled AND (h.target||':'||h.destination)=ANY($1::text[]) AND d.status IN ('pending','retry','sending')
 AND d.due<=now() ORDER BY d.due,d.id LIMIT 1 FOR UPDATE OF d SKIP LOCKED)
 UPDATE slb_auth.deliveries d SET status='sending',due=now()+interval '30 seconds',updated_at=now(),attempts=attempts+1
 FROM next WHERE d.id=next.id RETURNING d.id,next.target,d.payload::text,d.attempts`, pins).Scan(&j.id, &j.name, &j.body, &j.attempt)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	result, ok, retry := "lease_expired", false, false
	if j.attempt <= 5 {
		result, ok, retry = s.send(ctx, j)
	}
	status, delay := "failed", 0
	if ok {
		status = "delivered"
	} else if retry && j.attempt < 5 {
		status = "retry"
		delay = []int{2, 10, 60, 300}[j.attempt-1]
	}
	_, err = s.db.ExecContext(ctx, `UPDATE slb_auth.deliveries SET status=$2,result=$3,updated_at=now(),
 due=now()+$4::integer*interval '1 second',payload=CASE WHEN $2='retry' THEN payload ELSE NULL END
 WHERE id=$1 AND attempts=$5 AND status='sending'`, j.id, status, result, delay, j.attempt)
	return true, err
}

func (s *Service) Start(ctx context.Context) {
	pins := []string{}
	for name, t := range s.targets {
		pins = append(pins, name+":"+t.fingerprint())
	}
	go func() {
		nextClean := time.Now()
		for ctx.Err() == nil {
			if time.Now().After(nextClean) {
				_, err := s.db.ExecContext(ctx, `DELETE FROM slb_auth.deliveries WHERE (status IN ('delivered','failed') AND updated_at<now()-interval '7 days') OR (due<now() AND created_at<now()-interval '30 days')`)
				if err != nil {
					slog.Warn("Webhook cleanup failed")
				}
				nextClean = time.Now().Add(time.Hour)
			}
			if len(pins) == 0 {
				select {
				case <-ctx.Done():
					return
				case <-time.After(time.Hour):
					continue
				}
			}
			more, err := s.deliver(ctx, pins)
			if err != nil && ctx.Err() == nil {
				slog.Warn("Webhook queue unavailable")
			}
			if more && err == nil {
				continue
			}
			select {
			case <-ctx.Done():
				return
			case <-time.After(time.Second):
			}
		}
	}()
}
