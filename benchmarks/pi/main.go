// Local benchmark server for an isolated synthetic product catalog.
package main

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"os"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type product struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Stock int    `json:"stock"`
}

func main() {
	token := os.Getenv("BENCH_TOKEN")
	if token == "" || os.Getenv("DATABASE_URL") == "" {
		log.Fatal("set BENCH_TOKEN and DATABASE_URL")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	config, err := pgxpool.ParseConfig(os.Getenv("DATABASE_URL"))
	if err != nil {
		log.Fatal(err)
	}
	config.MaxConns = 10
	db, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		log.Fatal(err)
	}
	defer db.Close()
	if err = db.Ping(ctx); err != nil {
		log.Fatal(err)
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		if db.Ping(r.Context()) != nil {
			w.WriteHeader(503)
			return
		}
		w.WriteHeader(200)
	})
	handle := func(w http.ResponseWriter, r *http.Request) {
		if subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+token)) != 1 {
			w.WriteHeader(401)
			return
		}
		var item product
		if r.Method == "POST" || r.Method == "PUT" {
			decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
			decoder.DisallowUnknownFields()
			if decoder.Decode(&item) != nil || decoder.Decode(new(any)) != io.EOF || item.Name == "" || item.Stock < 0 || item.ID != "" {
				w.WriteHeader(400)
				return
			}
		}
		ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
		defer cancel()
		id := r.PathValue("id")
		if r.Method != "POST" {
			if _, err := strconv.ParseInt(id, 10, 64); err != nil {
				w.WriteHeader(400)
				return
			}
		}
		var row pgx.Row
		switch r.Method {
		case "POST":
			row = db.QueryRow(ctx, "INSERT INTO products(name,stock) VALUES($1,$2) RETURNING id::text,name,stock", item.Name, item.Stock)
		case "GET", "HEAD":
			row = db.QueryRow(ctx, "SELECT id::text,name,stock FROM products WHERE id=$1", id)
		case "PUT":
			row = db.QueryRow(ctx, "UPDATE products SET name=$1,stock=$2 WHERE id=$3 RETURNING id::text,name,stock", item.Name, item.Stock, id)
		case "DELETE":
			row = db.QueryRow(ctx, "DELETE FROM products WHERE id=$1 RETURNING id::text,name,stock", id)
		}
		if err := row.Scan(&item.ID, &item.Name, &item.Stock); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				w.WriteHeader(404)
			} else {
				w.WriteHeader(500)
			}
			return
		}
		w.Header().Set("Content-Type", "application/json")
		if r.Method == "POST" {
			w.WriteHeader(201)
		}
		json.NewEncoder(w).Encode(item)
	}
	for _, pattern := range []string{"POST /products", "GET /products/{id}", "PUT /products/{id}", "DELETE /products/{id}"} {
		mux.HandleFunc(pattern, handle)
	}
	server := http.Server{Addr: "127.0.0.1:" + os.Getenv("PORT"), Handler: mux, ReadHeaderTimeout: 3 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 10 * time.Second, IdleTimeout: 30 * time.Second}
	log.Fatal(server.ListenAndServe())
}
