package server

import (
	"math"
	"runtime/metrics"
	"sort"
	"sync"
	"syscall"
)

// Keep only durations and counts. The API latency window is bounded even
// during sustained traffic. Studio polling and WebSocket lifetimes are excluded.
type performance struct {
	mu                    sync.Mutex
	total, errors, denied uint64
	durations             [512]int64
}
type apiStats struct {
	Total   uint64  `json:"requests"`
	Errors  uint64  `json:"server_errors"`
	Denied  uint64  `json:"client_errors"`
	Samples int     `json:"samples"`
	P95     float64 `json:"p95_ms"`
}

func (p *performance) observe(status int, micros int64) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.durations[p.total%uint64(len(p.durations))] = micros
	p.total++
	if status >= 500 {
		p.errors++
	} else if status >= 400 {
		p.denied++
	}
}
func (p *performance) snapshot() apiStats {
	p.mu.Lock()
	n := int(min(p.total, uint64(len(p.durations))))
	s := apiStats{Total: p.total, Errors: p.errors, Denied: p.denied, Samples: n}
	values := p.durations
	p.mu.Unlock()
	if n > 0 {
		sort.Slice(values[:n], func(i, j int) bool { return values[i] < values[j] })
		s.P95 = float64(values[(95*n-1)/100]) / 1000
	}
	return s
}
func heapBytes() uint64 {
	values := []metrics.Sample{{Name: "/memory/classes/heap/objects:bytes"}}
	metrics.Read(values)
	return values[0].Value.Uint64()
}
func cpuSeconds() float64 {
	var usage syscall.Rusage
	if syscall.Getrusage(syscall.RUSAGE_SELF, &usage) != nil {
		return 0
	}
	return float64(usage.Utime.Nano()+usage.Stime.Nano()) / 1e9
}
func rate(delta, seconds float64) float64 {
	if seconds <= 0 || delta < 0 {
		return 0
	}
	return math.Round(100*delta/seconds) / 100
}
