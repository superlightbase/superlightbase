package api

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"superlightbase/internal/auth"
)

const (
	maxSubscriptions = 32
	maxVisibleRows   = 500
	maxSnapshotBytes = 2 << 20
	maxRowBytes      = 128 << 10
)

var tooLarge = errors.New("subscription too large")

type Realtime struct {
	notify   notifier
	ctx      context.Context
	db       *sql.DB
	sessions *auth.Service
	slots    chan struct{}
	active   atomic.Int64
	sent     atomic.Uint64
}

func MountRealtime(ctx context.Context, router chi.Router, db *sql.DB, sessions *auth.Service, pg *pgx.ConnConfig) *Realtime {
	rt := &Realtime{ctx: ctx, db: db, sessions: sessions, slots: make(chan struct{}, maxSubscriptions)}
	go rt.notify.listen(ctx, pg)
	router.Get("/realtime/v1", rt.subscribe)
	return rt
}

func (rt *Realtime) Stats() map[string]any {
	return map[string]any{"subscriptions": rt.active.Load(), "events": rt.sent.Load(), "limit": maxSubscriptions,
		"listening": rt.notify.online.Load(), "notifications": rt.notify.received.Load(),
		"reconnects": rt.notify.reconnects.Load(), "snapshots": rt.notify.snapshots.Load()}
}

type subscription struct {
	Status   bool   `json:"status"`
	Snapshot bool   `json:"snapshot"`
	Table    string `json:"table"`
	Token    string `json:"token"`
}
type snapshot map[string][32]byte
type change struct {
	Type   string          `json:"type"`
	Key    json.RawMessage `json:"key"`
	Record json.RawMessage `json:"record,omitempty"`
}

// Compare only what this identity can SELECT. Keep keys and hashes, never a
// backlog of private row bodies. A row leaving a policy produces a key only.
func visibleChanges(ctx context.Context, db *sql.DB, userID, table string, prev snapshot) (snapshot, []change, bool, error) {
	tx, err := db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true, Isolation: sql.LevelRepeatableRead})
	if err != nil {
		return nil, nil, false, err
	}
	defer tx.Rollback()
	if err = applyIdentity(ctx, tx, userID); err != nil {
		return nil, nil, false, err
	}
	desc, err := describe(ctx, tx, table)
	if err != nil {
		return nil, nil, false, err
	}
	var enabled bool
	err = tx.QueryRowContext(ctx, `SELECT EXISTS (
 SELECT FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
 JOIN pg_namespace ns ON ns.oid=c.relnamespace
 JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace f ON f.oid=p.pronamespace
 WHERE ns.nspname='slb_api' AND c.relname=$1 AND t.tgname='slb_realtime_v1'
 AND t.tgenabled IN ('O','A') AND t.tgtype=60
 AND f.nspname='slb' AND p.proname='realtime_changed')`, table).Scan(&enabled)
	if err != nil {
		return nil, nil, false, err
	}
	cols := make([]string, len(desc.keys))
	for i, col := range desc.keys {
		cols[i] = "item." + quote(col)
	}
	query := `SELECT CASE WHEN octet_length(payload)<=$1 THEN payload END FROM (
 SELECT row_to_json(item.*)::text AS payload FROM slb_api.` + quote(table) + ` AS item
 ORDER BY ` + strings.Join(cols, ",") + ` LIMIT $2) AS visible`
	rows, err := tx.QueryContext(ctx, query, maxRowBytes, maxVisibleRows+1)
	if err != nil {
		return nil, nil, false, err
	}
	defer rows.Close()
	next := snapshot{}
	var changes []change
	size := 0
	for rows.Next() {
		var raw []byte
		if err = rows.Scan(&raw); err != nil {
			return nil, nil, false, err
		}
		size += len(raw)
		if len(raw) == 0 || size > maxSnapshotBytes || len(next) >= maxVisibleRows {
			return nil, nil, false, tooLarge
		}
		var fields map[string]json.RawMessage
		if err = json.Unmarshal(raw, &fields); err != nil {
			return nil, nil, false, err
		}
		pk := make(map[string]json.RawMessage, len(desc.keys))
		for _, col := range desc.keys {
			pk[col] = fields[col]
		}
		encoded, err := json.Marshal(pk)
		if err != nil {
			return nil, nil, false, err
		}
		key := string(encoded)
		hash := sha256.Sum256(raw)
		if _, exists := next[key]; exists {
			return nil, nil, false, invalid
		}
		next[key] = hash
		if prev == nil {
			continue
		}
		if old, ok := prev[key]; !ok {
			changes = append(changes, change{"INSERT", encoded, raw})
		} else if old != hash {
			changes = append(changes, change{"UPDATE", encoded, raw})
		}
	}
	if err = rows.Err(); err != nil {
		return nil, nil, false, err
	}
	if err = tx.Commit(); err != nil {
		return nil, nil, false, err
	}
	for key := range prev {
		if _, ok := next[key]; !ok {
			changes = append(changes, change{"DELETE", json.RawMessage(key), nil})
		}
	}
	return next, changes, enabled, nil
}

func (rt *Realtime) subscribe(w http.ResponseWriter, r *http.Request) {
	if r.URL.RawQuery != "" {
		http.Error(w, "Use the first WebSocket message", 400)
		return
	}
	select {
	case rt.slots <- struct{}{}:
		defer func() { <-rt.slots }()
	default:
		http.Error(w, "Connection limit", 503)
		return
	}
	// Default Accept enforces same-origin for browser clients.
	c, err := websocket.Accept(w, r, nil)
	if err != nil {
		return
	}
	defer c.CloseNow()
	c.SetReadLimit(4096)
	ctx, cancel := context.WithTimeout(rt.ctx, 5*time.Second)
	var sub subscription
	err = wsjson.Read(ctx, c, &sub)
	cancel()
	if err != nil || !identifier.MatchString(sub.Table) || sub.Token == "" {
		c.Close(websocket.StatusPolicyViolation, "invalid subscription")
		return
	}
	live := c.CloseRead(rt.ctx)
	header := "Bearer " + sub.Token
	wake, unwatch := rt.notify.watch(sub.Table)
	defer unwatch()
	var lastMode string
	var prev snapshot
	lastBeat := time.Now()
	for {
		check, stop := context.WithTimeout(live, 4*time.Second)
		app, retry, err := rt.sessions.CheckApp(check, header, prev == nil)
		if retry > 0 {
			stop()
			c.Close(4429, "rate limited")
			return
		}
		var user auth.Identity
		if err == nil && !app {
			user, err = rt.sessions.Verify(check, header)
		}
		if err != nil {
			stop()
			if auth.InvalidSession(err) {
				c.Close(4401, "invalid or expired credential")
			} else {
				c.Close(1011, "authentication unavailable")
			}
			return
		}
		rt.notify.snapshots.Add(1)
		// An empty baseline includes every visible row from the same RLS
		// transaction as READY. Keep only hashes after sending it.
		baseline := prev
		if prev == nil && sub.Snapshot {
			baseline = snapshot{}
		}
		next, changes, enabled, err := visibleChanges(check, rt.db, user.ID, sub.Table, baseline)
		stop()
		if err != nil {
			switch {
			case errors.Is(err, missing):
				c.Close(4403, "table unavailable")
			case errors.Is(err, tooLarge):
				c.Close(4409, "snapshot too large")
			default:
				c.Close(1011, "subscription unavailable")
			}
			return
		}
		mode := "poll"
		interval := time.Second
		if enabled && rt.notify.online.Load() {
			mode = "notify"
			interval = 3 * time.Second
		}
		write, finish := context.WithTimeout(live, 3*time.Second)
		if prev == nil {
			ready := map[string]any{"type": "READY", "table": sub.Table, "visible": len(next), "mode": mode}
			if sub.Snapshot {
				records := make([]json.RawMessage, len(changes))
				for i, row := range changes {
					records[i] = row.Record
				}
				ready["records"] = records
			}
			err = wsjson.Write(write, c, ready)
			if err == nil {
				rt.active.Add(1)
				defer rt.active.Add(-1)
			}
		} else {
			if sub.Status && mode != lastMode {
				err = wsjson.Write(write, c, map[string]string{"type": "MODE", "mode": mode})
			}
			for _, event := range changes {
				if err != nil {
					break
				}
				if err = wsjson.Write(write, c, event); err != nil {
					break
				}
				rt.sent.Add(1)
			}
		}
		if err == nil && time.Since(lastBeat) >= 15*time.Second {
			err = c.Ping(write)
			lastBeat = time.Now()
		}
		finish()
		if err != nil {
			return
		}
		lastMode = mode
		prev = next
		select {
		case <-live.Done():
			return
		case <-time.After(interval):
		case <-wake:
			// Bound fan-out during write bursts, without delaying the safety scan.
			select {
			case <-live.Done():
				return
			case <-time.After(20 * time.Millisecond):
			}
			select {
			case <-wake:
			default:
			}
		}
	}
}
