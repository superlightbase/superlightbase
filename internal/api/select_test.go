package api

import (
	"reflect"
	"strings"
	"testing"
)

var sampleTable = tableInfo{name: "products", columns: []string{"id", "name", "stock"}, keys: []string{"id"}, writable: map[string]bool{"id": false, "name": true, "stock": true}}

func TestSelectBindings(t *testing.T) {
	q, err := parseSelect("-- test\nSELECT name,id FROM slb_api.products WHERE name ILIKE 'O''Brien; -- %' AND stock >= -2 AND id IS NOT NULL ORDER BY name DESC LIMIT 4 OFFSET 2;")
	if err != nil {
		t.Fatal(err)
	}
	stmt, args, cols, err := q.build(sampleTable)
	if err != nil {
		t.Fatal(err)
	}
	want := `SELECT "name","id" FROM slb_api."products" WHERE "name" ilike $1 AND "stock" >= $2 AND "id" IS NOT NULL ORDER BY "name" DESC,"id" LIMIT 4 OFFSET 2`
	if stmt != want || !reflect.DeepEqual(args, []any{"O'Brien; -- %", "-2"}) || !reflect.DeepEqual(cols, []string{"name", "id"}) {
		t.Fatalf("%s %v %v", stmt, args, cols)
	}
}
func TestSelectRejectsUnsupportedInput(t *testing.T) {
	for _, s := range []string{"", "select", "SELECT id,id FROM products", "SELECT name FROM public.products", "SELECT * FROM products JOIN notes", "SELECT now() FROM products", "SELECT * FROM products WHERE id = '", "SELECT * FROM products LIMIT 0", "SELECT * FROM products OFFSET -1", "SELECT * FROM products ORDER BY unknown", "SELECT * FROM products WHERE id = 3 OR id = 5", "SELECT * FROM products FOR UPDATE", "SELECT * FROM products; DELETE FROM products", strings.Repeat("x ", 513)} {
		q, err := parseSelect(s)
		if err == nil {
			_, _, _, err = q.build(sampleTable)
		}
		if err == nil {
			t.Errorf("accepted %q", s)
		}
	}
}
