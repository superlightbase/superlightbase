package config

import (
	"os"
	"path/filepath"
	"testing"
)

func TestInitAndOverrides(t *testing.T) {
	t.Setenv("SLB_API_KEY", "")
	path := filepath.Join(t.TempDir(), "slb.json")
	t.Setenv("SLB_DATABASE_URL", "postgresql://localhost/example")
	t.Setenv("SLB_PORT", "8101")
	if err := Init(path); err != nil {
		t.Fatal(err)
	}
	if err := Init(path); err == nil {
		t.Fatal("init overwrote existing config")
	}
	cfg, err := Load(path)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.DatabaseURL != os.Getenv("SLB_DATABASE_URL") || cfg.Port != 8101 || cfg.MaxConnections != 10 {
		t.Fatal("invalid overrides")
	}
	t.Setenv("SLB_PORT", "0")
	if _, err := Load(path); err == nil {
		t.Fatal("accepted invalid port")
	}
	t.Setenv("SLB_PORT", "8101")
	if err := os.WriteFile(path, []byte(`{"max_connections":10,"unknown":1}`), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := Load(path); err == nil {
		t.Fatal("accepted unknown option")
	}
}
