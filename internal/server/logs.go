package server

import (
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
)

const logCapacity = 500

type requestEntry struct {
	ID       int64     `json:"id"`
	Time     time.Time `json:"time"`
	Method   string    `json:"method"`
	Route    string    `json:"route"`
	Status   int       `json:"status"`
	Duration int64     `json:"duration_us"`
}

// The ring is local to a single Core process. Never retain requests, raw URLs,
// headers, bodies, path parameters, or database error messages.
type requestLog struct {
	api        performance
	mu         sync.Mutex
	entries    [logCapacity]requestEntry
	next, size int
	latest     int64
}

func (l *requestLog) append(entry requestEntry) {
	l.mu.Lock()
	defer l.mu.Unlock()
	// Microseconds fit in a JS integer and separate cursors across restarts.
	l.latest = max(l.latest+1, entry.Time.UnixMicro())
	entry.ID = l.latest
	l.entries[l.next] = entry
	l.next = (l.next + 1) % logCapacity
	l.size = min(logCapacity, l.size+1)
}

func (l *requestLog) snapshot(after int64) ([]requestEntry, bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if after != 0 && after == l.latest {
		return []requestEntry{}, false
	}
	entries := make([]requestEntry, 0, l.size)
	for i := 0; i < l.size; i++ {
		entry := l.entries[(l.next-1-i+logCapacity)%logCapacity]
		if entry.ID == after {
			return entries, false
		}
		entries = append(entries, entry)
	}
	// A stale or unknown cursor needs a fresh snapshot, not a partial history.
	return entries, true
}

func (l *requestLog) serve(w http.ResponseWriter, r *http.Request) {
	after, _ := strconv.ParseInt(r.URL.Query().Get("after"), 10, 64)
	entries, reset := l.snapshot(after)
	respond(w, 200, map[string]any{"entries": entries, "reset": reset, "capacity": logCapacity})
}

func (l *requestLog) observe(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		response := middleware.NewWrapResponseWriter(w, r.ProtoMajor)
		next.ServeHTTP(response, r)
		status := response.Status()
		if status == 0 {
			status = http.StatusOK
		}
		path := r.URL.Path
		if strings.HasPrefix(path, "/rest/v1/") || strings.HasPrefix(path, "/auth/v1/") || strings.HasPrefix(path, "/storage/v1/") || strings.HasPrefix(path, "/agent/v1/") {
			l.api.observe(status, time.Since(start).Microseconds())
		}
		pattern := chi.RouteContext(r.Context()).RoutePattern()
		// Successful background probes and log polling should not evict API traffic.
		switch {
		case pattern == "/studio/admin/logs":
			return
		case strings.HasPrefix(r.URL.Path, "/storage/"), strings.HasPrefix(r.URL.Path, "/rest/"), strings.HasPrefix(r.URL.Path, "/auth/"), strings.HasPrefix(r.URL.Path, "/studio/admin/"), pattern == "/studio/query":
			if pattern == "" || strings.HasSuffix(pattern, "/*") {
				pattern = "(unmatched)"
			}
		case status < 500:
			return
		case pattern == "":
			pattern = "(unmatched)"
		}
		method := r.Method
		switch method {
		case "GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE":
		default:
			method = "OTHER"
		}
		l.append(requestEntry{Time: start.UTC(), Method: strings.Clone(method), Route: pattern, Status: status, Duration: time.Since(start).Microseconds()})
	})
}
