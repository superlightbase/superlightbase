# Uji daya tahan Superlightbase 0.9.9 RC

Raspberry Pi 4 ARM64, 15 Desember 2026 · Core `dec4084` · PostgreSQL 17 · Caddy HTTPS · enam koneksi database. Klien Go dan server berbagi perangkat. SHA-256 biner Core cocok dengan hasil build lokal.

**1.040.000 permintaan JWT dan CRUD dalam 2,02 jam**, rata-rata 143,28 permintaan/detik termasuk jeda dan rotasi sesi. Selama fase beban saja, rata-rata mencapai 146,77 permintaan/detik. Setiap putaran menjalankan 20 siklus untuk masing-masing dari 100 pengguna sintetis. Klien memeriksa status HTTP, isi baris dan identitas pemilik. Semua 104 putaran selesai. Tidak ada restart yang terdeteksi pada pemeriksaan setiap akhir putaran.

Di luar hitungan tersebut, pengujian melakukan 1.700 pembaruan token dalam 17 gelombang. Identitas pengguna tetap sama setelah rotasi. P95 per putaran berkisar 1.101,32–1.150,44 ms. Median P95 per putaran adalah 1.122,32 ms. Data agregat tidak cukup untuk menghitung P95 gabungan.

| Putaran | HTTP/detik saat beban | Median P95 (ms) | P95 terburuk (ms) | RSS puncak Core (MiB) | Suhu puncak (°C) |
|---|---:|---:|---:|---:|---:|
| 1–15 | 146,67 | 1.121,69 | 1.134,38 | 74,35 | 76,44 |
| 16–30 | 146,78 | 1.122,09 | 1.144,34 | 43,57 | 76,93 |
| 31–45 | 146,82 | 1.120,84 | 1.144,66 | 43,52 | 76,44 |
| 46–60 | 146,71 | 1.122,55 | 1.144,29 | 43,66 | 78,39 |
| 61–75 | 146,94 | 1.122,92 | 1.142,79 | 43,93 | 77,91 |
| 76–90 | 146,63 | 1.131,38 | 1.150,44 | 43,53 | 77,42 |
| 91–104 | 146,84 | 1.122,46 | 1.143,88 | 43,71 | 76,93 |

Suhu tertinggi yang tercatat 78,39 °C. Pemeriksaan selama beban dilakukan sekitar setiap lima detik. Tidak ada sampel yang memicu penghentian karena suhu atau pembatasan daya. Puncak RSS Core mencapai 74,35 MiB. RSS adalah jumlah memori residen proses, bukan jumlah memori fisik unik.

## Kompatibilitas paket

Proyek Docker sementara terpisah memverifikasi instalasi bersih 0.9.9 dan urutan 0.9.8 → 0.9.9 → 0.9.8 → 0.9.9. Catatan privat, sesi, kunci aplikasi dan sertifikat CA tetap sama. Pemeriksaan awal menolak volume persisten yang kehilangan direktori rahasia. Simulasi ini hanya berlaku untuk pasangan versi tersebut.

## Batas pengujian

Beban berasal dari loopback dan memakai tabel catatan kecil dengan RLS. Hasil tidak mengukur koneksi internet, S3, atau WebSocket berkelanjutan. Hasil dua jam tidak membuktikan stabilitas berhari-hari. [Data agregat](endurance.jsonl) menyimpan satu objek JSON per putaran.
