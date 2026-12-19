package auth

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"image/jpeg"
	"image/png"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/pquerna/otp/totp"
	"golang.org/x/time/rate"
)

var studioDenied = errors.New("studio access denied")
var needFactor = errors.New("second factor required")

// Match exact read routes for restricted roles, including direct API requests.
func studioAllowed(role, method, path string) bool {
	if path == "/studio/admin/account" {
		return role != "cli"
	}
	if role == "cli" || role == "owner" {
		return true
	}
	if method == "DELETE" && path == "/studio/admin/token" {
		return true
	}
	if method == "GET" {
		switch path {
		case "/studio/session", "/studio/live", "/studio/overview", "/studio/admin/storage/usage":
			return true
		case "/studio/admin/logs", "/studio/admin/schema":
			return role == "developer" || role == "admin"
		}
	}
	if role != "admin" {
		return false
	}
	resource, _, _ := strings.Cut(strings.TrimPrefix(path, "/studio/admin/"), "/")
	switch resource {
	case "storage", "users", "auth-settings", "oauth", "providers", "schema", "logs", "webhooks", "agents", "backups", "security", "migrations":
		return true
	}
	return false
}

type studioIdentity struct {
	id, role, email    string
	salt, hash, factor []byte
	last               int64
}

const identityColumns = "a.id,a.role,a.email,a.salt,a.password_hash,a.factor,a.last_step"

func (a *studioIdentity) scan(row *sql.Row) error {
	return row.Scan(&a.id, &a.role, &a.email, &a.salt, &a.hash, &a.factor, &a.last)
}

func (s *Service) signInStudio(r *http.Request, digest [32]byte, email, password, code string) error {
	ctx := r.Context()
	email = strings.ToLower(strings.TrimSpace(email))
	var a studioIdentity
	err := a.scan(s.db.QueryRowContext(ctx, "SELECT "+identityColumns+" FROM slb_auth.studio_admins a WHERE email=$1", email))
	if errors.Is(err, sql.ErrNoRows) {
		a.salt = make([]byte, 16)
	} else if err != nil {
		return err
	}
	select {
	case s.hashing <- struct{}{}:
	default:
		return busy
	}
	hash := passwordHash(password, a.salt)
	<-s.hashing
	if subtle.ConstantTimeCompare(hash, a.hash) != 1 {
		return unauthorized
	}
	if len(a.factor) > 0 && code == "" {
		return needFactor
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	err = a.scan(tx.QueryRowContext(ctx, "SELECT "+identityColumns+" FROM slb_auth.studio_admins a WHERE id=$1 AND email=$2 AND password_hash=$3 FOR UPDATE", a.id, email, hash))
	if errors.Is(err, sql.ErrNoRows) {
		return unauthorized
	}
	if err != nil {
		return err
	}
	if len(a.factor) > 0 {
		if err = s.verifyStudioCode(ctx, tx, &a, code); err != nil {
			return err
		}
	}
	device := []rune(r.UserAgent())
	if len(device) > 256 {
		device = device[:256]
	}
	_, err = tx.ExecContext(ctx, `WITH expired AS (DELETE FROM slb_auth.studio_admin_tokens WHERE expires_at<=now())
 INSERT INTO slb_auth.studio_admin_tokens(digest,browser,expires_at,admin_id,device)
 VALUES($1,true,now()+make_interval(secs=>$2),$3,$4)`, digest[:], studioTTL.Seconds(), a.id, string(device))
	if err != nil {
		return err
	}
	return tx.Commit()
}

func codeDigest(code string) string {
	sum := sha256.Sum256([]byte(strings.ToUpper(strings.TrimSpace(code))))
	return hex.EncodeToString(sum[:])
}

func (s *Service) studioStep(a *studioIdentity, code string) (int64, error) {
	box, err := s.factorCipher()
	if err != nil {
		return -1, err
	}
	raw, err := box.Open(nil, nil, a.factor, []byte("studio:"+a.id))
	if err != nil {
		return -1, err
	}
	step := matchingStep(string(raw), strings.TrimSpace(code), time.Now(), a.last)
	if step < 0 {
		return -1, unauthorized
	}
	return step, nil
}

// Call with the administrator row locked. Recovery and login commit together.
func (s *Service) verifyStudioCode(ctx context.Context, tx *sql.Tx, a *studioIdentity, code string) error {
	if len(strings.TrimSpace(code)) == 6 {
		step, err := s.studioStep(a, code)
		if err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, "UPDATE slb_auth.studio_admins SET last_step=$2 WHERE id=$1", a.id, step)
		return err
	}
	result, err := tx.ExecContext(ctx, "UPDATE slb_auth.studio_admins SET recovery=array_remove(recovery,$2) WHERE id=$1 AND $2=ANY(recovery)", a.id, codeDigest(code))
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err != nil || n != 1 {
		return unauthorized
	}
	return nil
}

func (s *Service) mountAccounts(r chi.Router) {
	limit := rate.NewLimiter(rate.Every(3*time.Second), 12)
	r.Get("/account", func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		digest, _, err := s.studioAccess(r)
		if err != nil {
			reply(w, nil, err)
			return
		}
		var data json.RawMessage
		err = s.db.QueryRowContext(ctx, `SELECT json_build_object(
 'name',a.display_name,'email',a.email,'role',a.role,'avatar',a.avatar,
 'mfa',a.factor IS NOT NULL,'remaining',cardinality(a.recovery),
 'sessions',(SELECT json_agg(json_build_object('id',t.session_id,'device',t.device,
 'current',t.digest=$1,'issued',t.issued_at,'expires',t.expires_at) ORDER BY t.issued_at DESC)
 FROM slb_auth.studio_admin_tokens t WHERE t.admin_id=a.id AND t.expires_at>now()),
 'members',CASE WHEN a.role='owner' THEN (SELECT json_agg(json_build_object(
 'id',b.id,'email',b.email,'name',b.display_name,'role',b.role,'mfa',b.factor IS NOT NULL)
 ORDER BY b.email) FROM slb_auth.studio_admins b WHERE b.role<>'owner') END)
 FROM slb_auth.studio_admins a JOIN slb_auth.studio_admin_tokens me ON me.admin_id=a.id
 WHERE me.digest=$1 AND me.expires_at>now()`, digest[:]).Scan(&data)
		if errors.Is(err, sql.ErrNoRows) {
			err = unauthorized
		}
		reply(w, data, err)
	})
	r.Post("/account", func(w http.ResponseWriter, r *http.Request) {
		if !limit.Allow() {
			reply(w, nil, busy)
			return
		}
		var in accountChange
		if decodeLimited(w, r, &in, 128<<10) != nil || len(in.Password) > 1024 || len(in.Current) > 1024 || len(in.Code) > 64 {
			reply(w, nil, invalid)
			return
		}
		data, err := s.changeAccount(r, in)
		var pg *pgconn.PgError
		if errors.As(err, &pg) && pg.Code == "23505" {
			err = duplicate
		}
		if errors.Is(err, unauthorized) {
			err = studioDenied
		}
		reply(w, data, err)
	})
}

type accountChange struct {
	Action, Name, Email, Current, Password, Code, ID, Role string
	Avatar                                                 *string
}

func studioPhoto(value string) (string, error) {
	if value == "" {
		return "", nil
	}
	const prefix = "data:image/jpeg;base64,"
	b, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(value, prefix))
	if err != nil {
		return "", invalid
	}
	cfg, err := jpeg.DecodeConfig(bytes.NewReader(b))
	if err != nil || cfg.Width > 256 || cfg.Height > 256 {
		return "", invalid
	}
	img, err := jpeg.Decode(bytes.NewReader(b))
	if err != nil {
		return "", invalid
	}
	var out bytes.Buffer
	if jpeg.Encode(&out, img, nil) != nil {
		return "", invalid
	}
	return prefix + base64.StdEncoding.EncodeToString(out.Bytes()), nil
}

func (s *Service) changeAccount(r *http.Request, in accountChange) (any, error) {
	digest, _, err := s.studioAccess(r)
	if err != nil {
		return nil, err
	}
	ctx := r.Context()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	var a studioIdentity
	err = a.scan(tx.QueryRowContext(ctx, "SELECT "+identityColumns+` FROM slb_auth.studio_admins a
 JOIN slb_auth.studio_admin_tokens t ON t.admin_id=a.id WHERE t.digest=$1 AND t.expires_at>now() FOR UPDATE OF a`, digest[:]))
	if err != nil {
		return nil, err
	}
	var active bool
	err = tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT FROM slb_auth.studio_admin_tokens WHERE digest=$1 AND expires_at>now())", digest[:]).Scan(&active)
	if err != nil || !active {
		return nil, unauthorized
	}
	in.Name = strings.TrimSpace(in.Name)
	in.Email = strings.ToLower(strings.TrimSpace(in.Email))
	if utf8.RuneCountInString(in.Name) > 80 {
		return nil, invalid
	}
	team := in.Action == "create" || in.Action == "role" || in.Action == "remove"
	if team && a.role != "owner" {
		return nil, studioDenied
	}
	if in.Action != "revoke" && in.Action != "others" && in.Action != "confirm" {
		select {
		case s.hashing <- struct{}{}:
			defer func() { <-s.hashing }()
		default:
			return nil, busy
		}
		if subtle.ConstantTimeCompare(passwordHash(in.Current, a.salt), a.hash) != 1 {
			return nil, studioDenied
		}
		if len(a.factor) > 0 {
			if err = s.verifyStudioCode(ctx, tx, &a, in.Code); err != nil {
				return nil, err
			}
		}
	}
	result := map[string]any{"ok": true}
	revokeOthers := false
	switch in.Action {
	case "revoke":
		if !uuidPattern.MatchString(in.ID) {
			return nil, invalid
		}
		_, err = tx.ExecContext(ctx, "DELETE FROM slb_auth.studio_admin_tokens WHERE admin_id=$1 AND digest<>$2 AND session_id=$3", a.id, digest[:], in.ID)
	case "others":
		revokeOthers = true
	case "profile":
		if !validAddress(in.Email) {
			return nil, invalid
		}
		var photo any
		if in.Avatar != nil {
			photo, err = studioPhoto(*in.Avatar)
			if err != nil {
				return nil, err
			}
		}
		_, err = tx.ExecContext(ctx, "UPDATE slb_auth.studio_admins SET email=$2,display_name=$3,avatar=coalesce($4,avatar) WHERE id=$1", a.id, in.Email, in.Name, photo)
		revokeOthers = in.Email != a.email
	case "password", "create":
		if utf8.RuneCountInString(in.Password) < 12 {
			return nil, invalid
		}
		salt := randomBytes(16)
		hash := passwordHash(in.Password, salt)
		if in.Action == "create" {
			if !validAddress(in.Email) || !memberRole(in.Role) {
				return nil, invalid
			}
			_, err = tx.ExecContext(ctx, "INSERT INTO slb_auth.studio_admins(email,display_name,salt,password_hash,role) VALUES($1,$2,$3,$4,$5)", in.Email, in.Name, salt, hash, in.Role)
		} else {
			_, err = tx.ExecContext(ctx, "UPDATE slb_auth.studio_admins SET salt=$2,password_hash=$3 WHERE id=$1", a.id, salt, hash)
			revokeOthers = true
		}
	case "role", "remove":
		if !uuidPattern.MatchString(in.ID) || in.ID == a.id {
			return nil, invalid
		}
		var res sql.Result
		if in.Action == "remove" {
			res, err = tx.ExecContext(ctx, "DELETE FROM slb_auth.studio_admins WHERE id=$1 AND role<>'owner'", in.ID)
		} else {
			if !memberRole(in.Role) {
				return nil, invalid
			}
			res, err = tx.ExecContext(ctx, "UPDATE slb_auth.studio_admins SET role=$2 WHERE id=$1 AND role<>'owner'", in.ID, in.Role)
		}
		if err == nil {
			if n, _ := res.RowsAffected(); n != 1 {
				return nil, invalid
			}
			_, err = tx.ExecContext(ctx, "DELETE FROM slb_auth.studio_admin_tokens WHERE admin_id=$1", in.ID)
		}
	case "enroll":
		if len(a.factor) > 0 {
			return nil, invalid
		}
		key, e := totp.Generate(totp.GenerateOpts{Issuer: "Superlightbase Studio", AccountName: a.email, SecretSize: 20})
		if e != nil {
			return nil, e
		}
		box, e := s.factorCipher()
		if e != nil {
			return nil, e
		}
		sealed := box.Seal(nil, nil, []byte(key.Secret()), []byte("studio:"+a.id))
		image, e := key.Image(320, 320)
		if e != nil {
			return nil, e
		}
		var buf bytes.Buffer
		if e = png.Encode(&buf, image); e != nil {
			return nil, e
		}
		result["secret"] = key.Secret()
		result["qr"] = "data:image/png;base64," + base64.StdEncoding.EncodeToString(buf.Bytes())
		_, err = tx.ExecContext(ctx, "UPDATE slb_auth.studio_admin_tokens SET pending_factor=$2,pending_until=now()+interval '5 minutes' WHERE digest=$1", digest[:], sealed)
	case "disable":
		if len(a.factor) == 0 {
			return nil, invalid
		}
		_, err = tx.ExecContext(ctx, "UPDATE slb_auth.studio_admins SET factor=NULL,last_step=-1,recovery='{}' WHERE id=$1", a.id)
		revokeOthers = true
	case "confirm", "codes":
		if in.Action == "confirm" {
			if len(a.factor) > 0 {
				return nil, invalid
			}
			err = tx.QueryRowContext(ctx, "SELECT pending_factor FROM slb_auth.studio_admin_tokens WHERE digest=$1 AND pending_until>now()", digest[:]).Scan(&a.factor)
			if err != nil {
				return nil, invalid
			}
			a.last, err = s.studioStep(&a, in.Code)
			if err != nil {
				return nil, err
			}
		} else if len(a.factor) == 0 {
			return nil, invalid
		}
		codes := make([]string, 8)
		hashes := make([]string, len(codes))
		for i := range codes {
			codes[i] = rand.Text()
			hashes[i] = codeDigest(codes[i])
		}
		result["codes"] = codes
		_, err = tx.ExecContext(ctx, `UPDATE slb_auth.studio_admins SET factor=$2,last_step=greatest(last_step,$3),recovery=$4 WHERE id=$1`, a.id, a.factor, a.last, hashes)
		if err == nil {
			_, err = tx.ExecContext(ctx, "UPDATE slb_auth.studio_admin_tokens SET pending_until=NULL,pending_factor=NULL WHERE digest=$1", digest[:])
		}
		revokeOthers = true
	default:
		return nil, invalid
	}
	if err != nil {
		return nil, err
	}
	if revokeOthers {
		_, err = tx.ExecContext(ctx, "DELETE FROM slb_auth.studio_admin_tokens WHERE admin_id=$1 AND digest<>$2", a.id, digest[:])
		if err != nil {
			return nil, err
		}
	}
	return result, tx.Commit()
}

func memberRole(role string) bool { return role == "admin" || role == "developer" || role == "viewer" }
