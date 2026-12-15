# Superlightbase 0.9.9 RC · Raspberry Pi 4

[Uji dua jam](results/0.9.9/endurance.md) menyelesaikan 1.040.000 permintaan dan 1.700 pembaruan token. Laju rata-rata termasuk rotasi sesi dan jeda pemeriksaan mencapai 143,28 permintaan/detik.

[Hasil uji singkat dan data pengukuran](results/0.9.9/README.md) mencakup uji bertahap, 50.000 permintaan berkelanjutan, 84 peristiwa Realtime dan pemulihan dengan sesi yang sama. Pada 100 pengguna, uji berkelanjutan mencapai 146,6 permintaan/detik dengan P95 per putaran 1.120–1.178 ms.

Untuk mengulang, siapkan proyek terpisah sesuai bagian [Mengulang pengukuran](#mengulang-pengukuran). Setelah akun siap, jalankan dari direktori sementara yang dicetak prepare.sh, sebelum membersihkan proyek.

```sh
python3 measure.py > ramp.json &&
python3 measure.py --soak > soak.json &&
python3 recovery.py > recovery.json
```

Langkah terakhir menghentikan Core dan PostgreSQL **uji** secara bergantian. Salin ketiga JSON sebelum membersihkan proyek. Jangan salin berkas sesi atau kunci.

---

# Superlightbase 0.9.8 · Pemulihan dan beban berkelanjutan

Pada 15 Desember 2026, proyek Docker terpisah di Raspberry Pi 4 ARM64 menjalankan lima tahap berurutan melalui Caddy HTTPS. Klien Go dan server berada di Pi yang sama. Ada 100 pengguna sintetis, pool 6 koneksi, JWT dan RLS, dengan 20 siklus pemeriksaan identitas dan CRUD per pengguna per tahap. [Hasil beban](results/0.9.8/soak.json) memuat semua 50.000 permintaan dalam 341,77 detik. Klien berhenti jika status HTTP atau isi hasil tidak sesuai.

| Tahap | Permintaan/detik | P95 (ms) |
|---|---:|---:|
| 1 | 146,0 | 1123 |
| 2 | 147,4 | 1133 |
| 3 | 143,5 | 1145 |
| 4 | 147,6 | 1130 |
| 5 | 147,5 | 1133 |

Pengukuran ini memakai kandidat 0.9.8 dengan pemantauan aktif, sebelum perubahan terakhir pada panel Studio dan pemeriksaan direktori Storage. Puncak RSS Core mencapai 40,11 MiB. Uji singkat ini tidak mencakup beban berjam-jam, lalu lintas eksternal, atau unggahan S3.

Pada [uji pemulihan](results/0.9.8/recovery.json) dengan biner akhir, proses Core menerima SIGTERM di dalam container sementara. Docker memulai ulang Core dan permintaan dengan JWT lama berhasil dalam 1,06 detik. Setelah PostgreSQL dihentikan, pemeriksaan dasar dan mendalam sama-sama melaporkan gangguan dalam 8,65 detik. Setelah skrip menyalakan PostgreSQL kembali, kedua pemeriksaan dan sesi lama berhasil dalam 9,98 detik tanpa restart Core tambahan. Ini satu percobaan dengan polling tiap 0,5 detik. Waktu deteksi dipengaruhi jadwal pengambilan sampel. Percobaan ini tidak melibatkan reboot perangkat atau pemadaman listrik.

Untuk mengulang, bangun klien dan ikuti langkah prepare.sh di bagian bawah. Di direktori uji baru, jalankan perintah berikut selagi JWT masih berlaku.

```sh
python3 measure.py --soak > soak.json
python3 recovery.py > recovery.json
```

Skrip recovery.py sengaja menghentikan proses Core dan container database uji secara bergantian. Gunakan hanya pada proyek sementara yang dibuat prepare.sh. Skrip memeriksa nama proyek, label container dan port lokal. Salin kedua JSON sebelum membersihkan proyek.

---

# Superlightbase 0.9.7 · Kinerja API dan pagination

Pengukuran 15 Desember 2026 pada Raspberry Pi 4 ARM64 memakai PostgreSQL 17, Caddy HTTPS, pool 6 koneksi, 100 akun sintetis dan RLS. Klien Go berjalan di Pi yang sama dalam pengujian ini. Perbandingan menggunakan proyek Docker sementara dan versi Core bergantian. Data mentah berada di [results/0.9.7](results/0.9.7/).

## Latensi per permintaan

Dua putaran pendek per versi. Setiap pengguna memeriksa JWT lalu menjalankan CRUD, diulang lima kali. Setiap sel berisi P95 dalam ms dan laju permintaan per detik. Tahap WebSocket terpisah memeriksa 10 dan 32 klien serta penolakan klien ke-33.

| Putaran | 10 pengguna | 50 pengguna | 100 pengguna |
|---|---:|---:|---:|
| 0.9.6 base1 | 134 / 137,1 | 742 / 146,6 | 1532 / 145,7 |
| 0.9.6 base2 | 120 / 143,5 | 753 / 145,5 | 1607 / 146,5 |
| 0.9.7 new1 | 112 / 138,7 | 557 / 146,2 | 1133 / 144,9 |
| 0.9.7 new2 | 112 / 140,2 | 556 / 146,2 | 1114 / 145,6 |

Rerata dua nilai P95 pada 100 pengguna turun sekitar 28%, dengan laju permintaan hampir tetap. Ini perbandingan dua putaran singkat. Core membatasi transaksi REST dan kueri Studio yang bersaing untuk pool setelah pemeriksaan identitas dan pembacaan isi permintaan. Pengambilan metadata primary key memakai satu JOIN, urutan filter stabil, limit dan offset memakai parameter SQL. Hak akses dan metadata tetap diperiksa pada setiap transaksi.

Pada new1, akumulasi tunggu pool mencapai 55,7 detik dan antrean Core 1.841,3 detik. Pada base1 tunggu pool mencapai 1.760,5 detik. Hitungan ini menjumlahkan permintaan paralel, termasuk saat Realtime diuji. Sebagian besar penantian berpindah ke Core. P95 yang lebih rendah tidak berarti total waktu tunggu turun. Sampel PostgreSQL saat beban aktif juga menunjukkan WalSync dan penantian lock. Sampel tersebut belum cukup untuk menentukan penyebab setiap galat.

## Pengujian berkelanjutan

Di proyek uji yang disiapkan dengan langkah di bawah, jalankan `python3 measure.py --sustained > long.json` ketika sesi masih aktif. Klien menjalankan 20 siklus per pengguna, 100 pengguna, total 10.000 permintaan. Pengujian berhenti pada galat pertama. Sesudah kegagalan gunakan proyek uji bersih agar baris sisa tidak memengaruhi pemeriksaan RLS.

Dua percobaan 0.9.6 berhenti saat menerima HTTP 503 pada POST dan PATCH. Log database mencatat pembatalan COMMIT. Kedua percobaan tidak menghasilkan distribusi latensi lengkap. Percobaan 0.9.7 dalam long97.json menyelesaikan 10.000 permintaan dalam 69,54 detik pada 143,8 permintaan/detik dengan P95 1.134 ms. Pengulangan dengan biner final (final97.json) menyelesaikan 10.000 permintaan lagi dalam 68,36 detik pada 146,3 permintaan/detik dan P95 1.130 ms. Kedua putaran 0.9.7 lulus seluruh pemeriksaan. Ini belum mengukur stabilitas selama berjam-jam.

## Pagination REST di Mac

Setelah build, jalankan `SLB_TEST_PAGES=1 sh scripts/test-core.sh`. Klaster sementara berisi 100.000 baris berurutan. Skrip pages.py meminta 50 baris yang sama setelah ID 90000, memeriksa semua ID dan menyelang-nyeling urutan pengukuran. Dua putaran pemanasan dikeluarkan. Median 20 pengukuran per metode dalam pages.json mencapai 28,35 ms untuk offset dan 0,38 ms untuk page.after. Besar peningkatan bergantung pada indeks, posisi halaman, filter dan perangkat.

---

# Superlightbase 0.9.6 · Raspberry Pi 4

Pengukuran 14 Desember 2026, Linux ARM64. Klien Go dan tiga container Docker berjalan di Pi yang sama. HTTPS dan WSS melalui Caddy di loopback. Setiap putaran memakai proyek uji terpisah dari layanan utama, dengan 100 akun sintetis yang disiapkan sebelum pengukuran. Data mentah tersedia di folder results.

## JWT dan REST dengan RLS

Setiap pengguna menjalankan lima siklus berurutan. Setiap siklus memeriksa identitas lewat /auth/v1/me, membuat satu catatan, membaca semua catatan yang terlihat, mengubahnya lalu menghapusnya. Klien memeriksa bahwa hanya catatan pemilik yang terlihat. Setiap kolom berisi permintaan per detik dan P95 dalam milidetik, termasuk waktu jaringan lokal. Tiap putaran mencakup 250, 1.250 dan 2.500 permintaan.

| Berkas JSON | Versi | Pool | 10 pengguna | 50 pengguna | 100 pengguna |
|---|---|---:|---:|---:|---:|
| base | 0.9.5 | 10 | 138,9 / 112 | 145,3 / 731 | 146,7 / 1548 |
| base2 | 0.9.5 | 10 | 136,4 / 145 | 146,6 / 711 | 146,3 / 1580 |
| candidate10 | 0.9.6 | 10 | 138,8 / 118 | 145,3 / 733 | 144,9 / 1527 |
| candidate6 | 0.9.6 | 6 | 140,6 / 121 | 144,9 / 730 | 145,0 / 1576 |
| candidate6b | 0.9.6 | 6 | 116,2 / 151 | 146,4 / 703 | 147,6 / 1499 |

Laju sudah mendatar pada 50 pengguna. Menambah pengguna hingga 100 memperpanjang waktu antre. Hasil ini belum menunjukkan kenaikan throughput yang konsisten. Batas 6 pada Compose mengurangi jumlah proses koneksi PostgreSQL dengan laju serupa pada beban tinggi. Pada 6 koneksi ada 7.478 penantian pool per putaran termasuk Realtime, dibanding 6.973 pada 10 koneksi di kandidat yang sama.

## Realtime dan sumber daya

Masing-masing klien menunggu READY, mengukur dari permintaan tulis sampai INSERT dan DELETE diterima, lalu memeriksa isi pesan dan kunci. Koneksi ke-33 ditolak dengan HTTP 503 sesuai batas 32. P95 dua putaran pool 6 mencapai 146–157 ms untuk 10 klien dan 554–610 ms untuk 32 klien. Sampelnya kecil, masing-masing 20 dan 64 kejadian per putaran.

| Container | CPU rata-rata candidate6b | RSS puncak candidate10 | RSS puncak candidate6 | RSS puncak candidate6b |
|---|---:|---:|---:|---:|
| Core | 35,93% | 28,18 MiB | 40,48 MiB | 40,81 MiB |
| PostgreSQL | 33,24% | 337,62 MiB | 239,89 MiB | 258,43 MiB |
| Caddy | 27,74% | 70,95 MiB | 75,02 MiB | 68,18 MiB |

CPU cgroup v2 memakai acuan 100% per inti. Docker Stats menunjukkan 0 B untuk memori. Pengukuran menjumlahkan RSS proses dalam tiap container setiap 200 ms. Memori bersama PostgreSQL dapat terhitung berulang. Puncak tiap container dapat terjadi pada waktu berbeda. Angka ini tidak menunjukkan penghematan RAM fisik total. Durasi sekitar 30 detik per putaran dan klien ikut memakai CPU Pi. Kondisi awal berbeda setelah pendaftaran akun atau restart Core.

## Uji daya tahan dua jam pada Raspberry Pi

Bangun klien Linux ARM64 dan siapkan image Core lokal seperti pada bagian Mengulang pengukuran. Gunakan Docker lokal dengan context default, cgroup v2, Python 3, vcgencmd dan sensor thermal_zone0. Pastikan port loopback 18443 dan 28090 kosong.

```sh
SLB_LOAD_ENDURANCE=1 sh benchmarks/load/prepare.sh
```

Masuk ke direktori sementara yang dicetak pada baris pertama. Setelah 100 akun selesai dibuat, segera jalankan perintah berikut. Gunakan proyek baru untuk setiap percobaan.

```sh
python3 endurance.py
```

Skrip menjalankan putaran 10.000 permintaan HTTPS dengan 100 pengguna. Putaran terakhir diselesaikan meskipun waktu sudah melewati dua jam. Di antara putaran, setelah sedikitnya enam menit, skrip merotasi token seluruh pengguna dan memeriksa ID yang dikembalikan. Waktu total mencakup jeda ini. Setiap putaran menyimpan metrik agregat ke `endurance.jsonl`. Jika proses gagal, berkas hanya memuat putaran yang sudah selesai.

Skrip memeriksa suhu dan indikator daya kira-kira setiap lima detik selama beban. Uji berhenti jika suhu mencapai 80 °C, ada bit pembatasan aktif, sisa ruang /tmp di bawah 128 MiB, atau satu putaran melewati 240 detik. Status dan jumlah restart container diperiksa setelah setiap putaran. Batas ini adalah pilihan pengujian. Pantau juga kapasitas volume Docker di host.

Salin hanya `endurance.jsonl`. Berkas `rotation` dan `sessions` berisi token sementara. Bersihkan proyek dan direktori sesuai langkah di bawah meskipun uji gagal. Jalankan `python3 -B benchmarks/load/test_endurance.py` dari akar repositori untuk menguji pemeriksaan lokal tanpa menghubungi Pi.

## Mengulang pengukuran

Gunakan Linux dengan Docker Compose v2, cgroup v2, Python 3, OpenSSL dan image Core lokal yang sudah dibangun dari versi yang diuji. Dari akar sumber, siapkan klien untuk arsitektur host pengujian dan pastikan port loopback 18443 dan 28090 kosong.

```sh
CGO_ENABLED=0 go build -o bin/slb-load ./benchmarks/load
sh benchmarks/load/prepare.sh
```

Masuk ke direktori /tmp/slb-load.* yang dicetak pada baris pertama. Jalankan segera setelah 100 akun siap agar JWT masih berlaku.

```sh
python3 measure.py > result.json
```

Salin hanya result.json keluar. Pastikan nama proyek sesuai isi berkas project dan diawali slbload sebelum membersihkan. Jalankan dari direktori sementara tersebut.

```sh
case "$PWD" in
  /tmp/slb-load.*)
    project=$(cat project)
    expected="slbload$(basename "$PWD" | cut -d. -f2 | tr A-Z a-z)"
    test "$project" = "$expected" && docker compose -p "$project" down --volumes
    ;;
esac
```

Hapus direktori sementara itu setelah pembersihan berhasil karena berisi sesi dan kunci uji.
