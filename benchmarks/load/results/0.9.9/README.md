# Superlightbase 0.9.9 RC · Uji Raspberry Pi 4

Pada 15 Desember 2026, Core ARM64 dari commit `dec4084` diuji dalam proyek Docker terpisah. SHA-256 biner di container cocok dengan hasil build lokal. Klien Go, Caddy HTTPS, PostgreSQL 17 dan Core berjalan pada Pi yang sama. Pool dibatasi enam koneksi. [Data bertahap](ramp.json) memisahkan 4.000 permintaan HTTP dari 84 peristiwa WebSocket. Koneksi WebSocket ke-33 ditolak dengan HTTP 503 sesuai batas 32 klien.

[Uji berkelanjutan](soak.json) menyelesaikan 50.000 permintaan dalam 341,18 detik dengan rata-rata 146,6 permintaan/detik. Setiap putaran menguji 100 pengguna sintetis, masing-masing 20 siklus pemeriksaan JWT dan CRUD. Klien memeriksa status HTTP, isi catatan dan isolasi pemilik melalui RLS. Tidak ada kegagalan yang menghentikan pengujian. Kolom P50 dan P95 berlaku per tahap. Latensi Realtime diukur sejak permintaan tulis sampai peristiwa diterima.

| Tahap | Jumlah | HTTP/detik | P50 (ms) | P95 (ms) |
|---|---:|---:|---:|---:|
| HTTP · 10 pengguna | 250 | 129,6 | 84,3 | 133,8 |
| HTTP · 50 pengguna | 1250 | 146,8 | 340,9 | 556,4 |
| HTTP · 100 pengguna | 2500 | 145,8 | 692,1 | 1122,8 |
| Realtime · 10 klien | 20 | — | 93,1 | 138,2 |
| Realtime · 32 klien | 64 | — | 303,4 | 445,9 |
| Putaran 1 | 10000 | 147,0 | 746,2 | 1120,2 |
| Putaran 2 | 10000 | 147,5 | 741,8 | 1123,8 |
| Putaran 3 | 10000 | 144,0 | 749,5 | 1178,2 |
| Putaran 4 | 10000 | 147,4 | 735,9 | 1133,0 |
| Putaran 5 | 10000 | 147,2 | 755,5 | 1122,5 |

Sebagai pembanding, uji 0.9.8 mencatat 146,3 permintaan/detik. Puncak RSS proses Core selama uji berkelanjutan kali ini 43,29 MiB, dengan nilai awal 27,25 MiB setelah uji bertahap. Urutan beban dan keadaan awal memori memengaruhi perbandingan. [Sampel perangkat](samples.json) berisi detik sejak awal, suhu dalam °C dan status get_throttled. Suhu maksimum teramati 75,5 °C. Bit riwayat sudah aktif sebelum pengujian. Tidak ada bit pembatasan aktif pada sampel yang diambil.

## Pemulihan

[Hasil uji gangguan](recovery.json) menunjukkan Core kembali siap dengan sesi lama dalam 1,16 detik setelah SIGTERM. Setelah PostgreSQL berhenti, kedua pemeriksaan mendeteksi gangguan dalam 8,66 detik. Setelah perintah start, layanan kembali siap dalam 10,04 detik tanpa restart tambahan Core. Pengukuran ini memakai polling 0,5 detik dan satu kali simulasi.

## Batas pengukuran

Pengujian berlangsung beberapa menit. Hasil ini belum mencakup beban berjam-jam, lalu lintas internet, S3, atau pemadaman listrik. Untuk mengulang, ikuti [panduan uji](../../README.md), lalu jalankan measure.py, measure.py --soak dan recovery.py secara berurutan. Sampel suhu diambil terpisah setiap sekitar lima detik selama beban.
