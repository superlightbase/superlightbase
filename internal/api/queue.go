package api

import (
	"context"
	"sync/atomic"
	"time"
)

// Queue limits simultaneous transaction contenders after authentication and
// body parsing. No connection is held while waiting here.
type Queue struct {
	slots   chan struct{}
	waits   atomic.Int64
	nanos   atomic.Int64
	waiting atomic.Int64
}

func newQueue(n int) *Queue { return &Queue{slots: make(chan struct{}, max(1, n))} }
func (q *Queue) acquire(ctx context.Context) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	select {
	case q.slots <- struct{}{}:
		return nil
	default:
	}
	start := time.Now()
	q.waits.Add(1)
	q.waiting.Add(1)
	defer func() { q.nanos.Add(time.Since(start).Nanoseconds()); q.waiting.Add(-1) }()
	select {
	case q.slots <- struct{}{}:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}
func (q *Queue) release() { <-q.slots }
func (q *Queue) Stats() map[string]int64 {
	return map[string]int64{"waiting": q.waiting.Load(), "wait_count": q.waits.Load(), "wait_ms": q.nanos.Load() / 1e6}
}
