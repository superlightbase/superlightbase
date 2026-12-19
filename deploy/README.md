# Superlightbase 1.1.0 di Docker

Untuk memasang versi ini, gunakan arsip deployment 1.1.0 pada instalasi terpisah. Pastikan versi installer sesuai jika menggunakan instalasi satu perintah. Periksa versi dengan `python3 deploy/verify.py 127.0.0.1 --expected-version 1.1.0`.

Migrasi 00016 dan 00017 mengubah autentikasi Studio. Hentikan semua proses Core lama dan cadangkan PostgreSQL, berkas Storage, konfigurasi serta rahasia sebelum migrasi. Jika sudah ada akun dari migrasi 00016, akun tersebut menjadi Owner dan sesi browser lama berakhir. Jika beralih dari 1.0.0, buat Owner pertama dengan `docker compose exec core slb studio-admin admin@example.com` menggunakan alamat Anda. Untuk kembali ke 1.0.0, pulihkan seluruh cadangan sebelum migrasi beserta versi aplikasi yang sesuai. Prosedur rollback 0.9.9 ↔ 1.0.0 di bawah hanya berlaku untuk pasangan versi tersebut.

Paket ini untuk satu mesin Linux ARM64 atau AMD64. Gunakan Docker Engine dengan Compose v2 yang mendukung `up --wait`, BuildKit untuk build lokal, OpenSSL, Python 3 dan sekitar 2 GB ruang kosong ditambah kapasitas untuk data dan backup. Gunakan direktori khusus dengan izin 0700. Pastikan belum ada proyek Compose bernama `superlightbase` pada host untuk instalasi pertama.

## Installer untuk host baru

Lihat [instalasi satu perintah](https://github.com/superlightbase/superlightbase/blob/main/README.id.md#instalasi-linux-satu-perintah). Untuk meninjau skrip dan memeriksa host tanpa membuat proyek, unduh ke direktori kosong lalu jalankan pemeriksaan berikut.

```sh
curl -qfsSL https://raw.githubusercontent.com/superlightbase/superlightbase/main/scripts/install.py -o install.py
python3 -I install.py --check
```

Untuk instalasi kedua, gunakan nama proyek unik, direktori baru dan port berbeda. Contoh berikut menyimpan pengaturan di compose.yaml. Pertahankan nama proyek, port serta nama image khusus jika melakukan upgrade manual.

```sh
python3 -I install.py --project slb-demo --dir "$HOME/slb-demo" --https-port 28443 --studio-port 28090
```

## Image Core dari GitHub Container Registry

Untuk instalasi baru tanpa build lokal, gunakan `python3 -I install.py --ghcr`. Installer tetap mengunduh arsip yang diverifikasi untuk konfigurasi Compose, PostgreSQL, gateway dan skrip pemeriksaan. Opsi ini memasang image berdasarkan digest indeks Linux ARM64 dan AMD64. Tinjau kembali digest dan konfigurasi Compose saat upgrade.

Untuk memeriksa image secara terpisah, jalankan perintah berikut tanpa login.

```sh
docker pull ghcr.io/superlightbase/core:1.1.0
docker run --rm --network none ghcr.io/superlightbase/core:1.1.0 --version
```

Tag `latest` dapat berubah. Image Core memerlukan PostgreSQL, konfigurasi dan volume yang disiapkan oleh Compose untuk menjalankan server.

## Instalasi manual

Dari checkout sumber, jalankan `sh scripts/build-core.sh` untuk membangun dua biner sebelum menyalin paket ke server. Arsip rilis sudah berisi keduanya. Jalankan semua perintah dari direktori yang berisi `compose.yaml`. Dockerfile memilih biner melalui TARGETARCH. Image PostgreSQL dan Caddy dikunci dengan digest indeks multiarsitektur.

```sh
sh deploy/up.sh
docker compose ps
python3 deploy/verify.py 127.0.0.1
curl --cacert deploy/ca.crt https://127.0.0.1:8443/health
```

Secara bawaan HTTPS dan Studio hanya menerima koneksi dari host. Untuk LAN, buat atau sesuaikan `.env` di samping compose.yaml sebelum menjalankan up.sh. Ganti 192.0.2.10, alamat contoh di bawah, dengan alamat LAN perangkat Anda.

```dotenv
SLB_HOST=192.0.2.10
SLB_BIND=192.0.2.10
```

Gunakan alamat tersebut untuk `python3 deploy/verify.py 192.0.2.10`. Pengujian mengharapkan nama tabel `slb_deploy_probe` belum digunakan. Jangan ubah alamat IP di sertifikat tanpa membuat ulang gateway dan Core. Jika Caddyfile berubah, jalankan `docker compose restart gateway` lalu periksa kedua layanan.

## Akses dan TLS

Caddy memakai CA internal. Unduh hanya sertifikat publik `deploy/ca.crt` melalui SSH tepercaya, cocokkan sidik SHA-256 dan arahkan klien ke berkas tersebut. Hindari mematikan verifikasi TLS. Arsip instalasi tidak menyertakan sertifikat atau kunci situs. Untuk akses internet diperlukan penyiapan domain, sertifikat yang dipercaya klien dan kebijakan jaringan terpisah. Jangan meneruskan port Studio ke internet.

```sh
scp pi@192.0.2.10:/home/pi/superlightbase/deploy/ca.crt ./pi-ca.crt
openssl x509 -in pi-ca.crt -noout -fingerprint -sha256
curl --cacert pi-ca.crt https://192.0.2.10:8443/health
ssh -NT -o ExitOnForwardFailure=yes -L 127.0.0.1:18090:127.0.0.1:18090 pi@192.0.2.10
```

Buka Studio pada http://127.0.0.1:18090 selama terowongan aktif. Untuk image dengan migrasi 00016, buat akun sekali melalui `docker compose exec core slb studio-admin admin@example.com` di direktori instalasi. Ganti alamat contoh dan masukkan kata sandi saat diminta. Rilis 1.0.0 masih memakai `docker compose exec -T core slb admin-token`.

- Gateway meneruskan HTTPS untuk `/health`, `/auth/v1/*`, `/rest/v1/*`, `/storage/v1/*` dan `/realtime/v1`. Studio, metrik, dan `/agent/v1/*` hanya melalui loopback host. Port Core 8090 tetap pada loopback dalam namespace gateway. Jangan menghubungkan container yang tidak dipercaya ke jaringan proyek.
- PostgreSQL 17 tidak membuka TCP. Core mengakses soket Unix bersama memakai role pemilik database tanpa SUPERUSER, CREATEDB atau CREATEROLE. Pemulihan Studio yang membuat database baru membutuhkan operator PostgreSQL dengan hak tambahan. Verifikasi arsip tersedia dengan konfigurasi bawaan.
- `sh deploy/up.sh` memeriksa checksum, membuat rahasia pada instalasi pertama, menjalankan Compose, menunggu layanan siap dan memberikan akses skema kepada dua role API terbatas. Tidak ada tabel aplikasi atau akun contoh. Jangan mengganti tahap ini dengan `docker compose up` pada instalasi baru.
- File `deploy/secrets/api_key`, `owner_password` dan `postgres_password` harus tetap di dalam direktori privat `deploy/secrets` (0700). File dibuat 0444 agar bind mount Compose dapat dibaca oleh UID non-root. Jangan menyalinnya ke direktori bersama, image, repositori atau log. Simpan salinan terenkripsi terpisah. Untuk mengganti password database, sinkronkan password role PostgreSQL dengan file rahasia yang sesuai pada jendela pemeliharaan. Penggantian file saja tidak mengganti password pada volume lama.
- Gunakan `SLB_API_KEY_FILE` dan `SLB_DATABASE_PASSWORD_FILE` untuk memasok satu baris rahasia per berkas. Jangan mengatur kunci langsung bersamaan dengan versi berkas. URL database harus memuat pengguna dan tidak memuat password jika memakai berkas.
- Volume `database` menyimpan PostgreSQL, `storage` memuat Storage lokal dan backup terenkripsi termasuk `backup.key`, serta `certificates` menyimpan CA privat Caddy. Simpan backup dan kunci di lokasi terpisah. Jangan menjalankan `docker compose down -v` untuk pembaruan. Backup lokal saja tidak melindungi dari kerusakan media.

## Operasi dan pengukuran

```sh
docker compose ps
docker compose exec -T core slb healthcheck
docker compose logs --tail 30 core
docker compose exec -T core grep -E 'VmRSS|VmHWM' /proc/1/status
```

Ketiga layanan menggunakan `restart: unless-stopped` saat proses berhenti. Status unhealthy sendiri tidak memicu restart. Untuk memperbarui instalasi, buat dan verifikasi backup, pertahankan `.env`, `deploy/secrets` dan volume, lalu jalankan ulang `sh deploy/up.sh` dari rilis baru di lokasi yang sama. Validasi dengan verify.py dan tinjau log. Storage memakai backend lokal. Integrasi S3, OAuth, SMTP dan webhook tidak diaktifkan otomatis.

Jalankan pengukuran dari klien dengan terowongan SSH aktif. Gunakan `python3 deploy/benchmark.py 192.0.2.10 --ca pi-ca.crt --workers 4 --requests 500`. Klien memanaskan 10 permintaan, lalu mengukur HTTPS GET /health dengan koneksi persisten. Waktu mencakup jaringan, TLS, Caddy dan ping PostgreSQL. CPU adalah perubahan waktu CPU proses Core dibagi durasi pengujian, dengan 100% setara satu inti. Heap Go berbeda dari RSS proses dan penggunaan RAM seluruh stack. Angka hanya berlaku untuk beban pemeriksaan kesehatan.

## Pemantauan 0.9.6

Docker membatasi pool Core ke 6 koneksi. Atur SLB_MAX_CONNECTIONS di .env (1–100) dan jalankan kembali sh deploy/up.sh untuk menyesuaikannya. Sisakan kapasitas PostgreSQL untuk proses lain. Core di luar Compose tetap memakai 10 secara bawaan. Koneksi menganggur dapat ditutup setelah satu menit.

Buka Metrik melalui Studio lokal atau terowongan SSH. Bandingkan laju permintaan, P95 dan waktu tunggu pool saat beban berubah. CPU 100% berarti satu inti. Heap Go hanya mencakup objek di heap Core. Penghitung kumulatif dan riwayat 15 menit direset saat proses dimulai ulang.

Sejak 0.9.7, /metrics lokal juga melaporkan transaction_queue.waiting, wait_count dan wait_ms untuk transaksi REST dan kueri Studio setelah autentikasi. Bandingkan selisih wait_ms dan db_wait_ms dalam interval yang sama. Keduanya berupa akumulasi waktu tunggu semua permintaan dan dapat melebihi durasi pengamatan.

## Pemulihan layanan

`GET /health` memeriksa PostgreSQL secara langsung dengan batas dua detik. Gateway HTTPS hanya membuka pemeriksaan dasar ini. Docker menjalankan pemeriksaan dasar dan memakai kebijakan restart unless-stopped. Core yang keluar dapat dimulai kembali oleh Docker. Status unhealthy saja tidak memicu restart. Setelah database kembali, Core dapat memakai koneksi baru tanpa restart.

Untuk diagnosis, gunakan Studio → Metrik atau jalankan perintah berikut pada host Docker.

```sh
docker compose ps
docker compose exec -T core slb healthcheck --deep
curl -sS http://127.0.0.1:18090/studio/readiness
```

Pemeriksaan mendalam memakai hasil terakhir. Status ok menghasilkan HTTP 200. Selama startup, gangguan, atau setelah 25 detik tanpa pembaruan, status starting, degraded atau stale menghasilkan HTTP 503. CLI keluar dengan kode gagal untuk status tersebut. Gunakan checked_at dan s3_checked_at untuk menilai umur sampel. Perubahan status dicatat pada log Core. Tidak ada pesan yang dikirim ke layanan luar.

| Komponen | Pemeriksaan | Tindakan |
|---|---|---|
| PostgreSQL | Ping setiap 10 detik | Periksa container db, volume dan soket. Jalankan kembali layanan database jika berhenti. Tunggu sampel baru. |
| Storage lokal | Direktori yang dibuka masih cocok dengan lokasinya, izin akses dan ruang kosong setiap 10 detik | Verifikasi volume asli dan izin. Jika direktori diganti, pastikan volume yang benar sudah terpasang sebelum memulai ulang Core. |
| S3 | HeadBucket saat mulai dan sekitar sekali per menit jika dikonfigurasi | Periksa konektivitas, TLS, bucket dan izin HeadBucket. Penyedia dapat mengenakan biaya permintaan. S3 nonaktif tidak menandakan gangguan. |

Pemeriksaan direktori tidak menulis berkas. HeadBucket tidak menguji unggah atau pemulihan. Verifikasi secara berkala dengan data sintetis dan tujuan terpisah. Jika COMMIT dibatalkan atau koneksi terputus saat menulis, periksa keadaan data sebelum mengulang operasi. Pertahankan volume dan rahasia saat memulihkan layanan.

## Upgrade dan rollback 0.9.9 ↔ 1.0.0

Jalankan perintah dari direktori instalasi yang sama dan pertahankan nama proyek Compose. Verifikasi checksum dari sumber tepercaya sebelum ekstraksi. Siapkan backup database dan Storage yang sudah diuji, salinan rahasia di lokasi privat, serta paket versi sebelumnya. Pastikan .env, deploy/secrets, volume, konfigurasi khusus dan nama proyek tercatat. Jangan menghapus volume ketika mengganti versi.

1. Ekstrak paket tujuan ke direktori staging kosong. Tinjau perbedaan compose.yaml, Dockerfile dan deploy/ dengan instalasi aktif. Pertahankan perubahan konfigurasi lokal yang diperlukan.
2. Salin hanya berkas paket tujuan yang sudah ditinjau ke direktori aktif. Untuk 1.0.0 pastikan deploy/preflight.py ikut disalin. Skrip up.sh memeriksa checksum biner dan konfigurasi Compose sebelum membuat rahasia. Jika volume sudah ada tetapi rahasia hilang, pulihkan berkas asli dari backup.
3. Jalankan `sh deploy/up.sh`, kemudian `python3 deploy/verify.py 127.0.0.1 --expected-version 1.0.0`. Ganti alamat sesuai SLB_HOST. Periksa data contoh milik pengguna dan status Storage dari Studio.
4. Jika perlu kembali ke 0.9.9, ulangi dengan paket asli 0.9.9 dan konfigurasi lama. Jalankan `python3 deploy/verify.py 127.0.0.1 --expected-version 0.9.9`. Pastikan output bertuliskan 0.9.9. Simpan log dan verifikasi sesi serta data sebelum membuka kembali akses.

Prosedur ini khusus pasangan versi di atas dengan migrasi identik. Jika versi lain mengubah skema, uji kompatibilitas dan pemulihan data di lingkungan terpisah dahulu. Skrip pemeriksaan awal tidak mendeteksi semua ketidaksesuaian isi kredensial dan bukan pengganti backup.
