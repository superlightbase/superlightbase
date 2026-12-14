// Package schema supports additive changes to ordinary tables in slb_api.
package schema

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"regexp"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

var ident = regexp.MustCompile("^[a-z_][a-z0-9_]{0,62}$")
var types = map[string]string{
	"text": "text", "integer": "integer", "bigint": "bigint", "numeric": "numeric",
	"boolean": "boolean", "date": "date", "timestamp with time zone": "timestamptz", "uuid": "uuid",
}

type Column struct {
	Name      string `json:"name"`
	Type      string `json:"type"`
	Primary   bool   `json:"primary"`
	Auto      bool   `json:"auto"`
	Nullable  bool   `json:"nullable"`
	Reference string `json:"reference"`
}
type change struct {
	Table   string   `json:"table"`
	Access  string   `json:"access"`
	Columns []Column `json:"columns"`
}
type table struct {
	Name        string   `json:"name"`
	App         bool     `json:"app"`
	User        bool     `json:"user"`
	OtherGrants bool     `json:"other_grants"`
	RLS         bool     `json:"rls"`
	Columns     []Column `json:"columns"`
}

// Exclude partitions, inherited tables, and tables not owned by Core.
const catalogSQL = `SELECT c.relname,c.relrowsecurity,
 EXISTS(SELECT FROM aclexplode(c.relacl) WHERE grantee=to_regrole('slb_api_user') AND privilege_type='SELECT'),
 EXISTS(SELECT FROM aclexplode(c.relacl) WHERE grantee=to_regrole('slb_authenticated') AND privilege_type='SELECT'),
 EXISTS(SELECT FROM aclexplode(c.relacl) WHERE grantee<>c.relowner AND grantee IS DISTINCT FROM to_regrole('slb_api_user')),
 a.attname,format_type(a.atttypid,a.atttypmod),NOT a.attnotnull,a.attidentity<>'' OR a.attgenerated<>'' OR a.atthasdef,
 EXISTS(SELECT FROM pg_constraint k WHERE k.conrelid=c.oid AND k.contype='p' AND a.attnum=ANY(k.conkey)),
 coalesce((SELECT dst.relname||'.'||col.attname FROM pg_constraint fk
 JOIN pg_class dst ON dst.oid=fk.confrelid AND dst.relnamespace=c.relnamespace
 JOIN pg_attribute col ON col.attrelid=dst.oid AND col.attnum=fk.confkey[1]
 WHERE fk.conrelid=c.oid AND fk.contype='f' AND fk.conkey=ARRAY[a.attnum] LIMIT 1),'')
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid
 WHERE n.nspname='slb_api' AND c.relkind='r' AND c.relowner=current_user::regrole
 AND c.relname ~ '^[a-z_][a-z0-9_]{0,62}$' AND a.attnum>0 AND NOT a.attisdropped
 AND NOT EXISTS(SELECT FROM pg_inherits WHERE inhparent=c.oid OR inhrelid=c.oid)
 ORDER BY c.relname,a.attnum`

func catalog(ctx context.Context, tx *sql.Tx) ([]table, error) {
	rows, err := tx.QueryContext(ctx, catalogSQL)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []table{}
	for rows.Next() {
		var t table
		var c Column
		if err = rows.Scan(&t.Name, &t.RLS, &t.App, &t.User, &t.OtherGrants, &c.Name, &c.Type, &c.Nullable, &c.Auto, &c.Primary, &c.Reference); err != nil {
			return nil, err
		}
		if len(list) == 0 || list[len(list)-1].Name != t.Name {
			list = append(list, t)
		}
		last := &list[len(list)-1]
		last.Columns = append(last.Columns, c)
	}
	return list, rows.Err()
}

func quote(name string) string { return pgx.Identifier{name}.Sanitize() }

var invalid = errors.New("invalid schema change")
var conflict = errors.New("duplicate table or column")
var permissions = errors.New("unexpected grants")

func reference(list []table, field Column, exposed bool) (string, error) {
	parent, col, ok := strings.Cut(field.Reference, ".")
	if !ok || !ident.MatchString(parent) || !ident.MatchString(col) {
		return "", invalid
	}
	for _, t := range list {
		if t.Name != parent || t.RLS || exposed && !t.App {
			continue
		}
		var pk []Column
		for _, c := range t.Columns {
			if c.Primary {
				pk = append(pk, c)
			}
		}
		if len(pk) == 1 && pk[0].Name == col && pk[0].Type == field.Type {
			return " REFERENCES slb_api." + quote(parent) + "(" + quote(col) + ")", nil
		}
	}
	return "", invalid
}

func statement(req change, list []table, add bool) (string, error) {
	if !ident.MatchString(req.Table) || len(req.Columns) < 1 || len(req.Columns) > 24 {
		return "", invalid
	}
	if add && (len(req.Columns) != 1 || req.Access != "") {
		return "", invalid
	}
	if !add && req.Access != "private" && req.Access != "read" && req.Access != "write" {
		return "", invalid
	}
	seen := map[string]bool{}
	exposed := req.Access != "private"
	if add {
		found := false
		for _, t := range list {
			if t.Name != req.Table {
				continue
			}
			found = true
			// A foreign key must not let additional roles probe the parent table.
			if req.Columns[0].Reference != "" && t.OtherGrants {
				return "", invalid
			}
			exposed = t.App
			for _, c := range t.Columns {
				seen[c.Name] = true
			}
		}
		if !found {
			return "", invalid
		}
	}
	var fields []string
	keys := 0
	for _, c := range req.Columns {
		typ, ok := types[c.Type]
		if !ok || !ident.MatchString(c.Name) || strings.HasPrefix(c.Name, "pg_") {
			return "", invalid
		}
		if seen[c.Name] {
			return "", conflict
		}
		seen[c.Name] = true
		if add && (!c.Nullable || c.Primary || c.Auto) {
			return "", invalid
		}
		field := quote(c.Name) + " " + typ
		if c.Auto {
			if !c.Primary || c.Reference != "" {
				return "", invalid
			}
			switch c.Type {
			case "integer", "bigint":
				field += " GENERATED ALWAYS AS IDENTITY"
			case "uuid":
				field += " DEFAULT gen_random_uuid()"
			default:
				return "", invalid
			}
		}
		if c.Primary {
			if c.Nullable {
				return "", invalid
			}
			keys++
			field += " PRIMARY KEY"
		} else if !c.Nullable {
			field += " NOT NULL"
		}
		if c.Reference != "" {
			ref, err := reference(list, c, exposed)
			if err != nil {
				return "", err
			}
			field += ref
		}
		fields = append(fields, field)
	}
	name := "slb_api." + quote(req.Table)
	if add {
		return "ALTER TABLE ONLY " + name + " ADD COLUMN " + fields[0], nil
	}
	if keys != 1 {
		return "", invalid
	}
	return "CREATE TABLE " + name + " (" + strings.Join(fields, ",") + ")", nil
}

func apply(ctx context.Context, tx *sql.Tx, req change, add bool) error {
	if !ident.MatchString(req.Table) {
		return invalid
	}
	if add {
		if _, err := tx.ExecContext(ctx, "LOCK TABLE ONLY slb_api."+quote(req.Table)+" IN ACCESS EXCLUSIVE MODE"); err != nil {
			return err
		}
	}
	list, err := catalog(ctx, tx)
	if err != nil {
		return err
	}
	stmt, err := statement(req, list, add)
	if err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, stmt); err != nil || add {
		return err
	}
	// Refuse implicit grants from customized ALTER DEFAULT PRIVILEGES.
	var shared bool
	err = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) acl
 WHERE c.relnamespace='slb_api'::regnamespace AND c.relname=$1 AND acl.grantee<>c.relowner)`, req.Table).Scan(&shared)
	if err != nil {
		return err
	}
	if shared {
		return permissions
	}
	if req.Access == "private" {
		return nil
	}
	if _, err = tx.ExecContext(ctx, "SELECT slb.enable_realtime($1)", req.Table); err != nil {
		return err
	}
	grant := "SELECT"
	if req.Access == "write" {
		grant += ", INSERT, UPDATE, DELETE"
	}
	_, err = tx.ExecContext(ctx, "GRANT "+grant+" ON slb_api."+quote(req.Table)+" TO slb_api_user")
	return err
}

func send(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(value)
}
func failure(w http.ResponseWriter, err error) {
	status, msg := 503, "Perubahan gagal. Periksa izin PostgreSQL dan konfigurasi API."
	var pg *pgconn.PgError
	errors.As(err, &pg)
	switch {
	case errors.Is(err, conflict) || pg != nil && (pg.Code == "42P07" || pg.Code == "42701" || pg.Code == "23505"):
		status, msg = 409, "Nama tabel atau kolom sudah digunakan."
	case errors.Is(err, invalid) || pg != nil && (pg.Code == "42P01" || pg.Code == "42703" || pg.Code == "42804"):
		status, msg = 400, "Periksa nama, tipe kolom, primary key dan relasi."
	case errors.Is(err, permissions):
		status, msg = 409, "Hak akses bawaan tidak sesuai. Tabel tidak dibuat."
	case pg != nil && pg.Code == "55P03":
		status, msg = 409, "Tabel sedang digunakan. Coba lagi."
	}
	send(w, status, map[string]string{"error": msg})
}

// Mount must be called under the Studio admin token middleware.
func Mount(r chi.Router, db *sql.DB) {
	handler := func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		read := r.Method == "GET"
		var req change
		if !read {
			kind, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
			dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16384))
			dec.DisallowUnknownFields()
			if kind != "application/json" || dec.Decode(&req) != nil || dec.Decode(new(any)) != io.EOF {
				failure(w, invalid)
				return
			}
		}
		opts := &sql.TxOptions{ReadOnly: read}
		if read {
			opts.Isolation = sql.LevelRepeatableRead
		}
		tx, err := db.BeginTx(ctx, opts)
		if err != nil {
			failure(w, err)
			return
		}
		defer tx.Rollback()
		if _, err = tx.ExecContext(ctx, "SET LOCAL search_path = pg_catalog"); err != nil {
			failure(w, err)
			return
		}
		if _, err = tx.ExecContext(ctx, "SET LOCAL lock_timeout='1500ms'"); err != nil {
			failure(w, err)
			return
		}
		if read {
			list, err := catalog(ctx, tx)
			if err != nil {
				failure(w, err)
				return
			}
			links, err := relations(ctx, tx, list)
			if err != nil {
				failure(w, err)
				return
			}
			send(w, 200, map[string]any{"tables": list, "links": links})
			return
		}
		err = apply(ctx, tx, req, r.Method == "PATCH")
		if err == nil {
			err = tx.Commit()
		}
		if err != nil {
			failure(w, err)
			return
		}
		send(w, 200, map[string]string{"table": req.Table})
	}
	r.Get("/schema", handler)
	r.Post("/schema", handler)
	r.Patch("/schema", handler)
}
