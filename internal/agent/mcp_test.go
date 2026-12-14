package agent

import (
	"context"
	"encoding/json"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestInvalidSettings(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "audit")
	link := filepath.Join(dir, "link")
	if err := os.WriteFile(file, []byte("unchanged"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(file, link); err != nil {
		t.Fatal(err)
	}
	for _, args := range [][]string{{"--audit-file", link}, {"--port", "0"}, {"--allow", "notes:*"}, {"--allow", "../notes:id"}, {"--allow", "notes:id", "--allow", "notes:body"}} {
		cmd := Command("test")
		cmd.SilenceUsage = true
		cmd.SilenceErrors = true
		cmd.SetArgs(args)
		if err := cmd.Execute(); err == nil {
			t.Fatalf("accepted %v", args)
		}
	}
}

func TestMetadataProjection(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || r.Header.Get("Authorization") != "Bearer test" {
			t.Error("unexpected request")
		}
		switch r.URL.Path {
		case "/studio/admin/webhooks":
			w.Write([]byte(`{"hooks":[{"source":"notes","target":"receiver","enabled":true,"fields":["private"]}],"history":["private"]}`))
		case "/studio/admin/storage":
			w.Write([]byte(`{"buckets":[{"name":"files","access":"public","owner":"private"}],"providers":["private"]}`))
		default:
			t.Error("unexpected path")
		}
	}))
	defer srv.Close()
	b := bridge{base: srv.URL, client: srv.Client(), admin: "test"}
	for name, want := range map[string]string{"list_buckets": "files", "list_webhooks": "receiver"} {
		_, v, err := b.metadata(context.Background(), &mcp.CallToolRequest{Params: &mcp.CallToolParamsRaw{Name: name}}, struct{}{})
		data, _ := json.Marshal(v)
		if err != nil || strings.Contains(string(data), "private") || !strings.Contains(string(data), want) {
			t.Errorf("%s projection failed", name)
		}
	}
}
