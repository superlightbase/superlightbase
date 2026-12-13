# Fase 0 • Uji POS Kopi, 13 Desember 2026

**Keputusan sementara** — Prioritaskan prototipe Core Go dengan RPC PostgreSQL untuk alur penjualan. StaticBackend masih layak bila kebutuhan utama berupa CRUD dokumen. Satu constraint cukup untuk batas stok pada skenario ini. Untuk kasir, penjualan juga membutuhkan struk unik, relasi produk dan rollback bersama. Fork masih memerlukan kontrak transaksi khusus dan pemetaan galat ke API.

## Hasil

Tiga pengulangan pada klaster PostgreSQL 18.6 baru di Mac ARM64, Go 1.27.5. Setiap putaran melepas 50 goroutine sekaligus, maksimal 10 koneksi per pool. Produk kopi memiliki 10 unit awal. Setiap panggilan meminta satu unit. Hasil ketiga putaran identik.

| Jalur | Berhasil | Ditolak | Stok akhir | Catatan |
|---|---:|---:|---:|---|
| StaticBackend IncrementValue | 50 | 0 | −40 | Seluruh delta tersimpan |
| Adapter sama + CHECK pada JSONB | 10 | 40 | 0 | Penolakan berupa galat constraint |
| Go + pos.sell | 10 | 40 | 0 | 10 baris struk dan 40 respons sold_out |

IncrementValue adalah operasi penghitung umum. Stok negatif berasal dari penerapan semua pengurangan tanpa batas minimum. Operasi berurutan pun akan menghasilkan angka yang sama. Tes pertama lulus jika setiap delta tersimpan dan proyek B tetap memiliki 10 unit. CHECK hanya diterapkan pada tabel uji. Kode upstream tidak diubah. Handler increase bawaan di db.go mengembalikan HTTP 500 untuk galat adapter. Untuk aplikasi kasir, petakan galat stok menjadi hasil bisnis.

## Cakupan verifikasi

- StaticBackend memakai adapter PostgreSQL asli pada [revisi yang diaudit](https://github.com/staticbackendhq/core/blob/7c37570311c38630622b109b9f1a9f02e7aeee72/database/postgresql/base.go#L352). Dua schema diberi ID akun dan pengguna yang sama. CreateDocument membuat tabel koleksi. Membaca dan mengubah ID produk B melalui schema A mengembalikan sql.ErrNoRows. Tabel akun dan token disederhanakan, publikasi event dinonaktifkan.
- Core berupa pemanggil Go di pos_test.go dan fungsi database di core.sql. Fungsi mengunci baris produk, mengecek struk per proyek, mencatat penjualan dan mengurangi stok dalam satu transaksi. Input nol, negatif, melebihi stok, dan SKU khusus proyek lain ditolak. Kegagalan update yang disengaja membatalkan pencatatan struk. Foreign key gabungan menolak penjualan produk milik proyek lain.
- Proyek B mengirim nomor struk yang juga sah di A sebanyak 50 kali bersamaan, masing-masing sembilan unit. Hasilnya satu penjualan dan 49 replay. Dua struk baru memperebutkan unit terakhir, hanya satu berhasil. Pemakaian ulang struk dengan kuantitas berbeda ditolak di A.
- RLS diuji dengan satu koneksi bergantian A → B → A. Jumlah struk masing-masing 10 dan 2, total kuantitas masing-masing 10. Setelah commit, koneksi tanpa konteks melihat nol baris. Role cashier tidak dapat memperbarui stok langsung. Konteks proyek ditetapkan oleh kode Go tepercaya. Akses SQL langsung ke role tersebut harus tetap privat karena klien SQL dapat mengatur variabel sesi sendiri.

Ini uji perilaku adapter dan RPC. Login, pemetaan proyek dari token, akses HTTP, migrasi penuh, event, isolasi proses Linux, RAM, CPU dan performa Pi belum diukur. Skenario struk dan rollback hanya diuji pada Core. Perbandingan kecepatan memerlukan dua implementasi penjualan dengan kontrak setara.

## Menjalankan ulang

Dari root Superlightbase, gunakan akun lokal biasa dengan Go 1.27.5, Git, tar, initdb, pg_ctl, PostgreSQL 18 dan ekstensi uuid-ossp. Snapshot research/staticbackendhq harus memuat commit 7c37570311c38630622b109b9f1a9f02e7aeee72. Bila snapshot belum tersedia, ambil dari repositori resmi.

```sh
git clone --no-checkout https://github.com/staticbackendhq/core research/staticbackendhq
```

```sh
sh benchmarks/pos/run.sh
```

Runner mengekspor revisi ke folder sementara privat dan mengompilasi tes menggunakan go.mod serta go.sum upstream. Go dapat mengunduh modul pada pemakaian pertama. PostgreSQL memakai soket Unix privat dengan TCP dimatikan. Klaster dibersihkan saat skrip selesai.
