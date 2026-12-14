package webhook

import (
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
)

func TestTargetBoundary(t *testing.T) {
	for _, raw := range []string{
		`{"x":{"url":"http://example.test","secret":"01234567890123456789012345678901"}}`,
		`{"x":{"url":"https://user:password@example.test","secret":"01234567890123456789012345678901"}}`,
		`{"x":{"url":"https://example.test","secret":"too-short"}}`,
	} {
		t.Setenv("SLB_WEBHOOK_TARGETS", raw)
		if _, err := New(nil); err == nil {
			t.Fatal("invalid destination")
		}
	}
}

func TestRejectRedirect(t *testing.T) {
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		http.Redirect(w, r, "/other", 307)
	}))
	defer srv.Close()
	t.Setenv("SLB_WEBHOOK_TARGETS", `{"x":{"url":"`+srv.URL+`","secret":"01234567890123456789012345678901"}}`)
	s, err := New(nil)
	if err != nil {
		t.Fatal(err)
	}
	status, ok, retry := s.send(t.Context(), job{name: "x", body: []byte("{}")})
	if status != "307" || ok || retry || hits.Load() != 1 {
		t.Fatal("redirect followed or retried")
	}
}
