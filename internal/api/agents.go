package api

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
)

// Serialize quota changes with revocation across all Core instances. Roll
// back the read subtransaction before writing the audit as the Core role.
func agentRecords(db *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Type", "application/json")
		ctx, cancel := context.WithTimeout(r.Context(), 4*time.Second)
		defer cancel()
		token, _ := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		if !strings.HasPrefix(r.Header.Get("Authorization"), "Bearer slb_agent_") || len(token) != 53 {
			fail(w, 401, "Invalid agent token")
			return
		}
		digest := sha256.Sum256([]byte(token))
		tx, err := db.BeginTx(ctx, nil)
		if err != nil {
			fail(w, 503, "Agent unavailable")
			return
		}
		defer tx.Rollback()
		var id, source string
		var raw []byte
		var revoked, limited bool
		err = tx.QueryRowContext(ctx, `WITH locked AS MATERIALIZED (
 SELECT * FROM slb_auth.agents WHERE digest=$1 FOR UPDATE
 )
 SELECT a.id,coalesce(g.source,''),coalesce(to_json(g.fields),'[]'::json),
 revoked_at IS NOT NULL OR coalesce(expires_at<=clock_timestamp(),false),
 coalesce(window_start>clock_timestamp()-interval '1 minute' AND requests>=rpm,false)
 FROM locked a LEFT JOIN slb_auth.agent_scopes g ON g.agent=a.id AND g.source=$2`, digest[:], chi.URLParam(r, "table")).Scan(&id, &source, &raw, &revoked, &limited)
		if err == sql.ErrNoRows {
			fail(w, 401, "Invalid agent token")
			return
		}
		var fields []string
		if err != nil || json.Unmarshal(raw, &fields) != nil {
			fail(w, 503, "Agent unavailable")
			return
		}
		status := 403
		var data []byte
		switch {
		case revoked:
			status = 401
		case limited:
			status = 429
		default:
			_, err = tx.ExecContext(ctx, `UPDATE slb_auth.agents SET
 requests=CASE WHEN window_start>statement_timestamp()-interval '1 minute' THEN requests+1 ELSE 1 END,
 window_start=CASE WHEN window_start>statement_timestamp()-interval '1 minute' THEN window_start ELSE statement_timestamp() END WHERE id=$1`, id)
			if err == nil && source != "" && source == chi.URLParam(r, "table") {
				if _, err = tx.ExecContext(ctx, "SAVEPOINT agent_read"); err == nil {
					data, status = readAgent(ctx, tx, r, id, source, fields)
					_, err = tx.ExecContext(ctx, "ROLLBACK TO SAVEPOINT agent_read")
				}
			}
		}
		if err == nil {
			_, err = tx.ExecContext(ctx, `INSERT INTO slb_auth.agent_events(agent,status) VALUES($1,$2)`, id, status)
		}
		if err != nil || tx.Commit() != nil {
			fail(w, 503, "Agent unavailable")
			return
		}
		if status != 200 {
			fail(w, status, http.StatusText(status))
			return
		}
		w.Write(data)
	}
}

func readAgent(ctx context.Context, tx *sql.Tx, r *http.Request, id, source string, fields []string) ([]byte, int) {
	q, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil {
		return nil, 400
	}
	limit, err := number(q, "limit", 10)
	if err != nil || limit < 1 || limit > 25 {
		return nil, 400
	}
	offset, err := number(q, "offset", 0)
	if err != nil || offset < 0 || offset > 10000 {
		return nil, 400
	}
	allowed := map[string]bool{}
	var parts []string
	for _, field := range fields {
		allowed[field] = true
		parts = append(parts, "'"+field+"',item."+quote(field))
	}
	for k, v := range q {
		if len(v) != 1 {
			return nil, 400
		}
		switch k {
		case "limit", "offset":
			continue
		case "order", "include", "select":
			return nil, 403
		}
		if !allowed[k] || !strings.HasPrefix(v[0], "eq.") || len(v[0]) > 259 {
			return nil, 403
		}
	}
	// Pin the relation before checking for dropped/recreated tables or columns.
	if _, err = tx.ExecContext(ctx, "LOCK TABLE slb_api."+quote(source)+" IN ACCESS SHARE MODE"); err != nil {
		return nil, 403
	}
	var same bool
	err = tx.QueryRowContext(ctx, `SELECT relation_id=to_regclass(format('slb_api.%I',source))
 AND positions=(SELECT array_agg(attnum ORDER BY attname) FROM pg_attribute
 WHERE attrelid=relation_id AND NOT attisdropped AND attname=ANY(fields))
 FROM slb_auth.agent_scopes WHERE agent=$1 AND source=$2`, id, source).Scan(&same)
	if err != nil || !same || applyIdentity(ctx, tx, "") != nil {
		return nil, 403
	}
	t, err := describe(ctx, tx, source)
	if err != nil {
		return nil, 403
	}
	where, args, err := t.filters(q, false)
	if err != nil {
		return nil, 400
	}
	var order []string
	for _, k := range t.keys {
		order = append(order, "item."+quote(k))
	}
	data, _, err := t.readRows(ctx, tx, q, where, args, order, limit, offset, "jsonb_build_object("+strings.Join(parts, ",")+")")
	if err != nil {
		return nil, 400
	}
	if len(data) > 1<<20 {
		return nil, 413
	}
	return data, 200
}
