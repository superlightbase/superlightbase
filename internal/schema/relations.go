package schema

import (
	"context"
	"database/sql"
)

// Return one link per column pair, grouped by the constraint name and source
// table. conkey and confkey are parallel arrays, including for composite keys.
type link struct {
	Constraint string `json:"constraint"`
	From       string `json:"from"`
	Column     string `json:"column"`
	To         string `json:"to"`
	Target     string `json:"target"`
}

func relations(ctx context.Context, tx *sql.Tx, tables []table) ([]link, error) {
	visible := make(map[string]bool, len(tables))
	for _, t := range tables {
		visible[t.Name] = true
	}
	rows, err := tx.QueryContext(ctx, `SELECT k.conname,src.relname,a.attname,dst.relname,b.attname
 FROM pg_constraint k
 JOIN pg_class src ON src.oid=k.conrelid
 JOIN pg_class dst ON dst.oid=k.confrelid
 CROSS JOIN LATERAL unnest(k.conkey,k.confkey) WITH ORDINALITY AS cols(srcnum,dstnum,pos)
 JOIN pg_attribute a ON a.attrelid=src.oid AND a.attnum=cols.srcnum
 JOIN pg_attribute b ON b.attrelid=dst.oid AND b.attnum=cols.dstnum
 WHERE k.contype='f' AND src.relnamespace='slb_api'::regnamespace
 AND dst.relnamespace=src.relnamespace
 ORDER BY src.relname,k.conname,cols.pos`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	links := []link{}
	for rows.Next() {
		var item link
		if err := rows.Scan(&item.Constraint, &item.From, &item.Column, &item.To, &item.Target); err != nil {
			return nil, err
		}
		if visible[item.From] && visible[item.To] {
			links = append(links, item)
		}
	}
	return links, rows.Err()
}
