package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
)

// The editor accepts a small SELECT grammar. Never execute the submitted text.
// Identifiers come from describe, operators from fixed lists, values from bindings.
var badSelect = errors.New("unsupported SELECT")
var tokenPattern = regexp.MustCompile(`^(?:[a-zA-Z_][a-zA-Z_0-9]*|-?[0-9]+(?:\.[0-9]+)?|'(?:[^']|'')*'|<=|>=|<>|!=|[=><*.,;()])`)

type tokens []string

func lex(s string) (tokens, error) {
	var out tokens
	for {
		s = strings.TrimLeft(s, " \t\r\n")
		if s == "" {
			return out, nil
		}
		if strings.HasPrefix(s, "--") {
			_, s, _ = strings.Cut(s, "\n")
			continue
		}
		word := tokenPattern.FindString(s)
		if word == "" || len(out) >= 512 {
			return nil, badSelect
		}
		s = s[len(word):]
		if word[0] != '\'' {
			word = strings.ToLower(word)
		}
		out = append(out, word)
	}
}
func (p *tokens) pop() string {
	if len(*p) == 0 {
		return ""
	}
	word := (*p)[0]
	*p = (*p)[1:]
	return word
}
func (p *tokens) take(word string) bool {
	if len(*p) == 0 || (*p)[0] != word {
		return false
	}
	p.pop()
	return true
}

type selection struct {
	name    string
	columns []string
	count   bool
	suffix  tokens
}

func parseSelect(s string) (selection, error) {
	var q selection
	p, err := lex(s)
	if err != nil || !p.take("select") {
		return q, badSelect
	}
	switch {
	case p.take("*"):
	case len(p) >= 4 && p[0] == "count" && p[1] == "(" && p[2] == "*" && p[3] == ")":
		q.count = true
		p = p[4:]
	default:
		seen := map[string]bool{}
		for {
			c := p.pop()
			if !identifier.MatchString(c) || seen[c] {
				return q, badSelect
			}
			seen[c] = true
			q.columns = append(q.columns, c)
			if !p.take(",") {
				break
			}
		}
	}
	if !p.take("from") {
		return q, badSelect
	}
	q.name = p.pop()
	if p.take(".") {
		if q.name != "slb_api" {
			return q, badSelect
		}
		q.name = p.pop()
	}
	if !identifier.MatchString(q.name) {
		return q, badSelect
	}
	q.suffix = p
	return q, nil
}

func (q selection) build(t tableInfo) (string, []any, []string, error) {
	p := q.suffix
	var args []any
	columns := q.columns
	if len(columns) == 0 {
		columns = t.columns
	}
	var fields []string
	for _, c := range columns {
		if _, ok := t.writable[c]; !ok {
			return "", nil, nil, badSelect
		}
		fields = append(fields, quote(c))
	}
	if q.count {
		fields = []string{"count(*)"}
		columns = []string{"count"}
	}
	stmt := "SELECT " + strings.Join(fields, ",") + " FROM slb_api." + quote(t.name)
	if p.take("where") {
		var predicates []string
		for {
			c := p.pop()
			if _, ok := t.writable[c]; !ok {
				return "", nil, nil, badSelect
			}
			op := p.pop()
			switch op {
			case "is":
				op = "IS "
				if p.take("not") {
					op += "NOT "
				}
				if !p.take("null") {
					return "", nil, nil, badSelect
				}
				predicates = append(predicates, quote(c)+" "+op+"NULL")
			case "=", "<>", "!=", ">", ">=", "<", "<=", "like", "ilike":
				v := p.pop()
				switch {
				case strings.HasPrefix(v, "'"):
					v = strings.ReplaceAll(v[1:len(v)-1], "''", "'")
				case v == "true" || v == "false":
				case v != "" && (v[0] == '-' || v[0] >= '0' && v[0] <= '9'):
				default:
					return "", nil, nil, badSelect
				}
				args = append(args, v)
				predicates = append(predicates, fmt.Sprintf("%s %s $%d", quote(c), op, len(args)))
			default:
				return "", nil, nil, badSelect
			}
			if !p.take("and") {
				break
			}
		}
		stmt += " WHERE " + strings.Join(predicates, " AND ")
	}
	var order []string
	if p.take("order") {
		if q.count || !p.take("by") {
			return "", nil, nil, badSelect
		}
		for {
			c := p.pop()
			if _, ok := t.writable[c]; !ok {
				return "", nil, nil, badSelect
			}
			dir := " ASC"
			if p.take("desc") {
				dir = " DESC"
			} else {
				p.take("asc")
			}
			order = append(order, quote(c)+dir)
			if !p.take(",") {
				break
			}
		}
	}
	if !q.count {
		for _, key := range t.keys {
			order = append(order, quote(key))
		}
		stmt += " ORDER BY " + strings.Join(order, ",")
	}
	limit, offset := 50, 0
	var err error
	if p.take("limit") {
		limit, err = strconv.Atoi(p.pop())
		if err != nil || limit < 1 || limit > 100 {
			return "", nil, nil, badSelect
		}
	}
	if p.take("offset") {
		offset, err = strconv.Atoi(p.pop())
		if err != nil || offset < 0 {
			return "", nil, nil, badSelect
		}
	}
	p.take(";")
	if len(p) != 0 {
		return "", nil, nil, badSelect
	}
	stmt += fmt.Sprintf(" LIMIT %d OFFSET %d", limit, offset)
	return stmt, args, columns, nil
}

func runSelect(ctx context.Context, tx *sql.Tx, body map[string]json.RawMessage) ([]byte, int, error) {
	var text string
	if len(body) != 1 || json.Unmarshal(body["sql"], &text) != nil || len(text) > 16384 {
		return nil, 0, badSelect
	}
	q, err := parseSelect(text)
	if err != nil {
		return nil, 0, err
	}
	t, err := describe(ctx, tx, q.name)
	if err != nil {
		return nil, 0, err
	}
	stmt, args, columns, err := q.build(t)
	if err != nil {
		return nil, 0, err
	}
	// Return values in column order, including column names for empty results.
	rows, err := tx.QueryContext(ctx, "SELECT row_to_json(r) FROM ("+stmt+") r", args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	items := []json.RawMessage{}
	for rows.Next() {
		var data []byte
		if err = rows.Scan(&data); err != nil {
			return nil, 0, err
		}
		items = append(items, data)
	}
	if err = rows.Err(); err != nil {
		return nil, 0, err
	}
	result, err := json.Marshal(map[string]any{"columns": columns, "rows": items})
	return result, 200, err
}
