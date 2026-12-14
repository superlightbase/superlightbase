package auth

import (
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strings"

	"github.com/go-chi/chi/v5"
)

var invalidAgent = errors.New("invalid agent")
var agentField = regexp.MustCompile("^[a-z_][a-z0-9_]{0,62}$")

func (s *Service) agents(w http.ResponseWriter, r *http.Request) {
	var data json.RawMessage
	err := s.db.QueryRowContext(r.Context(), `SELECT json_build_object(
 'agents',coalesce((SELECT json_agg(a) FROM (
 SELECT id,name,source,fields,rpm,created_at,revoked_at FROM slb_auth.agents
 ORDER BY revoked_at NULLS FIRST,created_at DESC)a),'[]'),
 'history',coalesce((SELECT json_agg(e) FROM (
 SELECT agent,at,status FROM slb_auth.agent_events ORDER BY id DESC LIMIT 100)e),'[]'))`).Scan(&data)
	reply(w, data, err)
}

func (s *Service) createAgent(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Name, Source string
		Fields       []string
		RPM          int
	}
	if decode(w, r, &in) != nil || strings.TrimSpace(in.Name) == "" || len([]rune(in.Name)) > 64 || !agentField.MatchString(in.Source) || len(in.Fields) < 1 || len(in.Fields) > 40 || in.RPM < 1 || in.RPM > 600 {
		reply(w, nil, invalidAgent)
		return
	}
	seen := map[string]bool{}
	for _, field := range in.Fields {
		if seen[field] || !agentField.MatchString(field) {
			reply(w, nil, invalidAgent)
			return
		}
		seen[field] = true
	}
	token := "slb_agent_" + base64.RawURLEncoding.EncodeToString(randomBytes(32))
	digest := sha256.Sum256([]byte(token))
	var id string
	err := s.db.QueryRowContext(r.Context(), `INSERT INTO slb_auth.agents(name,digest,source,fields,rpm,relation_id,positions)
 SELECT $1,$2,$3::text,$4::text[],$5,c.oid,array_agg(a.attnum ORDER BY a.attname)
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 JOIN pg_attribute a ON a.attrelid=c.oid
 WHERE n.nspname='slb_api' AND c.relname::text=$3::text AND c.relkind IN ('r','p')
 AND EXISTS(SELECT FROM aclexplode(c.relacl) acl WHERE acl.grantee=to_regrole('slb_api_user') AND acl.privilege_type='SELECT')
 AND EXISTS(SELECT FROM pg_constraint WHERE conrelid=c.oid AND contype='p')
 AND (c.relkind='p' OR NOT EXISTS(SELECT FROM pg_inherits WHERE inhparent=c.oid))
 AND a.attnum>0 AND NOT a.attisdropped AND a.attname=ANY($4::text[])
 GROUP BY c.oid HAVING count(*)=cardinality($4::text[]) RETURNING id`,
		strings.TrimSpace(in.Name), digest[:], in.Source, in.Fields, in.RPM).Scan(&id)
	if err == sql.ErrNoRows {
		err = invalidAgent
	}
	reply(w, map[string]string{"id": id, "token": token}, err)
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
