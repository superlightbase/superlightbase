package config

import (
	"os"
	"path/filepath"
	"testing"
)

func TestInitAndOverrides(t *testing.T) {
	t.Setenv("SLB_MAX_CONNECTIONS", "")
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
	for _, v := range []string{"0", "101", "abc"} {
		t.Setenv("SLB_MAX_CONNECTIONS", v)
		if _, err := Load(path); err == nil {
			t.Fatal("accepted", v)
		}
	}
	t.Setenv("SLB_MAX_CONNECTIONS", "6")
	if cfg, err := Load(path); err != nil || cfg.MaxConnections != 6 {
		t.Fatal("pool override", err)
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

func TestSecretFiles(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "slb.json")
	write := func(path, content string) {
		t.Helper()
		if err := os.WriteFile(path, []byte(content), 0600); err != nil {
			t.Fatal(err)
		}
	}
	write(path, `{"max_connections":5,"port":8090}`)
	t.Setenv("SLB_DATABASE_URL", "postgresql://slb_core@localhost/app?host=/var/run/postgresql")
	t.Setenv("SLB_API_KEY", "")
	os.Unsetenv("SLB_API_KEY")
	t.Setenv("SLB_API_KEY_FILE", filepath.Join(dir, "key"))
	t.Setenv("SLB_DATABASE_PASSWORD_FILE", filepath.Join(dir, "password"))
	write(os.Getenv("SLB_API_KEY_FILE"), "abcdefghijklmnopqrstuvwxyz\n")
	write(os.Getenv("SLB_DATABASE_PASSWORD_FILE"), "a@b/c:d\r\n")
	cfg, err := Load(path)
	if err != nil || cfg.APIKey != "abcdefghijklmnopqrstuvwxyz" || cfg.DatabaseURL != "postgresql://slb_core:a%40b%2Fc%3Ad@localhost/app?host=/var/run/postgresql" {
		t.Fatal("file credentials failed", err)
	}
	for _, value := range []string{"", "a\nb", "\x00", "\n"} {
		write(os.Getenv("SLB_DATABASE_PASSWORD_FILE"), value)
		if _, err := Load(path); err == nil {
			t.Fatal("accepted invalid secret")
		}
	}
	write(os.Getenv("SLB_DATABASE_PASSWORD_FILE"), "db")
	t.Setenv("SLB_API_KEY", "duplicate")
	if _, err := Load(path); err == nil {
		t.Fatal("accepted two keys")
	}
}
