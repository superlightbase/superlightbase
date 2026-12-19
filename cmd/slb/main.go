package main

import (
	"context"
	"errors"
	"fmt"
	"golang.org/x/term"
	"io"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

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
	var setupPort uint16
	setup := &cobra.Command{Use: "setup", Short: "Siapkan proyek baru melalui Studio lokal", Args: cobra.NoArgs, RunE: func(cmd *cobra.Command, args []string) error {
		return server.Setup(cmd.Context(), path, setupPort, cmd.OutOrStdout())
	}}
	setup.Flags().Uint16Var(&setupPort, "port", 8090, "Port lokal Studio dan Core")
	root.AddCommand(setup)
	var reset bool
	owner := &cobra.Command{Use: "studio-admin EMAIL", Short: "Buat akun administrator Studio", Args: cobra.ExactArgs(1), RunE: func(cmd *cobra.Command, args []string) error {
		cfg, err := config.Load(path)
		if err != nil {
			return err
		}
		fd := int(os.Stdin.Fd())
		var password []byte
		if term.IsTerminal(fd) {
			fmt.Fprint(os.Stderr, "Kata sandi baru (minimal 12 karakter): ")
			password, err = term.ReadPassword(fd)
			fmt.Fprintln(os.Stderr)
			if err != nil {
				return err
			}
			fmt.Fprint(os.Stderr, "Ulangi kata sandi: ")
			again, e := term.ReadPassword(fd)
			fmt.Fprintln(os.Stderr)
			if e != nil || string(again) != string(password) {
				return errors.New("kata sandi tidak cocok")
			}
		} else {
			password, err = io.ReadAll(io.LimitReader(os.Stdin, 1027))
			if err != nil {
				return err
			}
			password = []byte(strings.TrimSuffix(strings.TrimSuffix(string(password), "\n"), "\r"))
		}
		if err = auth.SetStudioOwner(cmd.Context(), cfg.DatabaseURL, args[0], string(password), reset); err != nil {
			return err
		}
		fmt.Println("Akun admin siap. Silakan masuk di Studio.")
		return nil
	}}
	owner.Flags().BoolVar(&reset, "reset", false, "Ganti kredensial Owner, nonaktifkan 2FA Owner dan cabut semua sesi Studio")
	root.AddCommand(owner)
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
	var port uint16
	var deep bool
	check := &cobra.Command{Use: "healthcheck", Short: "Periksa kesiapan Core lokal dan PostgreSQL", Args: cobra.NoArgs, RunE: func(cmd *cobra.Command, args []string) error {
		client := http.Client{Timeout: 3 * time.Second, Transport: &http.Transport{}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
		path := "/health"
		if deep {
			path = "/studio/readiness"
		}
		res, err := client.Get(fmt.Sprintf("http://127.0.0.1:%d%s", port, path))
		if err != nil {
			return errors.New("Core tidak dapat dihubungi")
		}
		defer res.Body.Close()
		if res.StatusCode != http.StatusOK {
			return errors.New("Core belum siap")
		}
		return nil
	}}
	check.Flags().BoolVar(&deep, "deep", false, "Periksa juga status Storage lokal dan S3")
	check.Flags().Uint16Var(&port, "port", 8090, "Port Core lokal")
	root.AddCommand(check, agent.Command(server.Version))
	if err := root.ExecuteContext(ctx); err != nil {
		slog.Error("Perintah gagal", "error", err)
		os.Exit(1)
	}
}
