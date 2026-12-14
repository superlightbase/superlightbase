package schema

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"superlightbase/migrations"
)

var stale = errors.New("stale migration")
var unsafeRollback = errors.New("unsafe rollback")
var backupFailed = errors.New("migration backup unavailable")

type migrationRequest struct {
	change
	Plan    string `json:"plan"`
	ID      int64  `json:"id"`
	Confirm string `json:"confirm"`
}
type plan struct {
	Table      string   `json:"table"`
	Operation  string   `json:"operation"`
	SQL        string   `json:"sql"`
	Before     []Column `json:"before"`
	After      []Column `json:"after"`
	Plan       string   `json:"plan"`
	Backup     string   `json:"backup,omitempty"`
	column     string
	reversible bool
	afterHash  string
}
type coreEntry struct {
	Version int64     `json:"version"`
	Name    string    `json:"name"`
	At      time.Time `json:"at"`
}

func history(ctx context.Context, tx *sql.Tx) (json.RawMessage, []coreEntry, error) {
	var events json.RawMessage
	err := tx.QueryRowContext(ctx, `SELECT coalesce(json_agg(x),'[]') FROM (
 SELECT h.id,h.at,h.operation,h.target,h.column_name,h.sql_text,h.backup,h.actor,h.reverts,
 h.reversible AND h.id=(SELECT max(id) FROM slb_auth.schema_history) AS can_rollback
 FROM slb_auth.schema_history h ORDER BY h.id DESC LIMIT 100)x`).Scan(&events)
	if err != nil {
		return nil, nil, err
	}
	rows, err := tx.QueryContext(ctx, `SELECT version_id,tstamp AT TIME ZONE current_setting('TimeZone')
 FROM public.slb_migrations WHERE is_applied AND version_id>0 ORDER BY version_id DESC`)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	names := migrations.Names()
	entries := []coreEntry{}
	for rows.Next() {
		var e coreEntry
		if err = rows.Scan(&e.Version, &e.At); err != nil {
			return nil, nil, err
		}
		e.Name = names[e.Version]
		entries = append(entries, e)
	}
	return events, entries, rows.Err()
}

func hash(v any) string {
	data, _ := json.Marshal(v)
	return fmt.Sprintf("%x", sha256.Sum256(data))
}

// Bind a reviewed table to its physical identity, including dropped columns.
// A restore or recreation must never make an old rollback eligible.
func snapshot(ctx context.Context, tx *sql.Tx, list []table, name string) ([]Column, string, error) {
	for _, t := range list {
		if t.Name != name {
			continue
		}
		var identity string
		err := tx.QueryRowContext(ctx, `SELECT json_build_array(c.oid,c.relnatts,c.relacl,c.relforcerowsecurity,
 (SELECT json_agg(json_build_array(attnum,attname,atttypid,atttypmod,attisdropped,attacl) ORDER BY attnum)
 FROM pg_attribute WHERE attrelid=c.oid AND attnum>0))::text
 FROM pg_class c WHERE c.relnamespace='slb_api'::regnamespace AND c.relname=$1`, name).Scan(&identity)
		return t.Columns, hash([]any{t, identity}), err
	}
	return []Column{}, "", nil
}

func commands(req change, list []table, add bool) ([]string, error) {
	stmt, err := statement(req, list, add)
	if err != nil {
		return nil, err
	}
	out := []string{stmt}
	if add {
		return out, nil
	}
	// The table identifier has passed the restricted identifier grammar.
	out = append(out, `DO $guard$
BEGIN
 IF EXISTS (SELECT FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) acl
 WHERE c.relnamespace='slb_api'::regnamespace AND c.relname='`+req.Table+`' AND acl.grantee<>c.relowner)
 THEN RAISE EXCEPTION 'Unexpected default grants' USING ERRCODE='SL001'; END IF;
END
$guard$`)
	if req.Access != "private" {
		grant := "SELECT"
		if req.Access == "write" {
			grant += ", INSERT, UPDATE, DELETE"
		}
		out = append(out, "SELECT slb.enable_realtime('"+req.Table+"')", "GRANT "+grant+" ON slb_api."+quote(req.Table)+" TO slb_api_user")
	}
	return out, nil
}

func checkRollback(ctx context.Context, tx *sql.Tx, p *plan) error {
	var safe bool
	err := tx.QueryRowContext(ctx, `SELECT NOT c.relrowsecurity AND NOT a.attnotnull AND NOT a.atthasdef
 AND a.attacl IS NULL AND a.attidentity='' AND a.attgenerated=''
 AND col_description(c.oid,a.attnum) IS NULL
 AND NOT EXISTS(SELECT FROM pg_depend WHERE refclassid='pg_class'::regclass AND refobjid=c.oid AND refobjsubid=a.attnum)
 AND NOT EXISTS(SELECT FROM slb_auth.webhooks WHERE source=$1 AND $2=ANY(fields))
 AND NOT EXISTS(SELECT FROM slb_auth.agent_scopes WHERE source=$1 AND $2=ANY(fields))
 FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid
 WHERE c.relnamespace='slb_api'::regnamespace AND c.relname=$1 AND a.attname=$2 AND NOT a.attisdropped`, p.Table, p.column).Scan(&safe)
	if err != nil || !safe {
		return unsafeRollback
	}
	var used bool
	err = tx.QueryRowContext(ctx, "SELECT EXISTS (SELECT FROM ONLY slb_api."+quote(p.Table)+" WHERE "+quote(p.column)+" IS NOT NULL)").Scan(&used)
	if err != nil || used {
		return unsafeRollback
	}
	return nil
}

// Run exactly the same generated statements for preview and application.
// The caller rolls the first pass back to a savepoint before running pg_dump.
func executePlan(ctx context.Context, tx *sql.Tx, req migrationRequest, add bool) (plan, error) {
	p := plan{Table: req.Table, Operation: "create"}
	var last int64
	if err := tx.QueryRowContext(ctx, "SELECT coalesce(max(id),0) FROM slb_auth.schema_history").Scan(&last); err != nil {
		return p, err
	}
	var expected string
	if req.ID != 0 {
		p.Operation = "rollback"
		if req.ID != last {
			return p, unsafeRollback
		}
		err := tx.QueryRowContext(ctx, "SELECT target,column_name,fingerprint FROM slb_auth.schema_history WHERE id=$1 AND reversible AND operation='add'", req.ID).Scan(&p.Table, &p.column, &expected)
		if err != nil || !ident.MatchString(p.column) {
			return p, unsafeRollback
		}
	} else if add {
		p.Operation = "add"
	}
	if !ident.MatchString(p.Table) {
		return p, invalid
	}
	if p.Operation != "create" {
		if _, err := tx.ExecContext(ctx, "LOCK TABLE ONLY slb_api."+quote(p.Table)+" IN ACCESS EXCLUSIVE MODE"); err != nil {
			return p, err
		}
	}
	list, err := catalog(ctx, tx)
	if err != nil {
		return p, err
	}
	var before string
	p.Before, before, err = snapshot(ctx, tx, list, p.Table)
	if err != nil {
		return p, err
	}
	var stmts []string
	if req.ID != 0 {
		if before != expected {
			return p, stale
		}
		if err = checkRollback(ctx, tx, &p); err != nil {
			return p, err
		}
		stmts = []string{"ALTER TABLE ONLY slb_api." + quote(p.Table) + " DROP COLUMN " + quote(p.column) + " RESTRICT"}
	} else {
		stmts, err = commands(req.change, list, add)
		if err != nil {
			return p, err
		}
		if add {
			p.column = req.Columns[0].Name
			p.reversible = req.Columns[0].Reference == ""
			for _, t := range list {
				if t.Name == p.Table && t.RLS {
					p.reversible = false
				}
			}
		}
	}
	p.SQL = strings.Join(stmts, ";\n") + ";"
	p.Plan = hash([]any{last, before, list, p.SQL, req.ID})
	if req.Plan != "" && req.Plan != p.Plan {
		return p, stale
	}
	for _, stmt := range stmts {
		if _, err = tx.ExecContext(ctx, stmt); err != nil {
			return p, err
		}
	}
	after, err := catalog(ctx, tx)
	if err != nil {
		return p, err
	}
	p.After, p.afterHash, err = snapshot(ctx, tx, after, p.Table)
	return p, err
}

func migrate(r *http.Request, db *sql.DB, req migrationRequest, preview bool, backup func(context.Context) (string, error)) (plan, error) {
	ctx := r.Context()
	var p plan
	if req.ID != 0 && !preview && req.Plan == "" {
		return p, invalid
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return p, err
	}
	defer tx.Rollback()
	var locked bool
	if err = tx.QueryRowContext(ctx, "SELECT pg_try_advisory_xact_lock(834562170)").Scan(&locked); err != nil {
		return p, err
	}
	if !locked {
		return p, stale
	}
	for _, stmt := range []string{"SET LOCAL search_path=pg_catalog", "SET LOCAL lock_timeout='1500ms'", "SAVEPOINT validation"} {
		if _, err = tx.ExecContext(ctx, stmt); err != nil {
			return p, err
		}
	}
	p, err = executePlan(ctx, tx, req, r.Method == "PATCH")
	if err != nil || preview {
		return p, err
	}
	if _, err = tx.ExecContext(ctx, "ROLLBACK TO SAVEPOINT validation"); err != nil {
		return p, err
	}
	req.Plan = p.Plan
	archive, err := backup(ctx)
	if err != nil {
		return p, backupFailed
	}
	p, err = executePlan(ctx, tx, req, r.Method == "PATCH")
	if err != nil {
		return p, err
	}
	p.Backup = archive
	actor := sha256.Sum256([]byte(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")))
	_, err = tx.ExecContext(ctx, `INSERT INTO slb_auth.schema_history(actor,operation,target,column_name,sql_text,backup,fingerprint,reversible,reverts)
 VALUES($1,$2,$3,NULLIF($4,''),$5,$6,$7,$8,NULLIF($9::bigint,0))`, fmt.Sprintf("%x", actor[:6]), p.Operation, p.Table, p.column, p.SQL, archive, p.afterHash, p.reversible, req.ID)
	if err != nil {
		return p, err
	}
	return p, tx.Commit()
}
