package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"runtime"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"
	"superlightbase/internal/api"
	"superlightbase/internal/auth"
	"superlightbase/internal/config"
	"superlightbase/internal/storage"
	"superlightbase/migrations"
)

const Version = "1.1.0"

func Run(ctx context.Context, cfg config.Config) error {
	listener, err := net.Listen("tcp4", fmt.Sprintf("127.0.0.1:%d", cfg.Port))
	if err != nil {
		return err
	}
	defer listener.Close()
	return runCore(ctx, cfg, listener)
}
func runCore(ctx context.Context, cfg config.Config, listener net.Listener) error {
	pg, err := pgx.ParseConfig(cfg.DatabaseURL)
	if err != nil || pg.Database == "" {
		return errors.New("periksa SLB_DATABASE_URL dan nama database PostgreSQL")
	}
	pg.RuntimeParams["application_name"] = "superlightbase-core"
	pg.RuntimeParams["search_path"] = "pg_catalog,public"
	db := stdlib.OpenDB(*pg)
	db.SetMaxOpenConns(cfg.MaxConnections)
	db.SetMaxIdleConns(cfg.MaxConnections)
	db.SetConnMaxIdleTime(time.Minute)
	defer db.Close()
	startup, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	if err = db.PingContext(startup); err != nil {
		return errors.New("koneksi PostgreSQL gagal, periksa server, database dan kredensial")
	}
	store, err := storage.Open(db, cfg.StorageDir)
	if err != nil {
		return fmt.Errorf("storage: %w", err)
	}
	defer store.Close()
	applied, err := migrations.Apply(startup, db)
	if err != nil {
		return err
	}
	sessions, err := auth.New(startup, db, cfg.APIKey)
	if err != nil {
		return err
	}
	cancel()
	store.StartBackups(ctx, pg, cfg.Port)
	sessions.Hooks.Start(ctx)
	srv := &http.Server{Handler: routes(ctx, db, sessions, store, pg, cfg.Project), ReadHeaderTimeout: 3 * time.Second, ReadTimeout: 5 * time.Second, WriteTimeout: 10 * time.Second, IdleTimeout: 30 * time.Second}
	slog.Info("Core siap", "version", Version, "address", listener.Addr().String(), "migrations_applied", applied)
	done := make(chan error, 1)
	go func() { done <- srv.Serve(listener) }()
	select {
	case err := <-done:
		return err
	case <-ctx.Done():
		shutdown, stop := context.WithTimeout(context.Background(), 8*time.Second)
		defer stop()
		if err := srv.Shutdown(shutdown); err != nil {
			srv.Close()
			return err
		}
		if err := <-done; !errors.Is(err, http.ErrServerClosed) {
			return err
		}
		slog.Info("Core berhenti")
		return nil
	}
}

func routes(ctx context.Context, db *sql.DB, sessions *auth.Service, store *storage.Store, pg *pgx.ConnConfig, project string) http.Handler {
	router := chi.NewRouter()
	logs := new(requestLog)
	router.Use(logs.observe)
	monitor := &monitor{start: time.Now(), api: &logs.api}
	monitor.record()
	go monitor.run(ctx)
	go monitor.checks.run(ctx, db, store)
	go sessions.PruneAgentEvents(ctx)
	mountStudio(router, db, monitor, sessions, logs, store, project)
	store.MountApp(router, sessions.AppAccess)
	sessions.Mount(router)
	queue := api.Mount(router, db, sessions)
	realtime := api.MountRealtime(ctx, router, db, sessions, pg)
	router.Get("/health", func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		if db.PingContext(ctx) != nil {
			slog.Warn("PostgreSQL tidak tersedia")
			respond(w, 503, map[string]string{"status": "unavailable", "version": Version})
			return
		}
		respond(w, 200, map[string]string{"status": "ok", "database": "PostgreSQL", "version": Version})
	})
	router.Get("/metrics", func(w http.ResponseWriter, r *http.Request) {

		pool := db.Stats()
		metrics := map[string]any{"heap_bytes": heapBytes(), "goroutines": runtime.NumGoroutine(), "db_open": pool.OpenConnections, "db_in_use": pool.InUse, "db_max": pool.MaxOpenConnections, "realtime": realtime.Stats()}
		metrics["cpu_seconds_total"] = cpuSeconds()
		metrics["db_idle"] = pool.Idle
		metrics["db_wait_count"] = pool.WaitCount
		metrics["db_wait_ms"] = pool.WaitDuration.Milliseconds()
		metrics["transaction_queue"] = queue.Stats()
		metrics["api"] = logs.api.snapshot()
		respond(w, 200, metrics)
	})
	return router
}

func respond(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(body)
}
