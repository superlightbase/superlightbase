// Integration client for the disposable cluster created by test-core.sh.
package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
)

type message = map[string]any

var base, other string

func must(err error) {
	if err != nil {
		panic(err)
	}
}
func check(ok bool) {
	if !ok {
		panic("realtime assertion failed")
	}
}

func call(host, path, method, key string, data message) message {
	body, err := json.Marshal(data)
	must(err)
	req, err := http.NewRequest(method, "http://"+host+path, bytes.NewReader(body))
	must(err)
	req.Header.Set("Authorization", "Bearer "+key)
	req.Header.Set("Content-Type", "application/json")
	res, err := http.DefaultClient.Do(req)
	must(err)
	defer res.Body.Close()
	if res.StatusCode >= 300 {
		panic(fmt.Sprintf("%s: %d", path, res.StatusCode))
	}
	var result message
	must(json.NewDecoder(res.Body).Decode(&result))
	return result
}
func open(table, key string) *websocket.Conn {
	ctx, stop := context.WithTimeout(context.Background(), 5*time.Second)
	defer stop()
	c, _, err := websocket.Dial(ctx, "ws://"+base+"/realtime/v1", nil)
	must(err)
	must(wsjson.Write(ctx, c, message{"token": key, "table": table, "status": true}))
	return c
}
func read(c *websocket.Conn, kind string, code websocket.StatusCode) message {
	ctx, stop := context.WithTimeout(context.Background(), 6*time.Second)
	defer stop()
	var event message
	err := wsjson.Read(ctx, c, &event)
	if code != 0 {
		check(websocket.CloseStatus(err) == code)
		return nil
	}
	must(err)
	check(kind == "" || event["type"] == kind)
	return event
}
func sql(statement string) {
	must(exec.Command("psql", "-Xq", os.Getenv("SLB_DATABASE_URL"), "-v", "ON_ERROR_STOP=1", "-c", statement).Run())
}
func metrics() message {
	return call(base, "/metrics", "GET", "", nil)["realtime"].(message)
}

func checkNotifications(app string) {
	c := open("inventory", app)
	defer c.CloseNow()
	check(read(c, "READY", 0)["mode"] == "notify")
	before := metrics()
	sql("BEGIN; UPDATE slb_api.inventory SET qty=900 WHERE store=1; ROLLBACK")
	sql("NOTIFY slb_realtime_v1, 'products'")
	time.Sleep(150 * time.Millisecond)
	after := metrics()
	check(after["snapshots"] == before["snapshots"])
	check(after["notifications"].(float64)-before["notifications"].(float64) == 1)
	// Wake-ups never carry row data. A forged hint must not produce an event.
	sql("NOTIFY slb_realtime_v1, 'inventory'")
	time.Sleep(80 * time.Millisecond)
	var samples []time.Duration
	for i := 0; i < 12; i++ {
		start := time.Now()
		call(other, "/rest/v1/inventory?store=eq.1&product=eq.1", "PATCH", app, message{"qty": 100 + i})
		event := read(c, "UPDATE", 0)
		check(event["record"].(message)["qty"] == float64(100+i))
		samples = append(samples, time.Since(start))
	}
	sort.Slice(samples, func(i, j int) bool { return samples[i] < samples[j] })
	fmt.Printf("Cross-process REST to WebSocket, n=%d: median=%v max=%v\n", len(samples), (samples[5]+samples[6])/2, samples[11])
	check(samples[6] < time.Second)
	// Only terminate the test listeners on the isolated cluster guarded in main.
	sql("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=current_database() AND application_name='superlightbase-realtime'")
	check(read(c, "MODE", 0)["mode"] == "poll")
	sql("UPDATE slb_api.inventory SET qty=200 WHERE store=1")
	// The fallback scan and reconnect can finish in either order.
	one, two := read(c, "", 0), read(c, "", 0)
	if one["type"] == "UPDATE" {
		one, two = two, one
	}
	check(one["type"] == "MODE" && one["mode"] == "notify")
	check(two["type"] == "UPDATE" && two["record"].(message)["qty"] == float64(200))
	check(metrics()["reconnects"].(float64) > 0)
	sql("BEGIN; UPDATE slb_api.inventory SET qty=201 WHERE store=1; UPDATE slb_api.inventory SET qty=202 WHERE store=1; COMMIT")
	check(read(c, "UPDATE", 0)["record"].(message)["qty"] == float64(202))
	fmt.Println("Notify: rollback, routing, coalescing, fallback and resync passed")
}

func main() {
	dir, err := os.Getwd()
	must(err)
	check(strings.HasPrefix(filepath.Base(dir), "slb-core.") && os.Getenv("SLB_DATABASE_URL") == "host=/tmp/"+filepath.Base(dir)+" port=5432 user=tester dbname=postgres sslmode=disable")
	_, err = os.Stat("pg/postmaster.pid")
	must(err)
	http.DefaultClient.Timeout = 9 * time.Second
	base, other = "127.0.0.1:"+os.Args[1], "127.0.0.1:"+os.Args[2]
	data, err := os.ReadFile("slb.json")
	must(err)
	var config message
	must(json.Unmarshal(data, &config))
	app := config["api_key"].(string)
	adminBytes, err := exec.Command(os.Args[3], "admin-token").Output()
	must(err)
	admin := strings.TrimSpace(string(adminBytes))
	read(open("inventory", admin), "", 4401)
	read(open("notes", app), "", 4403)
	read(open("private_table", app), "", 4403)
	sql("CREATE TABLE slb_api.rt_large(id int PRIMARY KEY); GRANT SELECT ON slb_api.rt_large TO slb_api_user; INSERT INTO slb_api.rt_large SELECT generate_series(1,501)")
	read(open("rt_large", app), "", 4409)
	sql("TRUNCATE slb_api.rt_large; ALTER TABLE slb_api.rt_large ENABLE ROW LEVEL SECURITY; CREATE POLICY initial ON slb_api.rt_large USING (id=1); INSERT INTO slb_api.rt_large VALUES(1),(2)")
	policy := open("rt_large", app)
	defer policy.CloseNow()
	initial := read(policy, "READY", 0)
	check(initial["mode"] == "poll" && initial["visible"] == float64(1))
	sql("ALTER POLICY initial ON slb_api.rt_large USING (false)")
	removed := read(policy, "DELETE", 0)
	check(removed["record"] == nil && removed["key"].(message)["id"] == float64(1))
	sql("REVOKE SELECT ON slb_api.rt_large FROM slb_api_user")
	read(policy, "", 4403)
	sql("DROP TABLE slb_api.rt_large")
	signup := func() string {
		return call(other, "/auth/v1/signup", "POST", app, message{"email": rand.Text() + "@example.test", "password": rand.Text()})["access_token"].(string)
	}
	a, b := signup(), signup()
	ca, cb := open("notes", a), open("notes", b)
	defer ca.CloseNow()
	defer cb.CloseNow()
	check(read(ca, "READY", 0)["visible"] == float64(0))
	read(cb, "READY", 0)
	note := call(other, "/rest/v1/notes", "POST", a, message{"body": "private A"})
	check(read(ca, "INSERT", 0)["record"].(message)["body"] == "private A")
	call(other, "/rest/v1/notes", "POST", b, message{"body": "private B"})
	check(read(cb, "INSERT", 0)["record"].(message)["body"] == "private B")
	path := "/rest/v1/notes?id=eq." + note["id"].(string)
	call(other, path, "PATCH", a, message{"body": "edited"})
	check(read(ca, "UPDATE", 0)["record"].(message)["body"] == "edited")
	call(other, path, "DELETE", a, nil)
	deleted := read(ca, "DELETE", 0)
	check(deleted["record"] == nil && deleted["key"].(message)["id"] == note["id"])
	call(other, "/auth/v1/logout", "POST", a, nil)
	call(other, "/auth/v1/logout", "POST", b, nil)
	read(ca, "", 4401)
	read(cb, "", 4401)
	keys := "/studio/admin/security/keys/"
	k := call(other, keys+"create", "POST", admin, message{"name": "realtime test", "rpm": 1})
	stream := open("inventory", k["key"].(string))
	defer stream.CloseNow()
	read(stream, "READY", 0)
	read(open("inventory", k["key"].(string)), "", 4429)
	sql("UPDATE slb_api.inventory SET qty=qty+1 WHERE store=1")
	check(len(read(stream, "UPDATE", 0)["key"].(message)) == 2)
	call(other, keys+"revoke", "POST", admin, message{"id": k["id"]})
	read(stream, "", 4401)
	call(other, "/studio/admin/token", "DELETE", admin, nil)
	fmt.Println("Realtime: JWT isolation, key-only DELETE, composite PK, direct SQL, limits, quota and revocation passed")
	checkNotifications(app)
	for range 8 {
		c := open("inventory", app)
		defer c.CloseNow()
		read(c, "READY", 0)
	}
	before := call(base, "/metrics", "GET", "", nil)
	start := time.Now()
	time.Sleep(10 * time.Second)
	after := call(base, "/metrics", "GET", "", nil)
	check(after["realtime"].(message)["subscriptions"] == float64(8))
	scans := after["realtime"].(message)["snapshots"].(float64) - before["realtime"].(message)["snapshots"].(float64)
	fmt.Printf("Idle snapshot reads: %.0f in 10s across eight subscribers\n", scans)
	check(scans > 0 && scans <= 32)
	rss, err := exec.Command("ps", "-p", os.Args[4], "-o", "rss=").Output()
	must(err)
	fmt.Printf("8 subscriptions, inventory, %.2fs: Core RSS %s KiB, heap %.2f MiB, CPU %.2f%% of one core\n", time.Since(start).Seconds(), strings.TrimSpace(string(rss)), after["heap_bytes"].(float64)/1048576, 100*(after["cpu_seconds_total"].(float64)-before["cpu_seconds_total"].(float64))/time.Since(start).Seconds())
}
