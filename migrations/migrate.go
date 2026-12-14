package migrations

import (
	"context"
	"database/sql"
	"embed"
	"fmt"
	"github.com/pressly/goose/v3"
	"github.com/pressly/goose/v3/lock"
	"strconv"
	"strings"
)

//go:embed *.sql
var files embed.FS

func Apply(ctx context.Context, db *sql.DB) (int, error) {
	locker, err := lock.NewPostgresSessionLocker(lock.WithLockID(0x534c42))
	if err != nil {
		return 0, err
	}
	provider, err := goose.NewProvider(goose.DialectPostgres, db, files, goose.WithTableName("public.slb_migrations"), goose.WithSessionLocker(locker))
	if err != nil {
		return 0, err
	}
	results, err := provider.Up(ctx)
	if err != nil {
		return 0, fmt.Errorf("migrasi Core: %w", err)
	}
	return len(results), nil
}

// Names identifies the embedded Core migrations without exposing script bodies.
func Names() map[int64]string {
	names := map[int64]string{}
	entries, _ := files.ReadDir(".")
	for _, e := range entries {
		prefix, part, ok := strings.Cut(e.Name(), "_")
		if v, err := strconv.ParseInt(prefix, 10, 64); ok && err == nil {
			names[v] = strings.TrimSuffix(part, ".sql")
		}
	}
	return names
}
