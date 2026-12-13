# Superlightbase

## Core Go 0.1.0

Server lokal dengan CLI Cobra, router Chi, pgx dan migrasi Goose. Gunakan database PostgreSQL khusus. Dari root proyek, siapkan sekali dengan Go 1.27.5 dan PostgreSQL aktif.

```sh
sh scripts/build-core.sh
createdb -h 127.0.0.1 superlightbase_core
./bin/slb init
```

Jalankan `./bin/slb start` dari direktori yang memuat `slb.json`. Gunakan `--config lokasi.json` untuk berkas lain. Perintah init membuat konfigurasi privat dan menolak penimpaan. Nilai awal mencakup port 8090, max_connections 10 dan database_url PostgreSQL lokal. Variabel SLB_DATABASE_URL dan SLB_PORT mengesampingkan nilai berkas. Simpan kredensial di lingkungan proses. Prototipe Node juga membaca SLB_DATABASE_URL, jadi atur per proses jika menjalankan keduanya.

Saat start, Core mengunci migrasi, mencatat versi di public.slb_migrations dan membuat skema slb. Akun perlu hak membuat skema dan tabel. Server hanya menerima koneksi dari 127.0.0.1. Periksa status melalui `curl http://127.0.0.1:8090/health` (200 siap, 503 jika PostgreSQL terputus). `/metrics` memberi JSON berisi heap Go dalam byte, CPU kumulatif dalam detik, goroutine dan statistik pool. Log JSON dikirim ke stderr. Ctrl+C atau SIGTERM memberi waktu hingga delapan detik untuk menuntaskan permintaan.

Build menghasilkan CLI lokal dan dua executable Linux (ARM64 dan AMD64) beserta SHA256SUMS di bin/. Jalankan `sh scripts/test-core.sh` untuk uji integrasi dengan klaster sementara, menggunakan Python 3, curl dan alat PostgreSQL dalam PATH. Kode CLI ada di cmd/slb, konfigurasi dan server di internal/, SQL tertanam di migrations/. Uji [POS](benchmarks/pos/README.md) dan [performa Pi](benchmarks/pi/README.md) memakai prototipe eksperimen terpisah.

## Prototipe Node dan Studio 0.0.1

Prototipe BaaS lokal untuk data percobaan. Kode mandiri, belum memakai fork. Studio memakai HTML, CSS dan JavaScript tanpa build. Koleksi dokumen JSON disimpan di SQLite secara default. PostgreSQL juga tersedia sebagai pilihan penyimpanan.

## Mulai

Gunakan Node 22.18+ (diuji pada 22.23.4). Jalankan dari direktori ini.

    npm test
    npm start

Buka http://127.0.0.1:8080 lalu isi email dan kata sandi percobaan minimal 12 karakter. Klik **Buat akun**, ketik **produk** dan tekan **+**. Pilih **+ Data** untuk menyimpan contoh kopi susu. Edit stok, keluar dan masuk kembali untuk memeriksa perubahan. Muat ulang halaman memerlukan login karena token hanya disimpan di memori browser. Gunakan Ctrl+C untuk berhenti. Jika port terpakai, jalankan `PORT=8090 npm start`.

SQLite tidak perlu npm install. Peringatan eksperimental node:sqlite bisa muncul. Data ada di data/slb.db. Untuk salinan lokal, hentikan proses dahulu lalu salin seluruh folder data ke lokasi privat. Jangan masukkan folder tersebut ke Git.

## API

Kirim Content-Type application/json dan objek maksimal 64 KiB untuk POST/PUT. Setelah login pakai Authorization: Bearer <token>. Token berlaku 24 jam. Keluar mencabut sesi aktif.

| Metode | Jalur | Isi |
|---|---|---|
| GET | /health | Versi dan mesin database |
| POST | /auth/signup atau /auth/login | {"email":"tes@example.com","password":"contoh-lokal-123"} |
| POST | /auth/logout | {} |
| GET atau POST | /collections | Daftar atau buat dengan {"name":"produk"} |
| GET | /collections/produk/records?offset=0 | 50 data per halaman, items dan more |
| POST | /collections/produk/records | {"nama":"Kopi","stok":10} |
| GET, PUT atau DELETE | /collections/produk/records/{id} | PUT mengganti seluruh objek |

## PostgreSQL lokal

Gunakan database percobaan khusus proyek ini. Contoh berikut memakai PostgreSQL lokal dengan akun macOS yang sudah memiliki akses ke server. Port 8081 memungkinkan Studio PostgreSQL dibuka bersamaan dengan Studio SQLite di port 8080.

```sh
npm ci
createdb -h 127.0.0.1 superlightbase_dev
SLB_DATABASE_URL=postgresql://127.0.0.1:5432/superlightbase_dev PORT=8081 npm start
```

Buka http://127.0.0.1:8081. Endpoint `/health` menampilkan mesin database yang aktif. Akun database perlu hak membuat tabel dan indeks. Server membuat tabel `slb_*` dalam satu transaksi saat startup. Data SQLite tetap tersimpan di `data/slb.db`. Saat pertama dijalankan pada database PostgreSQL baru, buat akun Studio dan koleksi untuk database tersebut.

Untuk mengulang rangkaian tes pada PostgreSQL, gunakan akun database dengan hak membuat skema di database percobaan.

```sh
SLB_TEST_DATABASE_URL=postgresql://127.0.0.1:5432/superlightbase_dev npm test
```

Tes PostgreSQL membuat skema unik dan menghapusnya setelah selesai. `npm test` tanpa variabel tersebut memakai SQLite sementara. `npm run bench` memakai SQLite sementara.

## Pengujian dan keputusan berikutnya

Jalankan npm run bench. BENCHMARK.txt berisi satu pengukuran Mac ARM64. Uji berurutan dengan 50 siklus pemanasan dan 1.000 siklus terukur. Setiap siklus membuat, membaca, mengganti dan menghapus satu dokumen. Waktu mencakup handler serta SQLite WAL, tanpa jaringan, login atau rendering. Peak RSS mencakup runtime Node dan beban uji. Nilai ini tidak mewakili RAM idle atau kapasitas server.

Jalankan sh candidates.sh di mesin dengan akses GitHub untuk mengambil snapshot Git tanpa checkout, menampilkan SHA, tanggal dan nama file lisensi. Snapshot GitHub PocketBase adalah arsip. Periksa pembaruan upstream secara terpisah. Skrip tidak membangun atau menjalankan kode kandidat.

Sebelum menetapkan fondasi Go, tinjau lisensi, dependensi, migrasi dan aktivitas pemeliharaan. Bandingkan StaticBackend dan PocketBase sebagai BaaS, lalu pREST dan PostgREST sebagai lapisan API. Gunakan perangkat Pi 4 8 GB dan SSD yang sama, 10.000 baris awal, beban HTTP yang sama, 1/10/50 klien, 3 pengulangan. Catat median RSS seluruh layanan, CPU, galat, p95/p99 dan waktu startup. Tandai fitur yang tidak didukung terpisah. Belum ada hasil perbandingan.

## Batas penggunaan

Hanya untuk localhost dan data sintetis. Pendaftaran terbuka untuk proses lokal. Pembatasan akses memakai filter pemilik pada aplikasi. Belum ada RLS PostgreSQL, rate limit, verifikasi email, penyimpanan file, realtime, SDK, atau pemulihan otomatis. Jangan membuka port ke internet. Rangkaian tes HTTP memakai stream memori. Pengujian browser dan Raspberry Pi masih diperlukan.
