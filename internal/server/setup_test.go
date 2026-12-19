package server

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

func TestSetupBoundaries(t *testing.T) {
	in := setupInput{Project: "Toko", Database: "toko_1", User: "local", Password: "test:/@?#%", Port: 5432, Connections: 6}
	if !in.valid() {
		t.Fatal("valid settings rejected")
	}
	u, err := url.Parse(in.dsn(in.Database))
	if err != nil || u.Host != "127.0.0.1:5432" || u.Path != "/toko_1" {
		t.Fatal("unexpected connection target")
	}
	if pass, ok := u.User.Password(); !ok || pass != in.Password {
		t.Fatal("credential encoding")
	}
	for _, name := range []string{"", "0project", "a/b", "test;", "foo?host=other", strings.Repeat("x", 64)} {
		in.Database = name
		if in.valid() {
			t.Errorf("accepted database name %q", name)
		}
	}
}

func TestExpiredSetupLink(t *testing.T) {
	const host = "127.0.0.1:8090"
	setup := setupHandler{host: host, token: "private", expires: time.Now().Add(-time.Minute)}
	for _, tc := range []struct {
		host, origin, token string
		status              int
	}{
		{host, "http://" + host, "private", 410},
		{host, "http://" + host, "invalid", 403},
		{host, "http://localhost:8090", "private", 403},
		{"example.test", "http://" + host, "private", 403},
	} {
		r := httptest.NewRequest(http.MethodPost, "http://"+tc.host+"/setup/finish", strings.NewReader("{}"))
		r.Header.Set("X-SLB-Setup", tc.token)
		r.Header.Set("Origin", tc.origin)
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		setup.ServeHTTP(w, r)
		if w.Code != tc.status {
			t.Errorf("got %d, want %d", w.Code, tc.status)
		}
	}
}
