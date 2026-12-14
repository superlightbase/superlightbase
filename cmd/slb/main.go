package main

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"syscall"

	"github.com/spf13/cobra"
	"superlightbase/internal/agent"
	"superlightbase/internal/auth"
	"superlightbase/internal/config"
	"superlightbase/internal/server"
)

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stderr, nil)))
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	root := &cobra.Command{Use: "slb", Short: "Superlightbase Core", Version: server.Version, SilenceUsage: true, SilenceErrors: true}
	root.CompletionOptions.DisableDefaultCmd = true
	var path string
	root.PersistentFlags().StringVar(&path, "config", "slb.json", "Berkas konfigurasi Core")
	root.AddCommand(&cobra.Command{Use: "init", Short: "Buat konfigurasi lokal", Args: cobra.NoArgs, RunE: func(cmd *cobra.Command, args []string) error {
		if err := config.Init(path); err != nil {
			return err
		}
		fmt.Println("Konfigurasi dibuat di", path)
		return nil
	}}, &cobra.Command{Use: "start", Short: "Terapkan migrasi dan jalankan server lokal", Args: cobra.NoArgs, RunE: func(cmd *cobra.Command, args []string) error {
		cfg, err := config.Load(path)
		if err != nil {
			return err
		}
		return server.Run(cmd.Context(), cfg)
	}})
	root.AddCommand(&cobra.Command{Use: "admin-token", Short: "Terbitkan token admin Studio untuk 15 menit", Args: cobra.NoArgs, RunE: func(cmd *cobra.Command, args []string) error {
		cfg, err := config.Load(path)
		if err != nil {
			return err
		}
		token, err := auth.IssueAdminToken(cmd.Context(), cfg.DatabaseURL)
		if err != nil {
			return err
		}
		fmt.Println(token)
		return nil
	}})
	root.AddCommand(agent.Command(server.Version))
	if err := root.ExecuteContext(ctx); err != nil {
		slog.Error("Perintah gagal", "error", err)
		os.Exit(1)
	}
}
