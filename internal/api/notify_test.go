package api

import (
	"sync"
	"testing"
)

func TestNotificationRouting(t *testing.T) {
	var n notifier
	a, stop := n.watch("products")
	b, unwatch := n.watch("notes")
	defer unwatch()
	for range 100 {
		n.wake("products")
	}
	if len(a) != 1 || len(b) != 0 {
		t.Fatal("expected one pending refresh only for products")
	}
	<-a
	stop()
	n.wake("")
	if len(a) != 0 || len(b) != 1 {
		t.Fatal("resync should reach only current subscribers")
	}
}

func TestConcurrentNotifyAndUnwatch(t *testing.T) {
	var n notifier
	var wg sync.WaitGroup
	for range 16 {
		wg.Go(func() {
			for range 100 {
				ch, stop := n.watch("products")
				n.wake("products")
				stop()
				if len(ch) != 1 {
					t.Error("missing refresh")
					return
				}
			}
		})
	}
	wg.Wait()
	if len(n.watchers) != 0 {
		t.Fatal("subscriber leak")
	}
}
