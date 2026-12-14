package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/go-chi/chi/v5"
)

func TestRequestLogPrivacy(t *testing.T) {
	log := new(requestLog)
	router := chi.NewRouter()
	router.Use(log.observe)
	router.Post("/rest/v1/{table}", func(w http.ResponseWriter, r *http.Request) { http.Error(w, "private-response", 409) })
	router.Get("/health", func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(503) })
	router.Get("/metrics", func(w http.ResponseWriter, r *http.Request) {})
	router.Get("/studio/admin/logs", log.serve)
	for _, item := range []struct{ method, path string }{
		{"POST", "/rest/v1/private-table?name=private-query"},
		{"GET", "/auth/v1/private-unknown"},
		{"GET", "/health"}, {"GET", "/metrics"}, {"GET", "/studio/admin/logs"},
	} {
		req := httptest.NewRequest(item.method, item.path, strings.NewReader("private-body"))
		req.Header.Set("Authorization", "Bearer private-key")
		router.ServeHTTP(httptest.NewRecorder(), req)
	}
	if s := log.api.snapshot(); s.Total != 2 || s.Denied != 2 || s.Errors != 0 {
		t.Fatalf("%+v", s)
	}
	entries, _ := log.snapshot(0)
	raw, _ := json.Marshal(entries)
	if strings.Contains(string(raw), "private") || len(entries) != 3 || entries[0].Status != 503 || entries[1].Route != "(unmatched)" || entries[2].Route != "/rest/v1/{table}" || entries[2].Status != 409 {
		t.Fatalf("unexpected log %s", raw)
	}
}

func TestRequestLogWrapAndCursor(t *testing.T) {
	var l requestLog
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Go(func() {
			for j := 0; j < 100; j++ {
				l.append(requestEntry{})
			}
		})
	}
	wg.Wait()
	list, reset := l.snapshot(0)
	if !reset || len(list) != logCapacity {
		t.Fatal("incorrect capacity")
	}
	for i := 1; i < len(list); i++ {
		if list[i-1].ID <= list[i].ID {
			t.Fatal("wrong order")
		}
	}
	if delta, reset := l.snapshot(list[0].ID); reset || len(delta) != 0 {
		t.Fatal("polling the latest entry must return an empty delta")
	}
	delta, reset := l.snapshot(list[3].ID)
	if reset || len(delta) != 3 {
		t.Fatal("invalid delta")
	}
	if _, reset = l.snapshot(list[len(list)-1].ID - 1); !reset {
		t.Fatal("old cursor not reset")
	}
}
