// Closed-loop CRUD client. Credentials only come from the local benchmark runner.
package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"sort"
	"strconv"
	"time"
)

type sample struct {
	elapsed [4]time.Duration
	err     error
}

var methods = []string{"POST", "GET", "PUT", "DELETE"}
var client = http.Client{Timeout: 10 * time.Second, Transport: &http.Transport{MaxIdleConnsPerHost: 64}}
var token = os.Getenv("AUTH")
var key = os.Getenv("PUBLIC_KEY")

func cycle(base string) (s sample) {
	url := base
	var id string
	for i, method := range methods {
		var data []byte
		if i == 0 {
			data = []byte(`{"name":"Kopi","stock":10}`)
		}
		if i == 2 {
			data = []byte(`{"name":"Kopi","stock":9}`)
		}
		req, err := http.NewRequest(method, url, bytes.NewReader(data))
		if err != nil {
			s.err = err
			return
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", token)
		if key != "" {
			req.Header.Set("SB-PUBLIC-KEY", key)
		}
		start := time.Now()
		resp, err := client.Do(req)
		if err != nil {
			s.err = err
			return
		}
		body, err := io.ReadAll(resp.Body)
		resp.Body.Close()
		s.elapsed[i] = time.Since(start)
		if err != nil || resp.StatusCode/100 != 2 {
			s.err = fmt.Errorf("%s: %d %.160s", method, resp.StatusCode, body)
			return
		}
		if i < 3 {
			var item struct {
				ID    string
				Stock int
				Name  string
			}
			if json.Unmarshal(body, &item) != nil || item.ID == "" || item.Name != "Kopi" || item.Stock != []int{10, 10, 9}[i] || i > 0 && item.ID != id {
				s.err = fmt.Errorf("%s unexpected product %.160s", method, body)
				return
			}
			id = item.ID
			url = base + "/" + id
		}
	}
	return
}
func main() {
	if os.Getenv("BACKEND") == "pb" {
		methods[2] = "PATCH"
	}
	base := "http://127.0.0.1:" + os.Args[1]
	n, _ := strconv.Atoi(os.Args[2])
	total, _ := strconv.Atoi(os.Args[3])
	if n < 1 || total < 1 || total%n != 0 {
		panic("invalid load")
	}
	results := make(chan sample, total)
	start := time.Now()
	for range n {
		go func() {
			for range total / n {
				results <- cycle(base)
			}
		}()
	}
	var durations [4][]time.Duration
	for range total {
		s := <-results
		if s.err != nil {
			panic(s.err)
		}
		for i, d := range s.elapsed {
			durations[i] = append(durations[i], d)
		}
	}
	fmt.Printf("%.1f", float64(total*4)/time.Since(start).Seconds())
	for _, d := range durations {
		sort.Slice(d, func(i, j int) bool { return d[i] < d[j] })
		for _, p := range []int{95, 99} {
			fmt.Printf(",%.3f", float64(d[(total*p+99)/100-1])/1e6)
		}
	}
	fmt.Println()
}
