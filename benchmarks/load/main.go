// Package main exercises a disposable Compose stack on the same Linux host.
package main

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
)

const notes = "/rest/v1/notes"
const host = "127.0.0.1:18443"

var rounds = 5
var client *http.Client
var tokens []string

type object = map[string]any
type timing struct {
	op string
	ms float64
}

func must(err error) {
	if err != nil {
		panic(err)
	}
}
func check(ok bool) {
	if !ok {
		panic("unexpected benchmark response")
	}
}
func request(i int, method, path, value string, output any) {
	var b bytes.Buffer
	if value != "" {
		must(json.NewEncoder(&b).Encode(object{"body": value}))
	}
	req, err := http.NewRequest(method, "https://"+host+path, &b)
	must(err)
	req.Header.Set("Authorization", "Bearer "+tokens[i])
	req.Header.Set("Content-Type", "application/json")
	res, err := client.Do(req)
	must(err)
	defer res.Body.Close()
	if res.StatusCode >= 300 {
		panic(fmt.Sprintf("%s failed HTTP %d", method, res.StatusCode))
	}
	must(json.NewDecoder(res.Body).Decode(output))
}

func parallel(n int, work func(int, func(string, time.Time))) {
	start := make(chan struct{})
	var wg sync.WaitGroup
	timings := make([][]timing, n)
	for i := range n {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			work(i, func(op string, since time.Time) {
				timings[i] = append(timings[i], timing{op, float64(time.Since(since)) / 1e6})
			})
		}()
	}
	begin := time.Now()
	close(start)
	wg.Wait()
	duration := time.Since(begin).Seconds()
	groups := map[string][]float64{}
	for _, set := range timings {
		for _, t := range set {
			groups[t.op] = append(groups[t.op], t.ms)
			groups["all"] = append(groups["all"], t.ms)
		}
	}
	out := object{"users": n, "seconds": duration, "per_second": float64(len(groups["all"])) / duration}
	for op, v := range groups {
		sort.Float64s(v)
		out[op] = object{"n": len(v), "p50_ms": v[(len(v)-1)/2], "p95_ms": v[(95*len(v)-1)/100]}
	}
	must(json.NewEncoder(os.Stdout).Encode(out))
}

func crud(i int, record func(string, time.Time)) {
	for round := range rounds {
		name := fmt.Sprintf("note-%d-%d", i, round)
		var user, row object
		t := time.Now()
		request(i, "GET", "/auth/v1/me", "", &user)
		record("jwt", t)
		t = time.Now()
		request(i, "POST", notes, name, &row)
		record("create", t)
		id := row["id"].(string)
		path := notes + "?id=eq." + id
		var rows []object
		t = time.Now()
		request(i, "GET", notes, "", &rows)
		record("read", t)
		check(len(rows) == 1 && rows[0]["id"] == id && rows[0]["body"] == name && rows[0]["owner_id"] == user["id"])
		t = time.Now()
		request(i, "PATCH", path, name+"-updated", &row)
		record("update", t)
		check(row["body"] == name+"-updated")
		t = time.Now()
		request(i, "DELETE", path, "", &row)
		record("delete", t)
		check(row["id"] == id)
	}
}

func event(c *websocket.Conn, kind string) object {
	ctx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
	defer cancel()
	var e object
	must(wsjson.Read(ctx, c, &e))
	check(e["type"] == kind)
	return e
}
func realtime(n int) {
	clients := make([]*websocket.Conn, n)
	opts := &websocket.DialOptions{HTTPClient: client}
	for i := range n {
		ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
		c, _, err := websocket.Dial(ctx, "wss://"+host+"/realtime/v1", opts)
		must(err)
		clients[i] = c
		must(wsjson.Write(ctx, c, object{"table": "notes", "token": tokens[i], "status": true}))
		cancel()
		ready := event(c, "READY")
		check(ready["visible"] == float64(0) && ready["mode"] == "notify")
	}
	if n == 32 {
		ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
		_, resp, err := websocket.Dial(ctx, "wss://"+host+"/realtime/v1", opts)
		cancel()
		check(err != nil && resp != nil && resp.StatusCode == 503)
	}
	parallel(n, func(i int, record func(string, time.Time)) {
		c := clients[i]
		defer c.CloseNow()
		var row object
		value := fmt.Sprintf("live-%d", i)
		start := time.Now()
		request(i, "POST", notes, value, &row)
		e := event(c, "INSERT")
		record("insert_event", start)
		check(e["record"].(object)["body"] == value)
		id := row["id"].(string)
		start = time.Now()
		request(i, "DELETE", notes+"?id=eq."+id, "", &row)
		e = event(c, "DELETE")
		record("delete_event", start)
		check(e["key"].(object)["id"] == id && e["record"] == nil)
	})
}
func main() {
	dir, err := os.Getwd()
	must(err)
	check(filepath.Dir(dir) == "/tmp" && strings.HasPrefix(filepath.Base(dir), "slb-load."))
	raw, err := os.ReadFile("sessions")
	must(err)
	tokens = strings.Fields(string(raw))
	check(len(tokens) == 100)
	pem, err := os.ReadFile("deploy/ca.crt")
	must(err)
	roots := x509.NewCertPool()
	check(roots.AppendCertsFromPEM(pem))
	client = &http.Client{Timeout: 12 * time.Second, Transport: &http.Transport{TLSClientConfig: &tls.Config{RootCAs: roots}, MaxIdleConnsPerHost: 100, MaxIdleConns: 100}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	if len(os.Args) == 2 && (os.Args[1] == "--sustained" || os.Args[1] == "--soak") {
		rounds = 20
		stages := 1
		if os.Args[1] == "--soak" {
			stages = 5
		}
		for range stages {
			parallel(100, crud)
		}
		return
	}
	check(len(os.Args) == 1)
	for _, n := range []int{10, 50, 100} {
		parallel(n, crud)
	}
	for _, n := range []int{10, 32} {
		realtime(n)
		time.Sleep(300 * time.Millisecond)
	}
}
