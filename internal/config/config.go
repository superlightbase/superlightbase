package config

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
)

type Config struct {
	StorageDir     string `json:"storage_dir,omitempty"`
	Port           int    `json:"port"`
	MaxConnections int    `json:"max_connections"`
	DatabaseURL    string `json:"database_url"`
	APIKey         string `json:"api_key,omitempty"`
}

func Init(path string) error {
	cfg := Config{Port: 8090, MaxConnections: 10, DatabaseURL: "postgresql://127.0.0.1:5432/superlightbase_core"}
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
	if port, ok := os.LookupEnv("SLB_PORT"); ok {
		cfg.Port, _ = strconv.Atoi(port)
	}
	if cfg.Port < 1 || cfg.Port > 65535 {
		return cfg, errors.New("port harus 1–65535")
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
