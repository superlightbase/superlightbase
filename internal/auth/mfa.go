package auth

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/base32"
	"encoding/base64"
	"errors"
	"image/png"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/pquerna/otp/totp"
	"golang.org/x/time/rate"
)

var invalidMFA = errors.New("invalid MFA code")
var staleMFA = errors.New("invalid MFA state")

func newChallenge(ctx context.Context, tx *sql.Tx, id string) (tokens, error) {
	challenge := base64.RawURLEncoding.EncodeToString(randomBytes(32))
	hash := sha256.Sum256([]byte(challenge))
	_, err := tx.ExecContext(ctx, `WITH expired AS (DELETE FROM slb_auth.mfa_challenges WHERE expires_at<=now())
 INSERT INTO slb_auth.mfa_challenges(user_id,digest) VALUES($1,$2)`, id, hash[:])
	if err != nil {
		return tokens{}, err
	}
	return tokens{Challenge: challenge}, tx.Commit()
}

// Domain separation from JWT signing. The database contains the root key,
// so backups must receive the same protection as the live database.
func (s *Service) factorCipher() (cipher.AEAD, error) {
	h := hmac.New(sha256.New, s.secret)
	h.Write([]byte("superlightbase/totp/v1"))
	block, err := aes.NewCipher(h.Sum(nil))
	if err != nil {
		return nil, err
	}
	return cipher.NewGCMWithRandomNonce(block)
}

func (s *Service) enroll(ctx context.Context, user Identity) (any, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if err = lockAccount(ctx, tx, user.ID); err != nil {
		return nil, err
	}
	var fresh bool
	err = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT FROM slb_auth.sessions WHERE user_id=$1 AND id=$2 AND created_at>now()-interval '5 minutes' AND expires_at>now())`, user.ID, user.Session).Scan(&fresh)
	if err != nil {
		return nil, err
	}
	if !fresh {
		return nil, staleMFA
	}
	key, err := totp.Generate(totp.GenerateOpts{Issuer: "Superlightbase", AccountName: user.Email, SecretSize: 20})
	if err != nil {
		return nil, err
	}
	box, err := s.factorCipher()
	if err != nil {
		return nil, err
	}
	encrypted := box.Seal(nil, nil, []byte(key.Secret()), []byte(user.ID))
	res, err := tx.ExecContext(ctx, `INSERT INTO slb_auth.totp AS f(user_id,secret,pending_session) VALUES($1,$2,$3)
 ON CONFLICT(user_id) DO UPDATE SET secret=excluded.secret,pending_session=excluded.pending_session,created_at=now()
 WHERE f.pending_session IS NOT NULL`, user.ID, encrypted, user.Session)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return nil, staleMFA
	}
	image, err := key.Image(320, 320)
	if err != nil {
		return nil, err
	}
	var buf bytes.Buffer
	if err = png.Encode(&buf, image); err != nil {
		return nil, err
	}
	return map[string]string{"secret": key.Secret(), "uri": key.URL(), "qr": "data:image/png;base64," + base64.StdEncoding.EncodeToString(buf.Bytes())}, tx.Commit()
}

func lockAccount(ctx context.Context, tx *sql.Tx, id string) error {
	var account string
	err := tx.QueryRowContext(ctx, "SELECT id FROM slb_auth.users WHERE id=$1 FOR UPDATE", id).Scan(&account)
	if errors.Is(err, sql.ErrNoRows) {
		return unauthorized
	}
	return err
}

func matchingStep(secret, code string, now time.Time, last int64) int64 {
	if len(code) != 6 {
		return -1
	}
	step := now.Unix() / 30
	for _, candidate := range []int64{step, step - 1, step + 1} {
		expected, err := totp.GenerateCode(secret, time.Unix(candidate*30, 0))
		if err == nil && candidate > last && subtle.ConstantTimeCompare([]byte(code), []byte(expected)) == 1 {
			return candidate
		}
	}
	return -1
}

func replaceCodes(ctx context.Context, tx *sql.Tx, id string) (any, error) {
	if _, err := tx.ExecContext(ctx, "DELETE FROM slb_auth.recovery_codes WHERE user_id=$1", id); err != nil {
		return nil, err
	}
	codes := make([]string, 8)
	for i := range codes {
		codes[i] = base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(randomBytes(16))
		sum := sha256.Sum256([]byte(codes[i]))
		if _, err := tx.ExecContext(ctx, "INSERT INTO slb_auth.recovery_codes(user_id,digest) VALUES($1,$2)", id, sum[:]); err != nil {
			return nil, err
		}
	}
	return map[string]any{"recovery_codes": codes}, tx.Commit()
}

// An account lock serializes attempts across Core processes. Consume the
// proof and issue its session or change the factor in the same transaction.
func (s *Service) prove(ctx context.Context, user Identity, action, challenge, code string) (any, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	hash := sha256.Sum256([]byte(challenge))
	if action == "verify" {
		if len(challenge) != 43 {
			return nil, invalidMFA
		}
		err = tx.QueryRowContext(ctx, `SELECT u.id,u.email FROM slb_auth.users u JOIN slb_auth.mfa_challenges c ON u.id=c.user_id WHERE c.digest=$1 AND c.expires_at>now() FOR UPDATE OF u`, hash[:]).Scan(&user.ID, &user.Email)
		if errors.Is(err, sql.ErrNoRows) {
			return nil, invalidMFA
		}
		if err != nil {
			return nil, err
		}
	} else {
		if err = lockAccount(ctx, tx, user.ID); err != nil {
			return nil, err
		}
		var active bool
		if err = tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT FROM slb_auth.sessions WHERE id=$1 AND user_id=$2 AND expires_at>now())", user.Session, user.ID).Scan(&active); err != nil {
			return nil, err
		}
		if !active {
			return nil, unauthorized
		}
	}
	var secret []byte
	var last int64
	var locked bool
	err = tx.QueryRowContext(ctx, `SELECT secret,last_step,attempts>=5 AND window_start>now()-interval '1 minute' FROM slb_auth.totp
 WHERE user_id=$1 AND (CASE WHEN $2 THEN pending_session::text=$3 AND created_at>now()-interval '5 minutes' ELSE pending_session IS NULL END) FOR UPDATE`, user.ID, action == "confirm", user.Session).Scan(&secret, &last, &locked)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, staleMFA
	}
	if err != nil {
		return nil, err
	}
	if locked {
		return nil, busy
	}
	code = strings.TrimSpace(code)
	step := int64(-1)
	recovered := false
	if len(code) == 6 {
		box, err := s.factorCipher()
		if err != nil {
			return nil, err
		}
		raw, err := box.Open(nil, nil, secret, []byte(user.ID))
		if err != nil {
			return nil, err
		}
		step = matchingStep(string(raw), code, time.Now(), last)
	} else if action != "confirm" && len(code) == 26 {
		digest := sha256.Sum256([]byte(strings.ToUpper(code)))
		res, err := tx.ExecContext(ctx, "DELETE FROM slb_auth.recovery_codes WHERE user_id=$1 AND digest=$2", user.ID, digest[:])
		if err != nil {
			return nil, err
		}
		n, _ := res.RowsAffected()
		recovered = n == 1
	}
	if step < 0 && !recovered {
		_, err = tx.ExecContext(ctx, `UPDATE slb_auth.totp SET attempts=CASE WHEN window_start<=now()-interval '1 minute' THEN 1 ELSE attempts+1 END,
 window_start=CASE WHEN window_start<=now()-interval '1 minute' THEN now() ELSE window_start END WHERE user_id=$1`, user.ID)
		if err != nil {
			return nil, err
		}
		if err = tx.Commit(); err != nil {
			return nil, err
		}
		return nil, invalidMFA
	}
	_, err = tx.ExecContext(ctx, `UPDATE slb_auth.totp SET last_step=greatest(last_step,$2),attempts=0,pending_session=NULL WHERE user_id=$1`, user.ID, step)
	if err != nil {
		return nil, err
	}
	switch action {
	case "verify":
		res, err := tx.ExecContext(ctx, "DELETE FROM slb_auth.mfa_challenges WHERE digest=$1 AND user_id=$2 AND expires_at>clock_timestamp()", hash[:], user.ID)
		if err != nil {
			return nil, err
		}
		if n, _ := res.RowsAffected(); n != 1 {
			return nil, invalidMFA
		}
		return s.openSession(ctx, tx, user, true)
	case "disable":
		return removeFactor(ctx, tx, user.ID)
	case "confirm":
		if _, err = tx.ExecContext(ctx, "DELETE FROM slb_auth.sessions WHERE user_id=$1 AND id<>$2", user.ID, user.Session); err != nil {
			return nil, err
		}
	}
	return replaceCodes(ctx, tx, user.ID)
}

func removeFactor(ctx context.Context, tx *sql.Tx, id string) (any, error) {
	res, err := tx.ExecContext(ctx, "DELETE FROM slb_auth.totp WHERE user_id=$1", id)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return nil, staleMFA
	}
	if _, err = tx.ExecContext(ctx, "DELETE FROM slb_auth.sessions WHERE user_id=$1", id); err != nil {
		return nil, err
	}
	return map[string]bool{"ok": true}, tx.Commit()
}

func (s *Service) resetMFA(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "user")
	if !uuidPattern.MatchString(id) {
		reply(w, nil, invalidMFA)
		return
	}
	tx, err := s.db.BeginTx(r.Context(), nil)
	if err != nil {
		reply(w, nil, err)
		return
	}
	defer tx.Rollback()
	if err = lockAccount(r.Context(), tx, id); err != nil {
		reply(w, nil, err)
		return
	}
	out, err := removeFactor(r.Context(), tx, id)
	reply(w, out, err)
}

func (s *Service) mountMFA(r chi.Router) {
	limit := rate.NewLimiter(3, 15)
	r.Get("/mfa", s.protected(func(user Identity, w http.ResponseWriter, r *http.Request) {
		var active bool
		var remaining int
		err := s.db.QueryRowContext(r.Context(), `SELECT EXISTS(SELECT FROM slb_auth.totp WHERE user_id=$1 AND pending_session IS NULL),
 (SELECT count(*) FROM slb_auth.recovery_codes WHERE user_id=$1)`, user.ID).Scan(&active, &remaining)
		reply(w, map[string]any{"enabled": active, "remaining": remaining}, err)
	}))
	r.Post("/mfa/enroll", s.protected(func(user Identity, w http.ResponseWriter, r *http.Request) {
		if !limit.Allow() {
			reply(w, nil, busy)
			return
		}
		out, err := s.enroll(r.Context(), user)
		reply(w, out, err)
	}))
	r.Post("/mfa/verify", func(w http.ResponseWriter, r *http.Request) {
		if !limit.Allow() {
			reply(w, nil, busy)
			return
		}
		var in struct{ Challenge, Code string }
		if decode(w, r, &in) != nil {
			reply(w, nil, invalidMFA)
			return
		}
		out, err := s.prove(r.Context(), Identity{}, "verify", in.Challenge, in.Code)
		reply(w, out, err)
	})
	for _, action := range []string{"confirm", "disable", "recovery"} {
		r.Post("/mfa/"+action, s.protected(func(user Identity, w http.ResponseWriter, r *http.Request) {
			if !limit.Allow() {
				reply(w, nil, busy)
				return
			}
			var in struct{ Code string }
			if decode(w, r, &in) != nil {
				reply(w, nil, invalidMFA)
				return
			}
			out, err := s.prove(r.Context(), user, action, "", in.Code)
			reply(w, out, err)
		}))
	}
}
