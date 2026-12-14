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
