package config

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

type Config struct {
	Project        string `json:"project,omitempty"`
	StorageDir     string `json:"storage_dir,omitempty"`
	Port           int    `json:"port"`
	MaxConnections int    `json:"max_connections"`
	DatabaseURL    string `json:"database_url"`
	APIKey         string `json:"api_key,omitempty"`
}

func Init(path string) error {
	cfg := Config{Port: 8090, MaxConnections: 10, DatabaseURL: "postgresql://127.0.0.1:5432/superlightbase_core"}
	return InitProject(path, cfg)
}

// InitProject writes a new private configuration without replacing an existing one.
func InitProject(path string, cfg Config) error {
	cfg.APIKey = rand.Text()
	// Publish a complete file atomically. A competing init cannot replace it.
	f, err := os.CreateTemp(filepath.Dir(path), ".slb-init-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	encoder := json.NewEncoder(f)
	encoder.SetIndent("", "  ")
	err = encoder.Encode(cfg)
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if err = os.Link(f.Name(), path); errors.Is(err, os.ErrExist) {
		return fmt.Errorf("%s sudah ada", path)
	}
	return err
}

func Load(path string) (Config, error) {
	var cfg Config
	f, err := os.Open(path)
	if err != nil {
		return cfg, fmt.Errorf("baca konfigurasi %s (jalankan slb init): %w", path, err)
	}
	defer f.Close()
	decoder := json.NewDecoder(f)
	decoder.DisallowUnknownFields()
	if decoder.Decode(&cfg) != nil || decoder.Decode(new(any)) != io.EOF {
		return cfg, errors.New("format JSON atau nama opsi konfigurasi tidak valid")
	}
	if url, ok := os.LookupEnv("SLB_DATABASE_URL"); ok {
		cfg.DatabaseURL = url
	}
	if _, ok := os.LookupEnv("SLB_DATABASE_PASSWORD_FILE"); ok {
		password, err := secretFile("SLB_DATABASE_PASSWORD_FILE")
		if err != nil {
			return cfg, err
		}
		u, err := url.Parse(cfg.DatabaseURL)
		if err != nil || (u.Scheme != "postgres" && u.Scheme != "postgresql") || u.User.Username() == "" || u.Query().Has("password") {
			return cfg, errors.New("SLB_DATABASE_PASSWORD_FILE memerlukan URL PostgreSQL dengan nama pengguna tanpa kata sandi")
		}
		if _, present := u.User.Password(); present {
			return cfg, errors.New("kata sandi database ganda")
		}
		u.User = url.UserPassword(u.User.Username(), password)
		cfg.DatabaseURL = u.String()
	}
	if port, ok := os.LookupEnv("SLB_PORT"); ok {
		cfg.Port, _ = strconv.Atoi(port)
	}
	if cfg.Port < 1 || cfg.Port > 65535 {
		return cfg, errors.New("port harus 1–65535")
	}
	if raw := os.Getenv("SLB_MAX_CONNECTIONS"); raw != "" {
		cfg.MaxConnections, _ = strconv.Atoi(raw)
	}
	if cfg.MaxConnections < 1 || cfg.MaxConnections > 100 {
		return cfg, errors.New("max_connections harus 1–100")
	}
	if cfg.DatabaseURL == "" {
		return cfg, errors.New("database_url wajib diisi")
	}
	if key, ok := os.LookupEnv("SLB_API_KEY"); ok {
		cfg.APIKey = key
	}
	if _, ok := os.LookupEnv("SLB_API_KEY_FILE"); ok {
		if _, dup := os.LookupEnv("SLB_API_KEY"); dup || cfg.APIKey != "" {
			return cfg, errors.New("gunakan satu sumber kunci API")
		}
		cfg.APIKey, err = secretFile("SLB_API_KEY_FILE")
		if err != nil {
			return cfg, err
		}
	}
	if cfg.APIKey != "" && len(cfg.APIKey) < 24 {
		return cfg, errors.New("api_key minimal 24 karakter")
	}
	if dir := os.Getenv("SLB_STORAGE_DIR"); dir != "" {
		cfg.StorageDir = dir
	}
	if cfg.StorageDir == "" {
		cfg.StorageDir = "data/core-storage"
	}
	if !filepath.IsAbs(cfg.StorageDir) {
		cfg.StorageDir = filepath.Join(filepath.Dir(path), cfg.StorageDir)
	}
	return cfg, nil
}

// Accept a single non-empty line. Never put the path or secret in logs.
func secretFile(name string) (string, error) {
	bad := fmt.Errorf("periksa berkas rahasia %s", name)
	f, err := os.Open(os.Getenv(name))
	if err != nil {
		return "", bad
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil || !st.Mode().IsRegular() {
		return "", bad
	}
	raw, err := io.ReadAll(io.LimitReader(f, 4097))
	value := strings.TrimSuffix(strings.TrimSuffix(string(raw), "\n"), "\r")
	if err != nil || len(raw) > 4096 || value == "" || strings.ContainsAny(value, "\r\n\x00") {
		return "", bad
	}
	return value, nil
}
