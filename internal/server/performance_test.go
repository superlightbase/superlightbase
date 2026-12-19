package server

import "testing"

func TestPerformanceWindow(t *testing.T) {
	p := new(performance)
	if p.snapshot().P95 != 0 || rate(-1, 1) != 0 || rate(1, 0) != 0 || rate(1, 3) != 0.33 {
		t.Fatal("empty sample or invalid rate")
	}
	for i := 0; i < 512; i++ {
		p.observe(404, 999999)
	}
	for i := 1; i <= 512; i++ {
		p.observe(503, int64(i*1000))
	}
	if s := p.snapshot(); s.Total != 1024 || s.Errors != 512 || s.Denied != 512 || s.Samples != 512 || s.P95 != 487 {
		t.Fatalf("%+v", s)
	}
}
func TestMonitorWrap(t *testing.T) {
	m := monitor{api: new(performance)}
	for i := 0; i < 500; i++ {
		m.record()
		m.history[(m.next+450)%451].Time = int64(i)
	}
	points := m.samples()
	if len(points) != 451 {
		t.Fatal(len(points))
	}
	for i, p := range points {
		if p.Time != int64(i+49) {
			t.Fatal(i, p)
		}
	}
}

func TestIntervalErrors(t *testing.T) {
	m := monitor{api: new(performance)}
	m.record()
	for _, status := range []int{200, 400, 503, 200} {
		m.api.observe(status, 3000)
	}
	m.record()
	m.record()
	points := m.samples()
	if points[1].Errors != 25 || points[1].P95 != 3 || points[2].Errors != 0 {
		t.Fatal(points)
	}
}
