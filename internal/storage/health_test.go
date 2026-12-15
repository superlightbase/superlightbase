package storage

import (
	"encoding/pem"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
)

func TestDetachedStorage(t *testing.T) {
	t.Setenv("SLB_STORAGE_BACKEND", "local")
	path := filepath.Join(t.TempDir(), "objects")
	store, err := Open(nil, path)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	if !store.LocalReady() {
		t.Fatal("new directory unavailable")
	}
	if err = os.Rename(path, path+"-old"); err != nil {
		t.Fatal(err)
	}
	if err = os.Mkdir(path, 0700); err != nil {
		t.Fatal(err)
	}
	if store.LocalReady() || store.sameDirectory() {
		t.Fatal("accepted replacement directory")
	}
}

func TestBucketProbeRecovery(t *testing.T) {
	var offline atomic.Bool
	offline.Store(true)
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "HEAD" || (r.URL.Path != "/probe-bucket" && r.URL.Path != "/probe-bucket/") {
			t.Errorf("unexpected request %s %s", r.Method, r.URL.Path)
		}
		if offline.Load() {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer server.Close()
	cert := filepath.Join(t.TempDir(), "test.pem")
	if err := os.WriteFile(cert, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: server.Certificate().Raw}), 0600); err != nil {
		t.Fatal(err)
	}
	for k, v := range map[string]string{"STORAGE_BACKEND": "s3", "S3_ENDPOINT": server.URL, "S3_REGION": "us-east-1", "S3_BUCKET": "probe-bucket", "S3_PROVIDER": "emulator", "S3_CA_FILE": cert, "S3_ACCESS_KEY_ID": "test", "S3_SECRET_ACCESS_KEY": "test", "S3_SESSION_TOKEN": ""} {
		t.Setenv("SLB_"+k, v)
	}
	store, err := Open(nil, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	if !store.RemoteEnabled() || store.HeadBucket(t.Context()) == nil {
		t.Fatal("missed bucket outage")
	}
	offline.Store(false)
	if err = store.HeadBucket(t.Context()); err != nil {
		t.Fatal(err)
	}
}
