# Fase 0 • Raspberry Pi 4 • 13 Desember 2026

**Keputusan sementara** — Lanjutkan eksperimen Core Go + PostgreSQL untuk POS. Ukuran dan memori awal memberi ruang untuk menambah autentikasi serta aturan akses. Ukur ulang setelah alur penjualan dan batas proyek dari [uji POS](../pos/README.md) masuk ke HTTP. Perbandingan ini belum menentukan biaya layanan dengan fitur setara.

## Lingkungan dan batas pengukuran

Pi 4 Model B Rev 1.4, Linux aarch64, 7.820 MiB RAM terdeteksi. Go 1.27.5, CGO nonaktif, Linux ARM64. Direktori privat /tmp memakai tmpfs. Disk USB yang terpasang merupakan HDD dan lokasi mount tidak dapat ditulisi akun uji. Berkas data dan WAL di RAM menghilangkan biaya tulis permanen pada SSD. Memori berkas tmpfs juga dapat berada di luar angka proses. Pi menjalankan beban lain. Runner memberi jeda 15 detik bila suhu setelah satu ulangan melebihi 78°C. Urutan beban tetap, hasil rentan pengaruh suhu dan cache.

- **SLB** memakai net/http, pgx v5.13.0, satu tabel berkolom tetap, kunci bigint, satu bearer token temporer dan role catalog terbatas. Server eksperimen ini menangani CRUD produk dan health. Belum ada login, RLS, RPC POS, file, event atau Studio di jalur ini.
- **StaticBackend** memakai snapshot 7c375703, PostgreSQL, JSONB, UUID, akun terdaftar, cache memori dan koleksi products_700_. patch.py mengubah salinan untuk bind loopback dan membuat tenant sintetis. KEEP_PERM_COL_NAME disetel agar tabel bernama products. Server memakai akun pemilik klaster uji agar dapat menjalankan migrasi.
- **PocketBase** v0.43.1 pada 8e44a213 memakai SQLite, akun users biasa dan aturan koleksi yang mewajibkan autentikasi. Superuser hanya untuk persiapan. Pembaruan memakai PATCH, sedangkan dua server lain memakai PUT.
- Masing-masing server PostgreSQL memakai klaster 17.10 baru, shared_buffers 32 MiB, soket privat dan maksimal 10 koneksi pool aplikasi. Tidak ada layanan Redis. Klien Go adalah proses terpisah di Pi yang sama. CPU klien ikut memperebutkan empat core.

## Startup dan idle

Executable dalam MB desimal. Startup satu kali dari peluncuran proses hingga health HTTP sukses, termasuk polling sekitar 10 ms. Waktu persiapan klaster, tabel SLB dan superuser PocketBase dikecualikan. StaticBackend melakukan migrasi dan membuat tenant saat startup. Idle adalah median tiga sampel setelah pemanasan dan dua detik tanpa permintaan.

| Server | MB | Startup ms | RSS aplikasi MiB | PSS layanan MiB |
|---|---:|---:|---:|---:|
| SLB | 10,35 | 42 | 11,34 | 32,45 |
| StaticBackend | 41,48 | 157 | 31,72 | 60,16 |
| PocketBase | 31,85 | 47 | 31,07 | 31,05 |

## CRUD melalui HTTP lokal

Satu klien melakukan POST, GET per ID, update stok 10 menjadi 9, lalu DELETE. Ada 10.000 baris awal, 50 siklus pemanasan dan 1.000 siklus per ulangan dibagi rata antarklien. Setiap respons harus 2xx. Klien memeriksa nama, ID, dan stok dari tiga respons pertama. Jumlah baris harus kembali ke 10.000 setiap selesai satu ulangan. Total 108.000 permintaan terukur dalam 27 ulangan yang dilaporkan.

| Server | Klien | Req/detik | GET p95 / p99 ms | POST p95 / p99 ms | RSS app MiB | PSS layanan MiB | CPU layanan % |
|---|---:|---:|---:|---:|---:|---:|---:|
| SLB | 1 | 860,9 | 1,30 / 1,82 | 1,58 / 2,19 | 15,17 | 36,38 | 84 |
| SLB | 10 | 2519,2 | 6,87 / 10,20 | 7,56 / 10,41 | 16,18 | 50,95 | 211 |
| SLB | 50 | 2821,8 | 29,54 / 42,60 | 31,98 / 41,85 | 18,13 | 53,09 | 231 |
| StaticBackend | 1 | 422,9 | 2,31 / 3,56 | 3,41 / 5,01 | 32,64 | 61,67 | 102 |
| StaticBackend | 10 | 685,3 | 21,02 / 38,06 | 41,71 / 58,86 | 34,14 | 69,81 | 286 |
| StaticBackend | 50 | 1064,9 | 74,68 / 110,26 | 120,25 / 159,82 | 37,16 | 78,42 | 275 |
| PocketBase | 1 | 347,5 | 3,07 / 4,57 | 4,45 / 5,72 | 37,71 | 37,69 | 116 |
| PocketBase | 10 | 858,5 | 15,21 / 21,51 | 23,97 / 31,20 | 51,71 | 51,69 | 286 |
| PocketBase | 50 | 833,0 | 19,66 / 32,03 | 211,25 / 319,51 | 68,34 | 68,32 | 284 |

Median tiga ulangan per kolom. [CSV seluruh ulangan](results.csv) menyertakan update dan delete. P95 dan p99 dihitung per metode dari pengiriman hingga isi respons terbaca. Throughput mencakup validasi. RSS ialah memori residen proses aplikasi. PSS menjumlahkan bagian proporsional memori aplikasi dan proses PostgreSQL, jika ada. Keduanya memakai median sampel /proc sekitar setiap 100 ms. CPU adalah estimasi selisih waktu pengguna dan kernel dibagi durasi ulangan, dengan 100% setara satu core. CPU PostgreSQL mencakup worker yang sudah selesai melalui penghitung proses induk. Pencuplikan proses singkat dapat menghasilkan selisih kecil.

Pengukuran awal PostgreSQL diulang setelah memperbaiki penghitung worker. PocketBase memakai putaran pertama karena SQLite berjalan di dalam proses. Hasil tidak mengukur ketahanan jangka panjang atau performa disk. Dalam pengujian singkat ini RSS PocketBase meningkat antarulangan sehingga diperlukan uji durasi panjang untuk menilai titik stabilnya.

## Mengulang

Dari root proyek jalankan `sh benchmarks/pi/build.sh` pada host dengan Go, Git, tar dan Python 3. Skrip memakai snapshot di research/staticbackendhq dan research/pocketbase-active yang dijelaskan dalam [audit](../../docs/phase-0/README.md). Hasilnya berupa direktori sementara berisi slb, sb, pb, load dan run.py. Salin kelima berkas ke direktori kosong privat di Pi. Jalankan `python3 run.py slb sb pb` dari sana memakai akun biasa dengan Python 3, SQLite dan PostgreSQL 17 beserta uuid-ossp. Runner membuat lalu membersihkan klaster dan data sementara per server. Untuk uji SSD pilih direktori pada SSD yang dapat ditulisi pengguna.
