package server

import (
	"testing"
	"time"
)

func TestReadiness(t *testing.T) {
	var c checks
	if c.snapshot().Status != "starting" {
		t.Fatal("missing initial state")
	}
	state := readiness{Checked: time.Now(), Database: "ok", Local: "ok", S3: "disabled"}
	c.publish(state)
	if c.snapshot().Status != "ok" {
		t.Fatal("optional S3")
	}
	for _, field := range []*string{&state.Database, &state.Local, &state.S3} {
		*field = "unavailable"
		c.publish(state)
		if c.snapshot().Status != "degraded" {
			t.Fatal("missed outage")
		}
		*field = "ok"
		c.publish(state)
		if c.snapshot().Status != "ok" {
			t.Fatal("missed recovery")
		}
	}
	state.Checked = time.Now().Add(-time.Minute)
	c.publish(state)
	if c.snapshot().Status != "stale" {
		t.Fatal("stale readiness")
	}
}
