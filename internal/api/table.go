package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/url"
	"sort"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
)

type tableInfo struct {
	name     string
	writable map[string]bool
	keys     []string
	columns  []string
}

func quote(name string) string { return pgx.Identifier{name}.Sanitize() }

func describe(ctx context.Context, tx *sql.Tx, name string) (tableInfo, error) {
	t := tableInfo{name: name, writable: make(map[string]bool)}
	if !identifier.MatchString(name) {
		return t, missing
	}
	rows, err := tx.QueryContext(ctx, `SELECT a.attname, a.attgenerated='' AND a.attidentity='',
 a.attnum=ANY(k.conkey)
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 JOIN pg_constraint k ON k.conrelid=c.oid AND k.contype='p'
 JOIN pg_attribute a ON a.attrelid=c.oid
 WHERE n.nspname='slb_api' AND c.relname=$1 AND c.relkind IN ('r','p')
 AND EXISTS (SELECT FROM aclexplode(c.relacl) acl WHERE acl.grantee=current_user::regrole AND acl.privilege_type='SELECT')
 AND (c.relkind='p' OR NOT EXISTS (SELECT FROM pg_inherits WHERE inhparent=c.oid))
 AND a.attnum>0 AND NOT a.attisdropped
 ORDER BY a.attnum`, name)
	if err != nil {
		return t, err
	}
	defer rows.Close()
	for rows.Next() {
		var col string
		var writable, key bool
		if err := rows.Scan(&col, &writable, &key); err != nil {
			return t, err
		}
		t.columns = append(t.columns, col)
		t.writable[col] = writable
		if key {
			t.keys = append(t.keys, col)
		}
	}
	if err := rows.Err(); err != nil {
		return t, err
	}
	if len(t.keys) == 0 {
		return t, missing
	}
	return t, nil
}

// Construct one many-to-one join from PostgreSQL's ordered FK column pairs.
func (t tableInfo) relation(ctx context.Context, tx *sql.Tx, target string) (string, error) {
	if _, exists := t.writable[target]; exists || !identifier.MatchString(target) {
		return "", invalid
	}
	rows, err := tx.QueryContext(ctx, `SELECT k.oid,a.attname,b.attname
 FROM pg_constraint k
 JOIN pg_class src ON src.oid=k.conrelid JOIN pg_class dst ON dst.oid=k.confrelid
 CROSS JOIN LATERAL unnest(k.conkey,k.confkey) AS pair(l,r)
 JOIN pg_attribute a ON a.attrelid=src.oid AND a.attnum=pair.l
 JOIN pg_attribute b ON b.attrelid=dst.oid AND b.attnum=pair.r
 WHERE k.contype='f' AND src.relnamespace='slb_api'::regnamespace
 AND dst.relnamespace=src.relnamespace AND src.relname=$1 AND dst.relname=$2
 AND EXISTS (SELECT FROM aclexplode(dst.relacl) acl WHERE acl.grantee=current_user::regrole AND acl.privilege_type='SELECT')
 AND (dst.relkind='p' OR NOT EXISTS (SELECT FROM pg_inherits WHERE inhparent=dst.oid))`, t.name, target)
	if err != nil {
		return "", err
	}
	defer rows.Close()
	var conditions []string
	var fk uint32
	for rows.Next() {
		var id uint32
		var from, to string
		if err := rows.Scan(&id, &from, &to); err != nil {
			return "", err
		}
		if fk != 0 && fk != id {
			return "", invalid
		}
		fk = id
		conditions = append(conditions, "item."+quote(from)+"=parent."+quote(to))
	}
	if err := rows.Err(); err != nil {
		return "", err
	}
	if fk == 0 {
		return "", invalid
	}
	return " LEFT JOIN slb_api." + quote(target) + " AS parent ON " + strings.Join(conditions, " AND "), nil
}

var operators = map[string]string{"eq": "=", "neq": "<>", "gt": ">", "gte": ">=", "lt": "<", "lte": "<=", "like": "LIKE", "ilike": "ILIKE"}

func (t tableInfo) filters(q url.Values, write bool) (string, []any, error) {
	var clauses []string
	var args []any
	if write {
		for _, key := range t.keys {
			if !strings.HasPrefix(q.Get(key), "eq.") {
				return "", nil, invalid
			}
		}
	}
	// Stable predicate order allows pgx to reuse prepared statements.
	cols := make([]string, 0, len(q))
	for col := range q {
		cols = append(cols, col)
	}
	sort.Strings(cols)
	for _, col := range cols {
		values := q[col]
		if !write && (col == "limit" || col == "offset" || col == "order" || col == "include" || col == "page.after") {
			continue
		}
		if _, ok := t.writable[col]; !ok {
			return "", nil, invalid
		}
		for _, expr := range values {
			field := "item." + quote(col)
			if expr == "is.null" || expr == "not.is.null" {
				clause := " IS NULL"
				if expr == "not.is.null" {
					clause = " IS NOT NULL"
				}
				clauses = append(clauses, field+clause)
				continue
			}
			op, value, found := strings.Cut(expr, ".")
			if !found || operators[op] == "" {
				return "", nil, invalid
			}
			args = append(args, value)
			clauses = append(clauses, fmt.Sprintf("%s %s $%d", field, operators[op], len(args)))
		}
	}
	if len(clauses) == 0 {
		return "", nil, nil
	}
	return " WHERE " + strings.Join(clauses, " AND "), args, nil
}

func number(q url.Values, key string, fallback int) (int, error) {
	if !q.Has(key) {
		return fallback, nil
	}
	n, err := strconv.Atoi(q.Get(key))
	if err != nil || n < 0 {
		return 0, invalid
	}
	return n, nil
}

func (t tableInfo) list(ctx context.Context, tx *sql.Tx, q url.Values) ([]byte, int, error) {
	for _, key := range []string{"limit", "offset", "order", "include", "page.after"} {
		if len(q[key]) > 1 {
			return nil, 0, invalid
		}
	}
	limit, err := number(q, "limit", 50)
	if err != nil || limit < 1 || limit > 100 {
		return nil, 0, invalid
	}
	offset, err := number(q, "offset", 0)
	if err != nil {
		return nil, 0, invalid
	}
	order := []string{}
	if q.Has("order") {
		for _, term := range strings.Split(q.Get("order"), ",") {
			col, direction, hasDirection := strings.Cut(term, ".")
			if !hasDirection {
				direction = "asc"
			}
			if _, ok := t.writable[col]; !ok || (direction != "desc" && direction != "asc") {
				return nil, 0, invalid
			}
			order = append(order, "item."+quote(col)+" "+direction)
		}
	}
	for _, key := range t.keys {
		order = append(order, "item."+quote(key))
	}
	where, args, err := t.filters(q, false)
	if err != nil {
		return nil, 0, err
	}
	if q.Has("page.after") {
		if q.Has("order") || q.Has("offset") {
			return nil, 0, invalid
		}
		where, args, err = t.after(q.Get("page.after"), where, args)
		if err != nil {
			return nil, 0, err
		}
	}
	return t.readRows(ctx, tx, q, where, args, order, limit, offset, "to_jsonb(item.*)")
}

func (t tableInfo) readRows(ctx context.Context, tx *sql.Tx, q url.Values, where string, args []any, order []string, limit, offset int, projection string) ([]byte, int, error) {
	join := ""
	var err error
	if q.Has("include") {
		target := q.Get("include")
		join, err = t.relation(ctx, tx, target)
		if err != nil {
			return nil, 0, err
		}
		args = append(args, target)
		projection += fmt.Sprintf(" || jsonb_build_object($%d::text,to_jsonb(parent.*))", len(args))
	}
	query := "SELECT " + projection + " FROM slb_api." + quote(t.name) + " AS item" + join + where +
		" ORDER BY " + strings.Join(order, ",") + fmt.Sprintf(" LIMIT $%d OFFSET $%d", len(args)+1, len(args)+2)
	args = append(args, limit, offset)
	rows, err := tx.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	items := []json.RawMessage{}
	for rows.Next() {
		var data []byte
		if err := rows.Scan(&data); err != nil {
			return nil, 0, err
		}
		items = append(items, data)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, err
	}
	data, err := json.Marshal(items)
	return data, 200, err
}

func (t tableInfo) write(ctx context.Context, tx *sql.Tx, method string, q url.Values, body map[string]json.RawMessage) ([]byte, int, error) {
	if method == "POST" && len(q) > 0 {
		return nil, 0, invalid
	}
	where, args, err := t.filters(q, method != "POST")
	if err != nil {
		return nil, 0, err
	}
	table := "slb_api." + quote(t.name)
	statement := "DELETE FROM " + table + " AS item" + where
	status := 200
	if method != "DELETE" {
		if len(body) == 0 {
			return nil, 0, invalid
		}
		var cols []string
		for col := range body {
			if !t.writable[col] {
				return nil, 0, invalid
			}
			cols = append(cols, quote(col))
		}
		sort.Strings(cols)
		columns := "(" + strings.Join(cols, ",") + ")"
		payload, err := json.Marshal(body)
		if err != nil {
			return nil, 0, invalid
		}
		args = append(args, payload)
		source := fmt.Sprintf("SELECT %s FROM jsonb_populate_record(NULL::%s,$%d::jsonb)", strings.Join(cols, ","), table, len(args))
		if method == "POST" {
			status = 201
			statement = "INSERT INTO " + table + " AS item " + columns + " " + source
		} else {
			statement = "UPDATE " + table + " AS item SET " + columns + "=(" + source + ")" + where
		}
	}
	var result []byte
	err = tx.QueryRowContext(ctx, statement+" RETURNING to_jsonb(item.*)", args...).Scan(&result)
	return result, status, err
}

// after seeks in the same primary-key column order used for the default sort.
// Values travel as strings so bigint and decimal keys retain their precision.
func (t tableInfo) after(raw, where string, args []any) (string, []any, error) {
	var cursor map[string]*string
	if len(raw) > 8192 || json.Unmarshal([]byte(raw), &cursor) != nil || len(cursor) != len(t.keys) {
		return "", nil, invalid
	}
	var columns, params []string
	for _, key := range t.keys {
		v := cursor[key]
		if v == nil {
			return "", nil, invalid
		}
		args = append(args, *v)
		columns = append(columns, "item."+quote(key))
		params = append(params, fmt.Sprintf("$%d", len(args)))
	}
	if where == "" {
		where = " WHERE "
	} else {
		where += " AND "
	}
	return where + "(" + strings.Join(columns, ",") + ") > (" + strings.Join(params, ",") + ")", args, nil
}
