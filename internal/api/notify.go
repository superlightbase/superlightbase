package api

import (
	"context"
	"log/slog"
	"sync"
	"sync/atomic"
	"time"

	"github.com/jackc/pgx/v5"
)

// One LISTEN connection per Core, independent of the REST connection pool.
// Notifications are untrusted hints only: subscribers always rerun their own
// permission-checked SELECT. A slow reader needs at most one pending refresh.
type notifier struct {
	mu         sync.Mutex
	watchers   map[chan struct{}]string
	online     atomic.Bool
	received   atomic.Uint64
	reconnects atomic.Uint64
	snapshots  atomic.Uint64
}

func (n *notifier) watch(table string) (<-chan struct{}, func()) {
	ch := make(chan struct{}, 1)
	n.mu.Lock()
	if n.watchers == nil {
		n.watchers = make(map[chan struct{}]string)
	}
	n.watchers[ch] = table
	n.mu.Unlock()
	return ch, func() { n.mu.Lock(); delete(n.watchers, ch); n.mu.Unlock() }
}

func (n *notifier) wake(table string) {
	n.mu.Lock()
	defer n.mu.Unlock()
	for ch, name := range n.watchers {
		if table == "" || name == table {
			select {
			case ch <- struct{}{}:
			default:
			}
		}
	}
}

func (n *notifier) listen(ctx context.Context, config *pgx.ConnConfig) {
	cfg := config.Copy()
	cfg.RuntimeParams["application_name"] = "superlightbase-realtime"
	delay := time.Second
	for ctx.Err() == nil {
		start, cancel := context.WithTimeout(ctx, 5*time.Second)
		conn, err := pgx.ConnectConfig(start, cfg.Copy())
		if err == nil {
			_, err = conn.Exec(start, "LISTEN slb_realtime_v1")
		}
		cancel()
		if err == nil {
			delay = time.Second
			n.online.Store(true)
			n.wake("") // Close any gap between disconnect, LISTEN and the next snapshot.
			for ctx.Err() == nil {
				notice, err := conn.WaitForNotification(ctx)
				if err != nil {
					break
				}
				if notice.Channel == "slb_realtime_v1" && identifier.MatchString(notice.Payload) {
					n.received.Add(1)
					n.wake(notice.Payload)
				}
			}
			n.online.Store(false)
			n.wake("")
		}
		if conn != nil {
			closeCtx, stop := context.WithTimeout(context.Background(), time.Second)
			conn.Close(closeCtx)
			stop()
		}
		if ctx.Err() != nil {
			return
		}
		slog.Warn("Listener Realtime terputus, memakai polling", "retry", delay)
		select {
		case <-ctx.Done():
			return
		case <-time.After(delay):
			n.reconnects.Add(1)
			delay = min(30*time.Second, 2*delay)
		}
	}
}
