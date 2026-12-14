package auth

import (
	"bytes"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"github.com/pquerna/otp/totp"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	_ "github.com/jackc/pgx/v5/stdlib"
)

type providerStub struct{}

func (providerStub) RoundTrip(r *http.Request) (*http.Response, error) {
	var data string
	switch r.URL.String() {
	case "https://oauth2.googleapis.com/token", "https://github.com/login/oauth/access_token":
		if r.PostFormValue("client_secret") != "test-only-secret" || len(r.PostFormValue("code_verifier")) != 43 {
			return nil, unauthorized
		}
		data = `{"access_token":"test-only-token"}`
	case "https://openidconnect.googleapis.com/v1/userinfo":
		data = `{"sub":"google-1","email":"social@example.test","email_verified":true}`
	case "https://api.github.com/user":
		data = `{"id":123456,"email":"ignored@example.test"}`
	case "https://api.github.com/user/emails?per_page=100":
		data = `[{"email":"ignored@example.test","primary":false,"verified":true},{"email":"social@example.test","primary":true,"verified":true}]`
	default:
		return nil, unauthorized
	}
	if r.Method == "GET" && r.Header.Get("Authorization") != "Bearer test-only-token" {
		return nil, unauthorized
	}
	return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(data))}, nil
}

func TestProviderConfig(t *testing.T) {
	t.Setenv("SLB_GOOGLE_CLIENT_ID", "test")
	t.Setenv("SLB_GOOGLE_CLIENT_SECRET", "test")
	for _, origin := range []string{"http://example.test", "https://a@b.test", "https://a.test/path", "https://a.test/?foo=x"} {
		t.Setenv("SLB_OAUTH_ORIGIN", origin)
		if configFor("google").ready() {
			t.Fatal("invalid origin accepted")
		}
	}
	t.Setenv("SLB_OAUTH_ORIGIN", "https://example.test")
	if !configFor("google").ready() || configFor("custom").ready() {
		t.Fatal("provider validation")
	}
}

func testOAuth(t *testing.T) *Service {
	t.Helper()
	dsn := os.Getenv("SLB_OAUTH_TEST_DB")
	if dsn == "" {
		t.Skip("requires scripts/test-core.sh")
	}
	re := regexp.MustCompile(`^host=(/tmp/slb-core\.[a-zA-Z0-9]+) port=5432 user=tester dbname=postgres sslmode=disable$`)
	parts := re.FindStringSubmatch(dsn)
	if parts == nil {
		t.Fatal("expected disposable cluster")
	}
	if _, err := os.Stat(filepath.Join(parts[1], "pg", "postmaster.pid")); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("pgx", dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	t.Setenv("SLB_OAUTH_ORIGIN", "http://127.0.0.1:8090")
	for _, name := range []string{"GOOGLE", "GITHUB"} {
		t.Setenv("SLB_"+name+"_CLIENT_ID", "test-id")
		t.Setenv("SLB_"+name+"_CLIENT_SECRET", "test-only-secret")
	}
	s, err := New(t.Context(), db, "")
	if err != nil {
		t.Fatal(err)
	}
	s.providerTransport = providerStub{}
	return s
}
func TestOAuthFlows(t *testing.T) {
	s := testOAuth(t)
	r := chi.NewRouter()
	s.Mount(r)
	s.mountProviders(r)
	call := func(path, method, token string, in any, status int) map[string]any {
		t.Helper()
		raw, _ := json.Marshal(in)
		req := httptest.NewRequest(method, path, bytes.NewReader(raw))
		req.Header.Set("Content-Type", "application/json")
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		if w.Code != status || strings.Contains(w.Body.String(), "test-only-") {
			t.Fatalf("%s unexpected response status %d", path, w.Code)
		}
		var out map[string]any
		json.Unmarshal(w.Body.Bytes(), &out)
		return out
	}
	t.Cleanup(func() { s.db.Exec("UPDATE slb_auth.oauth_providers SET enabled=false") })
	const base = "/auth/v1/oauth/"
	for _, p := range []string{"google", "github"} {
		call(base+p+"/start", "POST", "", nil, 400)
		call("/oauth/"+p, "PUT", "", map[string]bool{"enabled": true}, 200)
	}
	call("/oauth", "GET", "", nil, 200)
	verifier := strings.Repeat("a", 43)
	sum := sha256.Sum256([]byte(verifier))
	challenge := base64.RawURLEncoding.EncodeToString(sum[:])
	begin := func(name, jwt string) map[string]string {
		data := call(base+name+"/start", "POST", jwt, map[string]string{"challenge": challenge}, 200)
		u, err := url.Parse(data["url"].(string))
		if err != nil || u.Query().Get("code_challenge") != challenge || u.Query().Get("code_challenge_method") != "S256" || u.Query().Get("state") != data["state"] {
			t.Fatal("wrong authorization parameters")
		}
		return map[string]string{"state": data["state"].(string), "verifier": verifier, "code": "test"}
	}
	exchange := func(name, jwt string, body map[string]string, status int) map[string]any {
		return call(base+name+"/exchange", "POST", jwt, body, status)
	}
	body := begin("google", "")
	body["verifier"] = strings.Repeat("b", 43)
	exchange("google", "", body, 400)
	body["verifier"] = verifier
	exchange("github", "", body, 400)
	login := exchange("google", "", body, 200)
	token := login["access_token"].(string)
	exchange("google", "", body, 400)
	call("/auth/v1/identities/google", "DELETE", token, nil, 409)
	exchange("github", "", begin("github", ""), 409)
	link := begin("github", token)
	exchange("github", "", link, 400)
	exchange("github", token, link, 200)
	next := exchange("github", "", begin("github", ""), 200)
	if login["user"].(map[string]any)["id"] != next["user"].(map[string]any)["id"] {
		t.Fatal("identity mismatch")
	}
	call("/oauth/google", "PUT", "", map[string]bool{"enabled": false}, 200)
	call("/auth/v1/identities/github", "DELETE", token, nil, 409)
	call("/oauth/google", "PUT", "", map[string]bool{"enabled": true}, 200)
	call("/auth/v1/identities/github", "DELETE", token, nil, 200)
	exchange("github", "", begin("github", ""), 409)
	setup := call("/auth/v1/mfa/enroll", "POST", token, nil, 200)
	code, err := totp.GenerateCode(setup["secret"].(string), time.Now())
	if err != nil {
		t.Fatal(err)
	}
	recovery := call("/auth/v1/mfa/confirm", "POST", token, map[string]string{"code": code}, 200)
	pending := exchange("google", "", begin("google", ""), 200)
	if pending["mfa_required"] != true || pending["access_token"] != nil || pending["refresh_token"] != nil {
		t.Fatal("unexpected OAuth session before MFA")
	}
	result := call("/auth/v1/mfa/verify", "POST", "", map[string]any{"challenge": pending["challenge"], "code": recovery["recovery_codes"].([]any)[0]}, 200)
	if result["access_token"] == nil {
		t.Fatal("missing MFA session")
	}
}
