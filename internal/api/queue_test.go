package api

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestQueueCancellation(t *testing.T) {
	q := newQueue(1)
	if err := q.acquire(t.Context()); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Millisecond)
	defer cancel()
	if err := q.acquire(ctx); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatal(err)
	}
	q.release()
	if s := q.Stats(); s["waiting"] != 0 || s["wait_count"] != 1 || s["wait_ms"] < 1 {
		t.Fatal(s)
	}
	if err := q.acquire(t.Context()); err != nil {
		t.Fatal(err)
	}
	q.release()
}

func TestKeysetBindings(t *testing.T) {
	table := tableInfo{keys: []string{"store", "product"}}
	where, args, err := table.after(`{"product":"9223372036854775807","store":"a'b"}`, " WHERE active=$1", []any{true})
	if err != nil || where != ` WHERE active=$1 AND (item."store",item."product") > ($2,$3)` || len(args) != 3 || args[1] != "a'b" || args[2] != "9223372036854775807" {
		t.Fatal(where, args, err)
	}
}
