package pos

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"github.com/lib/pq"
	"github.com/staticbackendhq/core/database/postgresql"
	"github.com/staticbackendhq/core/model"
	"os"
	"testing"
)

func check(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func connect(t *testing.T, user string) *sql.DB {
	t.Helper()
	socket := os.Getenv("POS_SOCKET")
	if socket == "" {
		t.Fatal("use run.sh with a private cluster")
	}
	db, err := sql.Open("postgres", "host="+socket+" port=5432 sslmode=disable dbname=postgres user="+user+" connect_timeout=3")
	check(t, err)
	t.Cleanup(func() { db.Close() })
	db.SetMaxOpenConns(10)
	check(t, db.Ping())
	return db
}

func parallel(t *testing.T, n int, call func(int) (string, error)) map[string]int {
	t.Helper()
	type result struct {
		status string
		err    error
	}
	results := make(chan result, n)
	start := make(chan struct{})
	for i := range n {
		go func() {
			<-start
			status, err := call(i)
			results <- result{status, err}
		}()
	}
	close(start)
	counts := map[string]int{}
	for range n {
		r := <-results
		check(t, r.err)
		counts[r.status]++
	}
	return counts
}

func TestStaticBackend(t *testing.T) {
	db := connect(t, "tester")
	adapter := postgresql.PostgreSQL{DB: db, PublishDocument: func(model.Auth, string, string, string, any) {}}
	auth := model.Auth{AccountID: "00000000-0000-4000-8000-000000000001", UserID: "00000000-0000-4000-8000-000000000002"}
	const collection = "products_700_"
	_, err := db.Exec("CREATE EXTENSION \"uuid-ossp\"")
	check(t, err)
	ids := map[string]string{}
	for _, project := range []string{"a", "b"} {
		_, err := db.Exec(fmt.Sprintf(`CREATE SCHEMA %[1]s;
   CREATE TABLE %[1]s.sb_accounts(id uuid PRIMARY KEY);
   CREATE TABLE %[1]s.sb_tokens(id uuid PRIMARY KEY)`, project))
		check(t, err)
		_, err = db.Exec("INSERT INTO "+project+".sb_accounts VALUES($1)", auth.AccountID)
		check(t, err)
		_, err = db.Exec("INSERT INTO "+project+".sb_tokens VALUES($1)", auth.UserID)
		check(t, err)
		row, err := adapter.CreateDocument(auth, project, collection, map[string]any{"sku": "kopi", "stock": 10})
		check(t, err)
		ids[project] = row["id"].(string)
	}
	_, err = adapter.GetDocumentByID(auth, "a", collection, ids["b"])
	if !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("unexpected foreign read: %v", err)
	}
	err = adapter.IncrementValue(auth, "a", collection, ids["b"], "stock", -1)
	if !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("unexpected foreign update: %v", err)
	}
	results := parallel(t, 50, func(int) (string, error) {
		return "updated", adapter.IncrementValue(auth, "a", collection, ids["a"], "stock", -1)
	})
	for _, project := range []string{"a", "b"} {
		row, err := adapter.GetDocumentByID(auth, project, collection, ids[project])
		check(t, err)
		t.Logf("StaticBackend project=%s stock=%v updates to A=%d", project, row["stock"], results["updated"])
		if project == "b" && row["stock"] != float64(10) {
			t.Fatal("B changed")
		}
		if project == "a" && row["stock"] != float64(10-results["updated"]) {
			t.Fatal("lost update")
		}
	}

	// Repeat with just one extra database constraint and the same upstream method.
	_, err = db.Exec(`UPDATE a.products SET data=jsonb_set(data,'{stock}','10');
	    ALTER TABLE a.products ADD CONSTRAINT valid_stock CHECK (
	        data ? 'stock' AND jsonb_typeof(data->'stock')='number'
	        AND (data->>'stock')::integer >= 0
	    )`)
	check(t, err)
	guarded := parallel(t, 50, func(int) (string, error) {
		err := adapter.IncrementValue(auth, "a", collection, ids["a"], "stock", -1)
		var pgErr *pq.Error
		if errors.As(err, &pgErr) && pgErr.Constraint == "valid_stock" {
			return "rejected", nil
		}
		return "updated", err
	})
	row, err := adapter.GetDocumentByID(auth, "a", collection, ids["a"])
	check(t, err)
	t.Log("StaticBackend + CHECK", guarded, "stock", row["stock"])
	if guarded["updated"] != 10 || guarded["rejected"] != 40 || row["stock"] != float64(0) {
		t.Fatal("stock constraint failed")
	}
}

// Project is selected by the trusted Go caller and expires with the transaction.
func sell(ctx context.Context, db *sql.DB, project, receipt, sku string, qty int) (string, error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	if _, err = tx.ExecContext(ctx, "SELECT set_config('slb.project',$1,true)", project); err != nil {
		return "", err
	}
	var status string
	err = tx.QueryRowContext(ctx, "SELECT pos.sell($1,$2,$3)", receipt, sku, qty).Scan(&status)
	if err != nil {
		return "", err
	}
	return status, tx.Commit()
}

func TestCore(t *testing.T) {
	admin := connect(t, "tester")
	schema, err := os.ReadFile("core.sql")
	check(t, err)
	_, err = admin.Exec(string(schema))
	check(t, err)
	db := connect(t, "cashier")
	ctx := t.Context()
	var pgErr *pq.Error
	_, err = db.Exec("UPDATE pos.products SET stock=0")
	if !errors.As(err, &pgErr) || pgErr.Code != "42501" {
		t.Fatalf("expected denied direct update: %v", err)
	}
	expect := func(project, receipt, sku string, qty int, want string) {
		t.Helper()
		got, err := sell(ctx, db, project, receipt, sku, qty)
		check(t, err)
		if got != want {
			t.Fatalf("%s got %s want %s", receipt, got, want)
		}
	}
	expect("a", "foreign", "teh", 1, "missing")
	expect("a", "zero", "kopi", 0, "invalid")
	expect("a", "negative", "kopi", -1, "invalid")
	expect("a", "large", "kopi", 11, "sold_out")
	_, err = admin.Exec("ALTER TABLE pos.products ADD CONSTRAINT simulated_failure CHECK (stock <> 9)")
	check(t, err)
	_, err = sell(ctx, db, "a", "rollback", "kopi", 1)
	if !errors.As(err, &pgErr) || pgErr.Constraint != "simulated_failure" {
		t.Fatalf("expected rollback: %v", err)
	}
	_, err = admin.Exec("ALTER TABLE pos.products DROP CONSTRAINT simulated_failure")
	check(t, err)
	results := parallel(t, 50, func(i int) (string, error) {
		return sell(ctx, db, "a", fmt.Sprint(i), "kopi", 1)
	})
	t.Log("Core A", results)
	if results["sold"] != 10 || results["sold_out"] != 40 {
		t.Fatal(results)
	}
	// Reuse a successful receipt across projects, then retry it concurrently.
	var receipt string
	check(t, admin.QueryRow("SELECT receipt FROM pos.sales WHERE project='a' ORDER BY receipt LIMIT 1").Scan(&receipt))
	expect("a", receipt, "kopi", 1, "replay")
	expect("a", receipt, "kopi", 2, "conflict")
	retries := parallel(t, 50, func(int) (string, error) {
		return sell(ctx, db, "b", receipt, "kopi", 9)
	})
	t.Log("Core B", retries)
	if retries["sold"] != 1 || retries["replay"] != 49 {
		t.Fatal(retries)
	}
	last := parallel(t, 2, func(i int) (string, error) {
		return sell(ctx, db, "b", fmt.Sprintf("last%d", i), "kopi", 1)
	})
	t.Log("last item", last)
	if last["sold"] != 1 || last["sold_out"] != 1 {
		t.Fatal(last)
	}
	db.SetMaxOpenConns(1)
	for _, project := range []string{"a", "b", "a"} {
		tx, err := db.BeginTx(ctx, nil)
		check(t, err)
		defer tx.Rollback()
		_, err = tx.Exec("SELECT set_config('slb.project',$1,true)", project)
		check(t, err)
		var stock, total, count, foreign int
		check(t, tx.QueryRow(`SELECT p.stock,sum(s.qty),count(*),count(*) FILTER (WHERE p.project<>$1)
    FROM pos.products p JOIN pos.sales s USING(project,sku)
    WHERE sku='kopi' GROUP BY p.stock`, project).Scan(&stock, &total, &count, &foreign))
		if stock != 0 || total != 10 || foreign != 0 || count != map[string]int{"a": 10, "b": 2}[project] {
			t.Fatal(project, stock, total, count, foreign)
		}
		check(t, tx.Commit())
		var visible int
		check(t, db.QueryRow("SELECT (SELECT count(*) FROM pos.products)+(SELECT count(*) FROM pos.sales)").Scan(&visible))
		if visible != 0 {
			t.Fatal("project context leaked")
		}
	}
	_, err = admin.Exec("INSERT INTO pos.sales VALUES ('a','invalid','teh',1)")
	if !errors.As(err, &pgErr) || pgErr.Code != "23503" {
		t.Fatalf("expected foreign key rejection: %v", err)
	}
}
