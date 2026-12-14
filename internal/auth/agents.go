package auth

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
)

var invalidAgent = errors.New("invalid agent")
var agentField = regexp.MustCompile("^[a-z_][a-z0-9_]{0,62}$")

func (s *Service) agents(w http.ResponseWriter, r *http.Request) {
	var data json.RawMessage
	err := s.db.QueryRowContext(r.Context(), `SELECT json_build_object(
 'agents',coalesce((SELECT json_agg(a) FROM (
 SELECT a.id,name,rpm,created_at,revoked_at,expires_at,generation,
 (SELECT source FROM slb_auth.agent_scopes WHERE agent=a.id ORDER BY source LIMIT 1) source,
 (SELECT fields FROM slb_auth.agent_scopes WHERE agent=a.id ORDER BY source LIMIT 1) fields,
 coalesce(expires_at<=now(),false) expired,
 (SELECT json_agg(json_build_object('source',source,'fields',fields) ORDER BY source)
 FROM slb_auth.agent_scopes WHERE agent=a.id) scopes FROM slb_auth.agents a
 ORDER BY revoked_at NULLS FIRST,created_at DESC)a),'[]'),
 'retention',(SELECT days FROM slb_auth.agent_retention),
 'hour',date_trunc('hour',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC',
 'usage',coalesce((SELECT json_agg(u) FROM (
 SELECT agent,ceil(extract(epoch FROM (date_trunc('hour',now() AT TIME ZONE 'UTC')-(at AT TIME ZONE 'UTC')))/3600)::int AS age,
 count(*) total,count(*) FILTER(WHERE status=200) ok FROM slb_auth.agent_events
 WHERE at >= (date_trunc('hour',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')-interval '23 hours'
 GROUP BY agent,age)u),'[]'),
 'history',coalesce((SELECT json_agg(e) FROM (
 SELECT agent,at,status FROM slb_auth.agent_events ORDER BY id DESC LIMIT 100)e),'[]'))`).Scan(&data)
	reply(w, data, err)
}

type agentScope struct {
	Source string   `json:"source"`
	Fields []string `json:"fields"`
}

func (s *Service) createAgent(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Name, Source string
		Fields       []string
		Scopes       []agentScope
		RPM          int
		Days         *int
	}
	if decodeLimited(w, r, &in, 32<<10) != nil || strings.TrimSpace(in.Name) == "" || len([]rune(in.Name)) > 64 || in.RPM < 1 || in.RPM > 600 {
		reply(w, nil, invalidAgent)
		return
	}
	if in.Scopes == nil {
		in.Scopes = []agentScope{{in.Source, in.Fields}}
	} else if in.Source != "" || in.Fields != nil {
		reply(w, nil, invalidAgent)
		return
	}
	days := 30
	if in.Days != nil {
		days = *in.Days
	}
	if len(in.Scopes) < 1 || len(in.Scopes) > 8 || days < 1 || days > 365 {
		reply(w, nil, invalidAgent)
		return
	}
	seen := map[string]bool{}
	for _, scope := range in.Scopes {
		if seen[scope.Source] || !agentField.MatchString(scope.Source) || len(scope.Fields) < 1 || len(scope.Fields) > 40 {
			reply(w, nil, invalidAgent)
			return
		}
		seen[scope.Source] = true
		fields := map[string]bool{}
		for _, f := range scope.Fields {
			if fields[f] || !agentField.MatchString(f) {
				reply(w, nil, invalidAgent)
				return
			}
			fields[f] = true
		}
	}
	ctx := r.Context()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		reply(w, nil, err)
		return
	}
	defer tx.Rollback()
	token := "slb_agent_" + base64.RawURLEncoding.EncodeToString(randomBytes(32))
	digest := sha256.Sum256([]byte(token))
	var id string
	err = tx.QueryRowContext(ctx, `INSERT INTO slb_auth.agents(name,digest,rpm,expires_at)
 VALUES($1,$2,$3,now()+$4::integer*interval '24 hours') RETURNING id`, strings.TrimSpace(in.Name), digest[:], in.RPM, days).Scan(&id)
	if err != nil {
		reply(w, nil, err)
		return
	}
	for _, scope := range in.Scopes {
		var inserted string
		err = tx.QueryRowContext(ctx, `INSERT INTO slb_auth.agent_scopes(agent,source,fields,relation_id,positions)
 SELECT $1,$2::text,$3::text[],c.oid,array_agg(a.attnum ORDER BY a.attname)
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 JOIN pg_attribute a ON a.attrelid=c.oid
 WHERE n.nspname='slb_api' AND c.relname::text=$2::text AND c.relkind IN ('r','p')
 AND EXISTS(SELECT FROM aclexplode(c.relacl) acl WHERE acl.grantee=to_regrole('slb_api_user') AND acl.privilege_type='SELECT')
 AND EXISTS(SELECT FROM pg_constraint WHERE conrelid=c.oid AND contype='p')
 AND (c.relkind='p' OR NOT EXISTS(SELECT FROM pg_inherits WHERE inhparent=c.oid))
 AND a.attnum>0 AND NOT a.attisdropped AND a.attname=ANY($3::text[])
 GROUP BY c.oid HAVING count(*)=cardinality($3::text[]) RETURNING source`, id, scope.Source, scope.Fields).Scan(&inserted)
		if err == sql.ErrNoRows {
			err = invalidAgent
		}
		if err != nil {
			reply(w, nil, err)
			return
		}
	}
	reply(w, map[string]string{"id": id, "token": token}, tx.Commit())
}

func (s *Service) changeAgent(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "agent")
	var in struct{ RPM, Days, Generation int }
	if !uuidPattern.MatchString(id) || decode(w, r, &in) != nil {
		reply(w, nil, invalidAgent)
		return
	}
	var err error
	out := map[string]string{"id": id}
	var updated string
	switch chi.URLParam(r, "action") {
	case "quota":
		if in.RPM < 1 || in.RPM > 600 {
			reply(w, nil, invalidAgent)
			return
		}
		err = s.db.QueryRowContext(r.Context(), `UPDATE slb_auth.agents SET rpm=$2 WHERE id=$1 AND revoked_at IS NULL RETURNING id`, id, in.RPM).Scan(&updated)
	case "rotate":
		if in.Days < 1 || in.Days > 365 || in.Generation < 1 {
			reply(w, nil, invalidAgent)
			return
		}
		token := "slb_agent_" + base64.RawURLEncoding.EncodeToString(randomBytes(32))
		digest := sha256.Sum256([]byte(token))
		err = s.db.QueryRowContext(r.Context(), `UPDATE slb_auth.agents SET digest=$2,
 expires_at=clock_timestamp()+$3::integer*interval '24 hours',generation=generation+1
 WHERE id=$1 AND revoked_at IS NULL AND generation=$4 RETURNING id`, id, digest[:], in.Days, in.Generation).Scan(&updated)
		out["token"] = token
	default:
		err = invalidAgent
	}
	if err == sql.ErrNoRows {
		err = staleKey
	}
	reply(w, out, err)
}

func (s *Service) setAgentRetention(w http.ResponseWriter, r *http.Request) {
	var in struct{ Days *int }
	if decode(w, r, &in) != nil || in.Days == nil || *in.Days < 0 || *in.Days > 3650 {
		reply(w, nil, invalidAgent)
		return
	}
	_, err := s.db.ExecContext(r.Context(), "UPDATE slb_auth.agent_retention SET days=$1", *in.Days)
	reply(w, map[string]int{"days": *in.Days}, err)
}

// Cleanup is opt-in. Bound each pass so live traffic can continue.
func (s *Service) PruneAgentEvents(ctx context.Context) {
	timer := time.NewTimer(0)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
			work, cancel := context.WithTimeout(ctx, 5*time.Second)
			result, err := s.db.ExecContext(work, `DELETE FROM slb_auth.agent_events WHERE id IN (
 SELECT id FROM slb_auth.agent_events WHERE at < (SELECT now()-days*interval '24 hours'
 FROM slb_auth.agent_retention WHERE days>0) ORDER BY at LIMIT 5000 FOR UPDATE SKIP LOCKED)`)
			cancel()
			delay := time.Minute
			if err != nil && ctx.Err() == nil {
				slog.Warn("Gagal membersihkan riwayat agen")
			}
			if err == nil {
				if n, _ := result.RowsAffected(); n == 5000 {
					delay = time.Second
				}
			}
			timer.Reset(delay)
		}
	}
}

func (s *Service) revokeAgent(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "agent")
	if !uuidPattern.MatchString(id) {
		reply(w, nil, invalidAgent)
		return
	}
	var result string
	err := s.db.QueryRowContext(r.Context(), "UPDATE slb_auth.agents SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL RETURNING id", id).Scan(&result)
	if err == sql.ErrNoRows {
		err = staleKey
	}
	reply(w, map[string]string{"id": result}, err)
}
