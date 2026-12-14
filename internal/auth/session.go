package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"superlightbase/internal/webhook"
)

const issuer = "superlightbase-core"
const audience = "slb-access"

var unauthorized = errors.New("invalid session")

type Service struct {
	Hooks             *webhook.Service
	db                *sql.DB
	key               string
	secret            []byte
	hashing           chan struct{}
	providerTransport http.RoundTripper
}

func randomBytes(n int) []byte {
	b := make([]byte, n)
	rand.Read(b)
	return b
}

func New(ctx context.Context, db *sql.DB, key string) (*Service, error) {
	// Separate signing material from the application API key across restarts and replicas.
	if _, err := db.ExecContext(ctx, "INSERT INTO slb_auth.signing_key(secret) VALUES($1) ON CONFLICT DO NOTHING", randomBytes(32)); err != nil {
		return nil, err
	}
	hooks, configErr := webhook.New(db)
	if configErr != nil {
		return nil, configErr
	}
	s := &Service{Hooks: hooks, db: db, key: key, hashing: make(chan struct{}, 2)}
	err := db.QueryRowContext(ctx, "SELECT secret FROM slb_auth.signing_key WHERE singleton").Scan(&s.secret)
	if err == nil {
		err = s.registerConfigured(ctx)
	}
	return s, err
}

func (s *Service) IsApp(header string) bool {
	return s.key != "" && subtle.ConstantTimeCompare([]byte(header), []byte("Bearer "+s.key)) == 1
}

type Identity struct {
	ID      string `json:"id"`
	Email   string `json:"email"`
	Session string `json:"session_id"`
}

type tokens struct {
	Challenge string   `json:"-"`
	Access    string   `json:"access_token"`
	Refresh   string   `json:"refresh_token"`
	Expires   int64    `json:"expires_in"`
	User      Identity `json:"user"`
}

func (v tokens) MarshalJSON() ([]byte, error) {
	if v.Challenge != "" {
		return json.Marshal(map[string]any{"mfa_required": true, "challenge": v.Challenge, "expires_in": 300})
	}
	type plain tokens
	return json.Marshal(plain(v))
}

type accessClaims struct {
	jwt.RegisteredClaims
	Session string `json:"sid"`
}

func (s *Service) issue(ctx context.Context, tx *sql.Tx, user Identity, until time.Time) (tokens, error) {
	now := time.Now()
	var minutes int
	if err := tx.QueryRowContext(ctx, "SELECT minutes FROM slb_auth.settings WHERE singleton").Scan(&minutes); err != nil {
		return tokens{}, err
	}
	expiry := now.Add(time.Duration(minutes) * time.Minute)
	if until.Before(expiry) {
		expiry = until
	}
	if !expiry.After(now) {
		return tokens{}, unauthorized
	}
	claims := accessClaims{
		Session: user.Session,
		RegisteredClaims: jwt.RegisteredClaims{
			Issuer: issuer, Subject: user.ID, ID: rand.Text(), Audience: jwt.ClaimStrings{audience},
			IssuedAt: jwt.NewNumericDate(now), ExpiresAt: jwt.NewNumericDate(expiry),
		},
	}
	access, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(s.secret)
	if err != nil {
		return tokens{}, err
	}
	refresh := base64.RawURLEncoding.EncodeToString(randomBytes(32))
	digest := sha256.Sum256([]byte(refresh))
	_, err = tx.ExecContext(ctx, "INSERT INTO slb_auth.refresh_tokens(digest,session_id) VALUES($1,$2)", digest[:], user.Session)
	if err != nil {
		return tokens{}, err
	}
	return tokens{Access: access, Refresh: refresh, Expires: expiry.Unix() - now.Unix(), User: user}, tx.Commit()
}

func (s *Service) rotate(ctx context.Context, raw string) (tokens, error) {
	if len(raw) != 43 {
		return tokens{}, unauthorized
	}
	hash := sha256.Sum256([]byte(raw))
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return tokens{}, err
	}
	defer tx.Rollback()
	var user Identity
	var used bool
	var until time.Time
	// Lock the family and the presented digest until replacement or revocation commits.
	err = tx.QueryRowContext(ctx, `SELECT s.id,u.id,u.email,s.expires_at,t.used
 FROM slb_auth.sessions s JOIN slb_auth.refresh_tokens t ON t.session_id=s.id
 JOIN slb_auth.users u ON u.id=s.user_id
 WHERE t.digest=$1 AND s.expires_at>now() FOR UPDATE OF s,t`, hash[:]).Scan(&user.Session, &user.ID, &user.Email, &until, &used)
	if errors.Is(err, sql.ErrNoRows) {
		return tokens{}, unauthorized
	}
	if err != nil {
		return tokens{}, err
	}
	if used {
		if _, err = tx.ExecContext(ctx, "DELETE FROM slb_auth.sessions WHERE id=$1", user.Session); err != nil {
			return tokens{}, err
		}
		if err = tx.Commit(); err != nil {
			return tokens{}, err
		}
		return tokens{}, unauthorized
	}
	if _, err = tx.ExecContext(ctx, "UPDATE slb_auth.refresh_tokens SET used=true WHERE digest=$1", hash[:]); err != nil {
		return tokens{}, err
	}
	return s.issue(ctx, tx, user, until)
}

func (s *Service) Verify(ctx context.Context, header string) (Identity, error) {
	raw, ok := strings.CutPrefix(header, "Bearer ")
	if !ok || len(raw) > 2048 {
		return Identity{}, unauthorized
	}
	var claims accessClaims
	_, err := jwt.ParseWithClaims(raw, &claims, func(*jwt.Token) (any, error) { return s.secret, nil },
		jwt.WithValidMethods([]string{"HS256"}), jwt.WithExpirationRequired(), jwt.WithIssuer(issuer), jwt.WithAudience(audience), jwt.WithIssuedAt())
	if err != nil || claims.Subject == "" || claims.Session == "" || claims.ID == "" {
		return Identity{}, unauthorized
	}
	user := Identity{ID: claims.Subject, Session: claims.Session}
	err = s.db.QueryRowContext(ctx, `SELECT u.email FROM slb_auth.users u JOIN slb_auth.sessions s ON s.user_id=u.id
 WHERE u.id=$1 AND s.id=$2 AND s.expires_at>now()`, user.ID, user.Session).Scan(&user.Email)
	if errors.Is(err, sql.ErrNoRows) {
		return Identity{}, unauthorized
	}
	return user, err
}

func InvalidSession(err error) bool { return errors.Is(err, unauthorized) }
