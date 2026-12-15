package server

import (
	"context"
	"database/sql"
	"log/slog"
	"sync/atomic"
	"time"

	"superlightbase/internal/storage"
)

type readiness struct {
	Status    string     `json:"status"`
	Database  string     `json:"database"`
	Local     string     `json:"local"`
	S3        string     `json:"s3"`
	Checked   time.Time  `json:"checked_at"`
	S3Checked *time.Time `json:"s3_checked_at,omitempty"`
}
type checks struct{ last atomic.Pointer[readiness] }

func (c *checks) snapshot() readiness {
	state := c.last.Load()
	if state == nil {
		return readiness{Status: "starting"}
	}
	result := *state
	if time.Since(state.Checked) > 25*time.Second {
		result.Status = "stale"
	}
	return result
}
func (c *checks) publish(next readiness) {
	next.Status = "ok"
	if next.Database != "ok" || next.Local != "ok" || next.S3 == "unavailable" {
		next.Status = "degraded"
	}
	prev := c.last.Swap(&next)
	if prev == nil && next.Status == "ok" {
		return
	}
	if prev != nil && prev.Database == next.Database && prev.Local == next.Local && prev.S3 == next.S3 {
		return
	}
	log := slog.Warn
	if next.Status == "ok" {
		log = slog.Info
	}
	log("Kesiapan layanan berubah", "status", next.Status, "database", next.Database, "local", next.Local, "s3", next.S3)
}

// Run one bounded probe at a time. Studio polling never initiates S3 calls.
func (c *checks) run(ctx context.Context, db *sql.DB, store *storage.Store) {
	tick := time.NewTicker(10 * time.Second)
	defer tick.Stop()
	state := readiness{S3: "disabled"}
	for {
		state.Checked = time.Now()
		state.Database = "ok"
		probe, cancel := context.WithTimeout(ctx, 2*time.Second)
		if db.PingContext(probe) != nil {
			state.Database = "unavailable"
		}
		cancel()
		state.Local = "ok"
		if !store.LocalReady() {
			state.Local = "unavailable"
		}
		if store.RemoteEnabled() && (state.S3Checked == nil || time.Since(*state.S3Checked) >= time.Minute) {
			now := time.Now()
			state.S3Checked = &now
			state.S3 = "ok"
			probe, cancel = context.WithTimeout(ctx, 3*time.Second)
			if store.HeadBucket(probe) != nil {
				state.S3 = "unavailable"
			}
			cancel()
		}
		if ctx.Err() != nil {
			return
		}
		c.publish(state)
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}
