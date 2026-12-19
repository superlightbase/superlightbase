# Superlightbase

[English](README.md) · Bahasa Indonesia · [Dokumentasi](https://superlightbase.github.io/id/docs/)

Untuk contoh Raspberry Pi, ganti alamat dokumentasi 192.0.2.10 dengan alamat perangkat Anda. Sebelum menjalankan studio-emulator.py, gunakan argumen --host atau atur variabel lingkungan SLB_EMULATOR_HOST.

## Instalasi Linux satu perintah

Untuk instalasi baru di Linux ARM64 atau AMD64, termasuk Raspberry Pi OS 64-bit, siapkan Docker Engine, Compose yang mendukung `up --wait-timeout`, Bash, Python 3.9+, curl, OpenSSL, tar dan sha256sum. Sediakan sedikitnya 2 GB ruang kosong di luar kebutuhan data. Jalankan dengan akun yang memiliki akses Docker. [Tinjau skrip](scripts/install.py) sebelum menjalankannya.

Gunakan [image resmi GHCR](https://github.com/orgs/superlightbase/packages/container/package/core) untuk Linux ARM64 dan AMD64. Installer mengunci digest kedua arsitektur. Hilangkan `--ghcr` jika ingin membangun image Core secara lokal dengan BuildKit.

```sh
bash -o pipefail -c 'curl -qfsSL https://raw.githubusercontent.com/superlightbase/superlightbase/main/scripts/install.py | python3 -I - --ghcr'
```

Installer memeriksa SHA-256 arsip dan memasang Core 1.1.0 beserta PostgreSQL di `~/superlightbase`. Akses awal terbatas pada perangkat itu sendiri. Buka [Studio](http://127.0.0.1:18090/) atau gunakan terowongan SSH. API HTTPS memakai port 8443. Dari direktori instalasi, buat Owner pertama dengan `docker compose exec core slb studio-admin admin@example.com`. Ganti alamat contoh dengan email Anda, masukkan kata sandi saat diminta, lalu masuk ke Studio.

Installer menolak direktori dan proyek yang sudah ada. Jika startup gagal setelah ekstraksi, pertahankan direktori dan rahasia lalu periksa `docker compose ps` di sana. Untuk upgrade ikuti [panduan deployment](deploy/README.md).

## Core 1.1.0 dan verifikasi paket

Untuk instalasi baru, lihat [panduan Docker](deploy/README.md). Untuk pengembangan lokal, ikuti [panduan Core](#core-go-110). Core 1.1.0 memakai migrasi 00016 dan 00017. Uji pada instalasi terpisah. Lihat panduan deployment sebelum memigrasikan database. Pemeriksaan awal deployment menolak volume lama tanpa berkas rahasia asli, tautan simbolis kredensial serta port database atau Studio yang terekspos.

Jalankan `sh scripts/release-check.sh` dari checkout bersih dengan Go sesuai go.mod, Node 22.12+, PostgreSQL 17 atau 18 (termasuk initdb di PATH), Python 3, OpenSSL, zip dan shasum. Jalankan sebagai pengguna biasa. Hasilnya berupa direktori baru di bin berisi paket deployment ARM64 dan AMD64, SDK, skill serta SHA256SUMS. Simpan checksum melalui saluran tepercaya. Checksum saja tidak membuktikan identitas penerbit.

Gunakan skrip berikut pada host Linux dengan Docker Compose yang mendukung tag YAML !override, port loopback 38090 dan 38443 kosong, serta paket tepercaya. Simpan arsip resmi 1.0.0 secara terpisah sebelum membangun kandidat. Periksa SHA-256 arsip lama terhadap rilis tepercaya dan sesuaikan lokasinya pada perintah berikut.

```sh
python3 scripts/test-release.py bin/superlightbase-deploy.tar.gz --version 1.1.0 --previous /path/to/superlightbase-deploy-1.0.0.tar.gz
```

Untuk pasangan 1.0.0 dan 1.1.0, skrip menghentikan proyek uji dan mencadangkan volume PostgreSQL, Storage, sertifikat, konfigurasi Caddy dan berkas rahasia sebelum upgrade. Kedua paket memakai PostgreSQL 17. Saat rollback, skrip menghapus volume proyek uji dan memulihkan cadangan tersebut sebelum menjalankan Core 1.0.0. Skrip memeriksa skema Studio, sesi aplikasi, baris dengan RLS, isi berkas, CA dan kunci aplikasi pada setiap tahap. Gunakan hanya untuk data sintetis. Pemulihan mengembalikan kondisi saat pencadangan dan tidak menyertakan perubahan setelahnya. Cadangkan objek S3 secara terpisah jika digunakan.

Tanpa --previous, skrip memeriksa instalasi bersih. Dengan --previous, skrip juga menguji upgrade, rollback dan upgrade ulang di proyek kedua. Skrip membersihkan proyek uji beserta volumenya. Gunakan --check-only untuk memeriksa daftar berkas, versi image dan kedua checksum biner tanpa Docker.

[Workflow GitHub Actions](.github/workflows/release.yml) menjalankan pengujian pada pull request, push ke main, tag v* dan pemicu manual. Job Linux menjalankan instalasi bersih dan menyimpan paket selama 14 hari di luar pull request. Alur ini tidak mengirim paket ke registry atau mengubah server pengguna. Uji rollback dengan paket sebelumnya tetap dijalankan sebelum rilis.

## Skill agen AI Superlightbase

Skill portabel tersedia di [skills/superlightbase](skills/superlightbase/SKILL.md). Untuk instalasi pertama, salin folder superlightbase ke ~/.agents/skills lalu mulai percakapan baru di Codex. Gunakan contoh berikut.

```text
$superlightbase Periksa skema products, lalu buat kueri TypeScript untuk stok di atas nol.
```

Skill mencakup panduan Core, akses data melalui SDK, RLS, autentikasi, Realtime, Storage dan webhook. Jalankan `python3 skills/superlightbase/scripts/inspect_core.py --table products` untuk membaca metadata pada port 8090. Skrip tidak meminta kunci dan tidak mengambil isi tabel. Ganti nama tabel sesuai proyek.

## Database Webhooks

Buka [Webhooks](http://127.0.0.1:8090/#webhooks) setelah masuk ke Studio. Fitur ini bersifat opsional. Masukkan konfigurasi tujuan ke variabel lingkungan SLB_WEBHOOK_TARGETS pada setiap proses Core, kemudian mulai ulang. Contoh struktur berikut menggunakan nilai pengganti. Buat rahasia acak unik per tujuan, minimal 32 karakter. Simpan di pengelola rahasia dan siapkan nilai yang sama pada penerima.

```json
{"inventory":{"url":"https://example.com/events","secret":"<ganti dengan rahasia acak 32 byte atau lebih>"}}
```

Studio menampilkan alias tujuan. HTTPS wajib kecuali HTTP ke 127.0.0.1 atau [::1]. Redirect ditolak. Pilih tabel biasa slb_api ber-primary key dengan grant SELECT aplikasi atau pengguna, peristiwa INSERT, UPDATE atau DELETE, dan kolom yang diperlukan. Setiap pasangan tabel dan tujuan hanya memiliki satu webhook. Periksa kebijakan data sebelum mengaktifkannya. Trigger menangkap semua perubahan baris yang berhasil, termasuk baris privat di luar tampilan RLS satu pengguna.

Payload JSON berisi id, table, event, timestamp dan record. INSERT dan UPDATE memuat nilai baru, DELETE memuat nilai lama. Ukuran maksimum 256 KiB. Payload lebih besar tercatat gagal. Entri ditulis dalam transaksi perubahan data. Rollback tidak menghasilkan kiriman. Kesalahan penulisan antrean dapat menggagalkan transaksi. HTTP berjalan setelah commit.

Verifikasi X-SLB-Signature dengan [helper Python](skills/superlightbase/scripts/verify_delivery.py). Hitung HMAC-SHA256 atas X-SLB-Timestamp dalam detik Unix, titik dan byte asli badan HTTP. Format tanda tangan adalah sha256= diikuti hex huruf kecil. Gunakan id dalam payload bertanda tangan untuk deduplikasi persisten. X-SLB-Delivery membawa ID yang sama. Pengiriman bisa berulang dan tidak dijamin berurutan.

- Timeout HTTP lima detik. Status 2xx berhasil. Gangguan jaringan, HTTP 408, 429 dan 5xx dicoba kembali setelah 2, 10, 60 dan 300 detik. Maksimum lima percobaan. Pekerjaan yang terputus bisa diambil lagi setelah 30 detik.
- Jeda menghentikan perekaman baru dan pengambilan antrean. Pengiriman yang sedang berjalan bisa selesai. Menghapus webhook menghapus riwayat dan antreannya. Perubahan URL menahan antrean lama agar tidak dialihkan ke tujuan berbeda. Buat ulang webhook untuk URL baru.
- Studio menampilkan 50 hasil pengiriman terbaru. Payload dibuang setelah status final. Pembersihan berkala menghapus riwayat final setelah tujuh hari dan antrean terlantar setelah 30 hari. Backup bawaan mengecualikan konfigurasi dan antrean webhook. Daftarkan ulang setelah restore.
- Setelah build, jalankan `python3 scripts/test-webhooks.py` dengan PostgreSQL di PATH. Tes memakai dua proses Core, penerima loopback dan klaster sementara.

## SDK JavaScript dan TypeScript 0.8.3

Pasang [@superlightbase/sdk](https://www.npmjs.com/package/@superlightbase/sdk) dari direktori aplikasi Anda.

```sh
npm install @superlightbase/sdk
```

[Panduan SDK](packages/sdk/README.md) mencakup Database, RPC, Auth, Storage dan Realtime. Paket ESM berjalan di Node.js 22.12+ dan browser modern. Simpan API key di server.

Gunakan `client.auth.manageSession(session)` untuk rotasi JWT otomatis dan `onAuthStateChange`. Penyimpanan sesi bersifat opsional. Untuk pemulihan data gunakan `subscribe({reconnect:true, snapshot:true})` dan tangani event SNAPSHOT. Core 0.8.2 menerima `snapshot: true` di pesan awal Realtime dan menyertakan records pada READY sesuai RLS dalam transaksi yang sama. Klien lama tetap menerima format sebelumnya.

Untuk membangun paket dan menguji SDK dengan dua proses Core, siapkan binary Core sesuai langkah di bawah lalu jalankan dari root proyek.

```sh
(cd packages/sdk && npm ci && npm test && npm pack)
SLB_TEST_SDK=1 sh scripts/test-core.sh
```

Untuk pengujian S3 dengan emulator Raspberry Pi, gunakan `SLB_TEST_SDK=1 python3 scripts/studio-emulator.py --test`.

## Developer Center 0.9.0

Buka [Developer Center](http://127.0.0.1:8090/#developer) di Studio. Pilih tabel, kolom pengurutan dan jumlah baris. Salin contoh JavaScript atau TypeScript ke aplikasi Node.js dengan SDK lokal. Siapkan SLB_API_KEY di server atau SLB_ACCESS_TOKEN untuk tabel khusus pengguna. Contoh TypeScript memerlukan deklarasi Node.js untuk process.env.

Tab **Tipe skema** menghasilkan tipe baris untuk semua tabel API yang terlihat di Studio. Kolom nullable menyertakan null. Generator memakai unknown untuk tipe khusus dan JSON. Periksa tipe array multidimensi secara manual dan perhatikan batas presisi number untuk bigint dan numeric.

API Playground menjalankan GET ke Core yang sama. Masukkan kredensial setiap kali menjalankan kueri. Hasil dapat memuat data pribadi. Klik **Bersihkan** untuk menghapusnya dari layar. Kuota API dan aturan RLS tetap berlaku.

## Agen AI 0.9.3

Buka [Agen AI](http://127.0.0.1:8090/#agents) setelah masuk ke Studio.

1. Pilih **Buat agen**, masukkan nama, pilih 1–8 tabel dan 1–40 kolom per tabel. Tabel harus memiliki primary key dan izin SELECT eksplisit untuk `slb_api_user`. Agen memakai peran aplikasi tanpa identitas pengguna. Pastikan kebijakan RLS untuk peran ini sesuai. Gunakan JWT pengguna untuk tabel pribadi.
2. Pilih masa berlaku 1–365 hari (bawaan 30 hari) dan kuota bersama 1–600 permintaan per menit untuk semua tabel agen. Kuota memakai jendela tetap 60 detik per token, dibagi antarproses Core melalui PostgreSQL. Permintaan dengan cakupan yang salah ikut dihitung. Batas setiap kueri 25 baris dan offset 10000. Filter hanya mendukung kesamaan pada kolom yang dipilih.
3. Simpan token saat diterbitkan. Database hanya menyimpan hash SHA-256 token. Gunakan pengelola rahasia untuk menyuntikkan `SLB_MCP_AGENT_TOKEN` atau simpan token sebagai satu baris di berkas privat (0600) di luar repositori dan gunakan `slb mcp --agent-token-file /absolute/path/agent.token`. Pilih satu metode. Jangan menempelkan token ke percakapan, perintah terminal atau konfigurasi bersama.
4. Di **Koneksi MCP**, pilih Codex, Claude Code atau Cursor. Sesuaikan jalur biner dan berkas token lalu gabungkan contoh ke konfigurasi klien. Jika server `superlightbase` sudah ada, perbarui entri yang sama. Mulai ulang klien. Coba `query_records` dengan `{"table":"products","limit":5}` jika products diizinkan.
5. Periksa **Aktivitas baca** dan pilih **Muat ulang**. Studio menampilkan 100 permintaan data terbaru dari token yang dikenali, termasuk yang ditolak. Grafik merangkum jam berjalan dan 23 jam sebelumnya, termasuk permintaan di luar 100 entri terakhir. Filter agen berlaku pada grafik dan riwayat.
6. **Ubah kuota** langsung berlaku tanpa mengatur ulang penggunaan. **Rotasi token** membatalkan token lama seketika dan menerbitkan pengganti dengan cakupan sama. Simpan token baru dan mulai ulang klien. Rotasi dapat memperbarui token kedaluwarsa. Pencabutan permanen. Untuk mengganti izin, buat agen pengganti lalu cabut yang lama. Token yang dimigrasikan dari 0.9.2 tetap tanpa batas waktu sampai dirotasi atau dicabut.
7. **Retensi log** berlaku untuk seluruh agen. Bawaan 0 menonaktifkan penghapusan. Nilai 1–3650 menyimpan log PostgreSQL selama jumlah hari itu. Core memeriksa saat mulai dan setiap menit, menghapus hingga 5000 entri lama per batch. Penghapusan permanen. Log lokal stdio terpisah.

Preset mengubah pilihan kolom pada tabel yang sedang dibuka dan kuota bersama. Developer memilih kunci utama serta kolom `name` dan `title` (60/menit). Data analyst memilih kolom angka dan tanggal/waktu selain kunci utama (30/menit). Monitoring memilih `status`, `created_at` dan `updated_at` (12/menit). Jika tidak ada kolom cocok, pilih secara manual. Tinjau semua pilihan sebelum menerbitkan token.

API admin di `/studio/admin/agents` menerima POST dengan `{"name":"Catalog","days":30,"rpm":30,"scopes":[{"source":"products","fields":["name","stock"]},{"source":"categories","fields":["name"]}]}`. Bentuk satu tabel lama masih diterima. Gunakan GET untuk membaca daftar, versi token (`generation`), agregat dan riwayat. Gunakan POST ke `/{id}/quota` dengan `rpm`, `/{id}/rotate` dengan `generation` terkini dan `days`, atau `/retention` dengan `days`. DELETE `/{id}` mencabut akses.

Mode terkelola menggunakan GET `/agent/v1/{table}`. Core menyaring kolom di SQL dan memeriksa izin serta kuota setiap permintaan. Mode ini mengabaikan `--allow` dan kredensial lama. Akses katalog admin dinonaktifkan. Pemeriksaan kesehatan dan skema API tetap tersedia seperti sebelumnya. Konfigurasi v0.9.1 tanpa token agen tetap didukung.


## MCP Server 0.9.1 (mode klasik)

Jalankan Core lokal seperti biasa. Dari direktori proyek, daftarkan proses stdio untuk Codex satu kali dengan perintah berikut.

```sh
codex mcp add superlightbase -- "$PWD/bin/slb" mcp --port 8090
codex mcp get superlightbase
```

Buka sesi baru dan coba `$superlightbase Periksa kesehatan Core dan jelaskan kolom products lewat MCP.` Proses MCP hanya melakukan GET ke 127.0.0.1, tidak mengikuti redirect dan tidak membaca slb.json. Tidak ada port MCP tambahan. Hapus pendaftaran dengan `codex mcp remove superlightbase`.

| Alat | Akses |
| --- | --- |
| `get_health` | Status, versi dan jenis database |
| `list_tables` | Nama tabel API dan status RLS |
| `describe_table` | Skema satu tabel API, misalnya `{"table":"products"}` |
| `query_records` | Memerlukan `SLB_MCP_ACCESS_TOKEN` dan `--allow` |
| `list_buckets` | Nama dan mode akses dengan `SLB_MCP_ADMIN_TOKEN` |
| `list_webhooks` | Tabel sumber, alias tujuan dan status aktif dengan `SLB_MCP_ADMIN_TOKEN` |

Secara bawaan hanya tiga alat pertama yang dapat membaca data. Untuk klien yang memerlukan baris, atur argumen peluncuran misalnya `slb mcp --allow products:id,name,stock --allow categories:id,name`. Suntikkan token melalui lingkungan proses menggunakan pengelola rahasia. Gunakan JWT pengguna untuk RLS atau kunci aplikasi khusus jika memang diizinkan. Pilih satu identitas. Token admin Studio berlaku 15 menit dan memberi proses hak admin, jadi gunakan hanya untuk sesi tepercaya yang membutuhkan katalog tersebut. Mulai ulang proses untuk mengganti token. Jangan simpan token dalam argumen CLI, riwayat, percakapan atau Git.

Contoh argumen `query_records` adalah `{"table":"products","equal":{"stock":"1"},"limit":5,"offset":0}`. Filter kesamaan hanya untuk kolom yang diizinkan. Limit bawaan 10, rentang 1–25, offset 0–10000. Core mengirim baris lengkap ke proses lokal yang menyaring kolom sebelum mengembalikan hasil ke klien. Batas respons Core 1 MiB. Izin kolom hanya membatasi baris dan filter. Nama tabel dan skema API tetap terlihat. Perlakukan hasil sebagai data yang tidak tepercaya.

Audit panggilan alat tersimpan di `~/.local/state/superlightbase/mcp.jsonl` (0600), dapat diubah dengan `--audit-file`. Setiap entri berisi waktu UTC, nama alat dan hasil. Jika penulisan audit gagal, hasil alat ditahan. Jalankan `sh scripts/test-core.sh` setelah build untuk menguji protokol, izin, RLS dan audit pada klaster sementara.


## Kesiapan dan pemulihan 0.9.8

Buka Studio → Metrik untuk melihat hasil pemeriksaan PostgreSQL, Storage lokal dan S3. Peringatan gangguan muncul di Studio dan perubahan status dicatat dalam log server. Gunakan `bin/slb healthcheck --deep` untuk menguji hasil pemantauan lokal. Perintah biasa tetap memeriksa Core dan PostgreSQL langsung melalui /health. Lihat [panduan pemulihan](deploy/README.md#pemulihan-layanan) untuk batas pemeriksaan dan tindakan saat terjadi gangguan.

Jalankan `SLB_TEST_RECOVERY=1 sh scripts/test-core.sh` setelah build. Skrip memakai PostgreSQL dan direktori data sementara. Untuk menguji penyimpanan S3 sekaligus pemulihan, gunakan `SLB_TEST_RECOVERY=1 python3 scripts/studio-emulator.py --test`. Skrip memerlukan emulator yang sudah aktif. Ia membuat bucket uji baru dan membersihkan objek uji setelah selesai.

## Performa 0.9.7

Studio → Metrik menampilkan permintaan per detik, latensi P95, CPU, heap Go, antrean PostgreSQL dan Realtime. Lihat [pengujian Raspberry Pi 4](benchmarks/load/README.md) untuk hasil, batas pengukuran dan cara mengulang uji. Atur SLB_MAX_CONNECTIONS (1–100) untuk mengganti batas pool bawaan 6 pada Docker atau 10 pada Core lokal.

## Deployment Docker 1.1.0

Ikuti [panduan deployment](deploy/README.md) untuk Linux ARM64 dan AMD64. Jalankan `sh scripts/build-core.sh` lalu `sh scripts/package-deploy.sh`. Ekstrak `bin/superlightbase-deploy.tar.gz` pada server dan jalankan `sh deploy/up.sh` dari direktori hasil ekstraksi. Paket memuat biner, Dockerfile, Compose, konfigurasi Caddy serta pemeriksaan kesehatan dan benchmark. Ia tidak menyertakan database atau rahasia. Secara bawaan HTTPS menggunakan CA internal dan bind loopback. Gunakan `slb healthcheck --port 8090` untuk menguji kesiapan Core lokal.

## Wizard proyek lokal

Untuk build dari source, jalankan `sh scripts/build-core.sh` dari root repositori. Siapkan PostgreSQL lokal yang menerima TCP di `127.0.0.1`. Pengguna PostgreSQL harus bisa masuk ke database `postgres` dan memiliki izin `CREATEDB`.

```sh
slb="$PWD/bin/slb"
mkdir -m 700 ../studio-project && cd ../studio-project && "$slb" setup
```

Buka tautan privat yang dicetak di terminal dalam 15 menit. Pilih nama proyek dan database baru, uji koneksi PostgreSQL, buat Owner lalu tinjau pengaturan. Nama database harus diawali huruf kecil dan hanya berisi a–z, angka dan garis bawah. Gunakan `setup --port 8091` jika 8090 sudah dipakai. Port PostgreSQL diisi terpisah di formulir.

**Buat proyek** membuat database, menyimpan `slb.json` privat, menerapkan migrasi dan menjalankan Core. Konfigurasi berisi kunci API dan kata sandi PostgreSQL jika diisi. Jangan bagikan berkas atau tautannya. Pengaturan ini memakai storage lokal. Aktivasi role REST lintas database tetap terpisah melalui `scripts/enable-api.sql`. Untuk menjalankan ulang, gunakan `"$slb" start` di direktori proyek. Jangan jalankan setup pada proyek yang sudah ada.

Jika penyiapan terputus setelah database dibuat, periksa konfigurasi sebelum mencoba lagi. Jika konfigurasi tersimpan tetapi Owner belum dibuat, jalankan `start` dan gunakan `studio-admin EMAIL` dari terminal kedua. Wizard tidak menghapus database. Uji instalasi dan restart dengan `python3 scripts/test-setup.py` dari root repositori.

## Core Go 1.1.0

Server lokal dengan CLI Cobra, router Chi, pgx dan migrasi Goose. Gunakan database PostgreSQL khusus. Dari root proyek, siapkan sekali dengan Go 1.27.5, Node.js 22.12+ dengan npm untuk build Studio dan PostgreSQL aktif.

```sh
sh scripts/build-core.sh
createdb -h 127.0.0.1 superlightbase_core
./bin/slb init
```

Jalankan `./bin/slb start` dari direktori yang memuat `slb.json`. Gunakan `--config lokasi.json` untuk berkas lain. Perintah init membuat konfigurasi privat dan menolak penimpaan. Nilai awal mencakup port 8090, max_connections 10 dan database_url PostgreSQL lokal. Variabel SLB_DATABASE_URL dan SLB_PORT mengesampingkan nilai berkas. Simpan kredensial di lingkungan proses. Prototipe Node juga membaca SLB_DATABASE_URL, jadi atur per proses jika menjalankan keduanya.

Saat start, Core mengunci migrasi, mencatat versi di public.slb_migrations dan membuat skema slb. Akun perlu hak membuat skema dan tabel. Server hanya menerima koneksi dari 127.0.0.1. Periksa status melalui `curl http://127.0.0.1:8090/health` (200 siap, 503 jika PostgreSQL terputus). `/metrics` memberi JSON berisi heap Go dalam byte, CPU kumulatif dalam detik, goroutine dan statistik pool. Log JSON dikirim ke stderr. Ctrl+C atau SIGTERM memberi waktu hingga delapan detik untuk menuntaskan permintaan.

Build menghasilkan CLI lokal dan dua executable Linux (ARM64 dan AMD64) beserta SHA256SUMS di bin/. Jalankan `sh scripts/test-core.sh` untuk uji integrasi dengan klaster sementara, menggunakan Go, Python 3, curl, ps dan alat PostgreSQL dalam PATH. Untuk mesin tanpa Go, kompilasi klien uji dari ./scripts/realtime untuk platform tujuan dan berikan jalur executable sebagai argumen kedua sesudah jalur Core. Kode CLI ada di cmd/slb, konfigurasi dan server di internal/, SQL tertanam di migrations/. Uji [POS](benchmarks/pos/README.md) dan [performa Pi](benchmarks/pi/README.md) memakai prototipe eksperimen terpisah.

### Superlightbase Studio

Setelah Core aktif, buka [Studio](http://127.0.0.1:8090/) di port yang dikonfigurasi. Tekan ⌘K atau Ctrl+K untuk mencari halaman dan tabel sesuai hak akses. Pilih hasil dengan tombol panah, tekan Enter untuk membuka atau Esc untuk menutup pencarian.

Di desktop, ciutkan panel samping untuk memperluas ruang kerja. Di ponsel, gunakan navigasi bawah dan menu untuk membuka halaman lainnya. Di Pengaturan, pilih tema terang, gelap, atau mengikuti sistem. Browser menyimpan pilihan tema dan bahasa.

- Ringkasan dan grafik memerlukan sesi admin. Katalog kolom API untuk MCP tetap tersedia secara lokal di /studio/catalog tanpa data baris. Endpoint /studio/overview menampilkan nama dan ukuran database, versi, jumlah akun dan sesi, serta metadata kolom dan RLS tabel API dengan hak SELECT eksplisit. Jaga agar Core hanya diakses di komputer tepercaya. Jangan teruskan port ini ke jaringan publik.
- Grafik Ringkasan menampilkan permintaan per detik, latensi P95, persentase HTTP 5xx, penggunaan CPU Core, atau heap Go. Fokuskan grafik dan gunakan panah kiri atau kanan untuk memeriksa tiap sampel. Endpoint /studio/live menyediakan sampel setiap dua detik dengan riwayat hingga 15 menit. Riwayat berada di memori. CPU di halaman Metrik adalah total waktu CPU sejak Core berjalan.
- Pilih tabel untuk melihat struktur. Gunakan api_key aplikasi atau JWT pengguna sesuai izin REST untuk membaca, menambah, mengubah, dan menghapus baris. Saat menambah, kolom opsional yang kosong menggunakan default database. Saat mengubah, hanya kolom yang berubah dikirim. Gunakan kotak NULL untuk mengosongkan nilai nullable. Primary key, kolom otomatis, JSON dan array tidak dapat diedit. Periksa semua nilai primary key sebelum konfirmasi hapus permanen. Perubahan bersamaan pada kolom yang sama dapat saling menimpa. Klik Kunci atau tinggalkan tabel untuk melepas kredensial.
- Sumber React dan Vite berada di apps/studio. Skrip build menjalankan npm ci dan npm run build di sana sebelum Go menyematkan internal/server/dist. Jalankan skrip build setelah mengubah UI. Executable dapat dijalankan tanpa Node.js dan tanpa CDN. Build Go langsung dari checkout baru tanpa build frontend hanya menyediakan API.

### Realtime

Buka [Realtime Inspector](http://127.0.0.1:8090/#realtime) di Studio. Pilih satu tabel `slb_api` dengan primary key dan hak SELECT eksplisit. Masukkan kunci aplikasi atau JWT pengguna sesuai izin tabel. Token admin ditolak. Setelah status Terhubung, ubah data dari tab lain, REST atau SQL. Klik event untuk melihat rinciannya. Jeda tampilan tetap menerima event. Inspector menyimpan 100 event terakhir dalam memori dan membersihkannya saat koneksi berakhir.

WebSocket `/realtime/v1` menggunakan satu tabel per koneksi. Kirim kredensial hanya dalam pesan awal dalam 5 detik, maksimal 4096 byte. Contoh ini dijalankan dari origin Studio dengan token dari aplikasi klien.

```js
function pantau(table, token, onEvent) {
  const url = new URL("/realtime/v1", location.href)
  url.protocol = location.protocol === "https:" ? "wss:" : "ws:"
  const socket = new WebSocket(url)
  socket.onopen = () => socket.send(JSON.stringify({table, token}))
  socket.onmessage = ({data}) => onEvent(JSON.parse(data))
  return socket
}
```

- `READY` berisi table dan visible (jumlah baris terlihat) sebagai titik awal. Ambil isi awal dengan REST bila diperlukan. Setelah itu, `INSERT` dan `UPDATE` berisi key dan record terbaru. `DELETE` hanya memuat key yang sebelumnya terlihat. Perubahan primary key bisa menghasilkan pasangan INSERT dan DELETE.
- Core membandingkan hasil SELECT saat menerima notifikasi PostgreSQL dan tiap 3 detik untuk memeriksa ulang izin serta perubahan yang terlewat. Keduanya memakai role dan identitas transaksi REST. Perubahan cakupan RLS juga bisa mengakibatkan INSERT atau DELETE. Event menunjukkan selisih antarpembacaan. Perubahan cepat dapat tergabung atau hilang. Urutan commit dan pemutaran ulang tidak tersedia. Setelah koneksi terputus, sambungkan kembali dan muat ulang data dengan REST.
- Setiap koneksi menghitung satu permintaan untuk kuota API key. Core memeriksa ulang kunci atau sesi pada setiap siklus. Kode penutupan 4401 menandakan kredensial tidak berlaku, 4403 tabel tidak tersedia, 4409 ukuran melampaui batas, 4429 kuota habis dan 1011 gangguan layanan.
- Maksimal 32 koneksi per proses. Per langganan, batasnya 500 baris yang terlihat, 128 KiB JSON per baris dan 2 MiB total. Gunakan untuk tabel kecil. Beban SELECT meningkat seiring jumlah pelanggan dan ukuran data. `GET /metrics` memuat realtime.subscriptions, realtime.events dan realtime.limit per proses.

#### Notifikasi PostgreSQL

Setiap proses Core membuka satu koneksi PostgreSQL khusus di luar pool max_connections untuk `LISTEN slb_realtime_v1`. Gunakan koneksi langsung atau pooler dengan sesi tetap. Dalam mode **LISTEN / NOTIFY**, trigger AFTER STATEMENT mengirim nama tabel setelah transaksi INSERT, UPDATE, DELETE atau TRUNCATE berhasil commit. Nama tersebut terlihat oleh listener lain di database yang sama. Isi baris dan token tidak dikirim melalui kanal ini. Core menggabungkan sinyal selama sekitar 20 ms dan membaca ulang data untuk setiap langganan terkait. Notifikasi saja tidak memberi akses ke baris. Perubahan kebijakan RLS, akses ke partisi secara langsung atau perubahan pada tabel lain yang memengaruhi kebijakan dapat menunggu pemeriksaan berkala.

Migrasi 00008 memasang trigger pada tabel utama slb_api bernama valid dengan primary key, grant SELECT eksplisit ke role aplikasi atau pengguna dan izin TRIGGER untuk Core. Studio memasangnya saat membuat tabel dengan akses API. Untuk tabel yang dibuat lewat SQL setelah migrasi, jalankan perintah berikut sebagai pemilik yang memiliki hak pada fungsi slb. Ganti products dengan nama tabel.

```sql
SELECT slb.enable_realtime('products');
```

Tanpa trigger aktif atau saat listener terputus, Core beralih ke **Polling** setiap detik. Listener mencoba kembali dengan jeda 1 hingga 30 detik dan menyegarkan semua langganan setelah tersambung. Jika database sendiri tidak tersedia, WebSocket bisa ditutup dengan kode 1011. Klien tetap harus menangani penyambungan ulang. Pesan READY berisi mode `notify` atau `poll`. Tambahkan `status: true` pada pesan awal untuk menerima pesan MODE saat mode berubah, seperti di Inspector.

Metrik realtime mencakup `listening` (koneksi LISTEN proses ini), `notifications` (sinyal diterima), `snapshots` (upaya pembacaan) dan `reconnects` (percobaan sambung ulang). Untuk uji ARM64, kompilasi klien dengan `GOOS=linux GOARCH=arm64 CGO_ENABLED=0 go build -o bin/check-realtime ./scripts/realtime`, kemudian jalankan `sh scripts/test-core.sh bin/slb-linux-arm64 bin/check-realtime` di Pi. Tes memutus listener hanya pada klaster sementara untuk memeriksa pemulihan.

Uji lokal 0.6.1 memakai dua proses Core pada mesin yang sama. Median 12 permintaan dari awal PATCH REST hingga event UPDATE diterima melalui WebSocket proses lain adalah 24,7 ms di Mac dan 29,7 ms di Raspberry Pi 4 ARM64. Nilai maksimum pada Pi 34,3 ms. Dengan 8 langganan pada tabel inventory yang menampilkan satu baris, tercatat 24 pembacaan dalam 10 detik tanpa perubahan di kedua mesin. Sampel Pi mencatat RSS Core 72.152 KiB, heap Go 20,58 MiB dan CPU 0,98% dari satu inti. Angka ini tidak mencakup PostgreSQL atau klien dan tidak menunjukkan kapasitas maksimum.

### Keamanan dan akses

Buka [Keamanan](http://127.0.0.1:8091/#security) setelah masuk ke Studio. Proses Core yang memakai database yang sama berbagi kunci Studio, kuota dan riwayat admin.

- **Kunci API** mendukung nama, batas permintaan, rotasi dan pencabutan. Core hanya menyimpan digest SHA-256 kunci Studio. Nilai aslinya muncul sekali. Simpan di pengelola rahasia dan gunakan melalui `Authorization: Bearer <kunci>` di aplikasi server. Semua kunci aplikasi menjalankan role `slb_api_user` untuk REST dan mengikuti izin Storage yang sama. Nama berbeda tidak memberikan izin berbeda.
- Kunci lama dari konfigurasi tetap aktif tanpa batas per kunci hingga diubah. Rotasi mencabut kunci lama dan membuat pengganti dengan nama serta batas yang sama dalam satu transaksi. Pencabutan dan rotasi membutuhkan konfirmasi ID di Studio dan tidak mengubah `slb.json`. Restart tidak mengaktifkan kembali kunci yang dicabut pada database tersebut. Untuk beralih tanpa jeda, buat kunci terpisah, perbarui klien lalu cabut yang lama. Gunakan kunci Studio langsung dari klien server. Awalan `slb_app_` dan `slb_admin_` dicadangkan sehingga tidak bisa dipakai untuk `SLB_API_KEY` atau `api_key` Core.
- Batas 1–100000 permintaan berlaku pada jendela 60 detik sejak permintaan pertama. Nilai 0 menonaktifkan batas per kunci. Mengubah batas mengatur ulang penghitung. REST, Editor SQL, Storage dan pendaftaran berbagi kuota, termasuk permintaan dengan kunci sah yang gagal saat validasi berikutnya. Respons 429 menyertakan Retry-After untuk kuota ini. Pembatasan autentikasi terpisah tetap berlaku.
- **Kebijakan RLS** menampilkan tabel `slb_api`, status RLS, role, perintah, USING dan WITH CHECK secara baca saja. Tinjau juga GRANT, kepemilikan tabel dan hak role untuk menentukan akses efektif.
- **Aktivitas admin** menampilkan 50 permintaan perubahan terbaru yang lolos autentikasi admin. PostgreSQL menyimpan waktu, pengenal sesi pendek, metode, pola rute dan status HTTP. Riwayat tidak merekam isi permintaan atau kunci asli. Status 202 hanya menyatakan pekerjaan diterima. Pencatatan berlangsung setelah respons dan bisa gagal secara terpisah. Data lama tidak dibersihkan otomatis.
- Backup mengecualikan tabel data kunci aplikasi, termasuk status pencabutan dan kuota. Saat memulai database hasil restore gunakan kunci konfigurasi baru dan terbitkan ulang kunci aplikasi. Hindari memakai kembali konfigurasi yang pernah dicabut.

### Storage

Buka [Storage](http://127.0.0.1:8090/#storage) setelah masuk ke Studio. Buat bucket, unggah file, lalu klik nama file untuk melihat ID, SHA-256 dan izin. Nama bucket diawali huruf kecil, maksimal 63 karakter, dengan huruf kecil, angka, garis bawah atau tanda hubung. Hanya bucket kosong yang dapat dihapus.

Bucket baru bersifat privat. Izin `read` memberi pemegang kunci aplikasi akses daftar dan unduh. Izin `upload` juga mengizinkan unggahan. Tandai file sebagai **Hanya admin** untuk mengecualikannya dari kedua akses aplikasi. Hanya admin yang dapat menghapus dan mengubah izin. Batas tiap file 1 byte hingga 8 MiB. Nama harus unik dalam bucket, maksimal 255 byte UTF-8 tanpa pemisah direktori.

API aplikasi menggunakan `Authorization: Bearer <api_key>`. JWT pengguna tidak berlaku di sini. Pada `/storage/v1/{bucket}/files`, gunakan GET dengan parameter opsional `q` dan `offset` untuk membaca hingga 20 file, GET dengan tambahan `/{id}` untuk mengunduh, atau POST dengan isi file mentah dan nama yang dikodekan sebagai komponen URL di header `X-File-Name`.

```sh
curl -f -H "Authorization: Bearer $SLB_API_KEY" -H 'X-File-Name: laporan%20harian.csv' \
  --data-binary @laporan.csv http://127.0.0.1:8090/storage/v1/laporan/files
```

Metadata tersimpan di skema PostgreSQL `slb_storage`. Isi file berada di `data/core-storage` relatif terhadap direktori konfigurasi. Gunakan `storage_dir` atau variabel prioritas `SLB_STORAGE_DIR` untuk mengubah lokasi. Semua proses Core dengan database yang sama harus memakai direktori yang sama. Memindahkan lokasi memerlukan penyalinan file lama saat Core berhenti.

#### Backup dan pemulihan

Buka [Backup](http://127.0.0.1:8091/#backups) setelah masuk ke Studio. Port 8090 juga mendukung backup lokal jika semua file sumber berada di disk. Gunakan proses yang dapat membaca semua file S3 jika ada. Untuk rilis ini, PostgreSQL harus lokal dan alat `pg_dump` serta `pg_restore` yang sesuai dengan versi server harus tersedia dalam PATH Core. Gunakan akun PostgreSQL yang bisa membaca semua tabel dan melewati RLS untuk dump lengkap.

1. **Buat backup** menyimpan snapshot PostgreSQL format custom dan seluruh file yang tercatat di katalog Storage dalam satu arsip tar terenkripsi age. Core menahan perubahan tabel file saat menyalin data dan memeriksa SHA-256 setiap file. File hilang, rusak, atau sumber S3 yang tidak bisa diakses menggagalkan pembuatan arsip. Konfigurasi server, kunci aplikasi, role global PostgreSQL, token admin, kunci penandatanganan dan sesi pengguna tidak disertakan.
2. Tujuan awal adalah folder lokal `<storage_dir>-backups` (default `data/core-storage-backups`). Pilihan **Lokal + salinan S3** juga mengirim arsip terenkripsi ke `superlightbase/backups/<id>.age` pada bucket fisik aktif. Beri izin PutObject dan GetObject di prefiks ini. Jika transfer gagal, periksa salinan lokal. Simpan file pendamping `.age.s3` agar Studio bisa menemukan salinan S3 meski arsip lokal sudah hilang. Untuk pemulihan setelah kehilangan direktori lokal, unduh arsip .age dari penyedia tepercaya dengan nama aslinya dan letakkan bersama kunci yang cocok di direktori backup.
3. **Simpan salinan backup.key di tempat aman yang terpisah** setelah backup pertama. Kehilangan kunci membuat arsip tidak dapat dipulihkan. Lindungi direktori backup dan volume kerja, termasuk dari pengguna lain. File sementara selama pembuatan dan verifikasi dapat berisi data tanpa enkripsi. Jika Core mati mendadak, periksa sisa direktori .job-* setelah proses benar-benar berhenti.
4. **Verifikasi** membaca arsip lengkap, memeriksa autentikasi enkripsi, struktur tar dan daftar isi pg_restore. Lakukan uji pemulihan berkala untuk memastikan seluruh data dapat digunakan. Hanya pulihkan arsip tepercaya karena PostgreSQL mengeksekusi definisi objek saat restore.
5. **Pulihkan** memerlukan konfirmasi `PULIHKAN`, hak CREATEDB, serta role dan ekstensi yang diperlukan pada klaster yang sama. Core membuat database baru `slb_restore_*` dan folder bernama sama di dalam direktori backup. Semua objek termasuk dari S3 dipulihkan sebagai file lokal dan diperiksa ulang terhadap SHA-256 di katalog. Jika gagal, database baru yang disebutkan di pesan kesalahan perlu diperiksa. Core tidak menghapus database. Database aktif tidak dialihkan. Untuk meninjau hasil, jalankan Core terpisah dengan SLB_DATABASE_URL menuju database baru, SLB_STORAGE_DIR menuju folder hasil, SLB_STORAGE_BACKEND=local, SLB_PORT berbeda dan kunci aplikasi khusus. Periksa izin, data dan file sebelum beralih.

**Atur jadwal** menyimpan waktu harian per port Core menurut jam server. Opsi ini awalnya nonaktif. Core harus aktif pada menit yang dipilih. Jadwal terlewat tidak dijalankan ulang. Pilih satu port saja untuk menghindari duplikasi. Pekerjaan berjalan di latar belakang maksimal 30 menit, satu operasi per database pada satu waktu. Status terakhir berlaku selama proses berjalan. Riwayat arsip dibaca dari disk. Arsip lama tidak dihapus otomatis. Sediakan ruang untuk dump, arsip dan ekstraksi. Salinan pada emulator hanya untuk pengembangan.

#### Storage Provider Manager

Di [Studio dengan S3](http://127.0.0.1:8091/#storage), masuk untuk membuka Storage. Panel menampilkan jumlah file dan ukuran dari seluruh katalog per tujuan, serta ruang tersedia dan kapasitas volume lokal. Penggunaan S3 dihitung dari metadata Core dan tidak mencakup objek lain, versi terdahulu atau kuota akun. Gunakan **Segarkan** untuk memuat ulang statistik. **Uji koneksi** menjalankan HeadBucket dan menampilkan latensi serta waktu pengecekan. Operasi itu memerlukan izin bucket (s3:ListBucket di AWS). Hak tulis dan hapus perlu diuji terpisah.

- Pilih **Unggah file → Tujuan unggahan** untuk memilih lokal atau S3 dalam sesi yang sama. Pilihan ini berlaku untuk unggahan admin. Klien aplikasi tetap mengikuti mode proses. Port 8090 tetap khusus lokal.
- Pilih nama file lokal lalu **Pindahkan ke S3**. Konfirmasikan nama dan bucket fisik. Simpan perubahan izin sebelum memindahkan file. Core memeriksa SHA-256 lokal, menulis objek dengan ID yang sama, mengunduh dan memverifikasi salinan, lalu memperbarui target di PostgreSQL sebelum menghapus sumber. Jika pembersihan gagal, Studio melaporkan salinan lokal yang masih tersisa. Simpan cadangan terpisah sebelum migrasi. Gunakan hanya data uji pada emulator.
- API khusus admin mendukung header `X-Storage-Backend: local` atau `s3` saat unggah, POST `/studio/admin/storage/providers/check` dan POST `/studio/admin/storage/{bucket}/files/{id}/migrate` dengan JSON `{"confirm":"<id>"}`. Migrasi berlaku per file dari lokal ke satu target S3 yang dikonfigurasi di server.

#### S3 dan AWS Emulator

Mode standar tetap lokal. Untuk menguji AWS Emulator di Raspberry Pi dari Mac, pastikan SSH dengan kunci dan host terverifikasi tersedia. Jalankan dari root proyek.

```sh
python3 scripts/studio-emulator.py --test
python3 scripts/studio-emulator.py
```

Opsi `--test` memakai tunnel lokal 19298, PostgreSQL sementara dan bucket acak yang dihapus setelah kosong. Tanpa opsi tersebut, skrip membuka [Studio S3](http://127.0.0.1:8091/#storage) pada port 8091 dengan database proyek yang sama. Perubahan izin dan metadata berlaku juga di port 8090. Masuk dengan akun administrator yang sama. Ctrl+C menutup proses dan tunnel. Jalankan ulang skrip setelah emulator dimulai ulang.

Skrip menggunakan tujuan SSH dari `--host` atau `SLB_EMULATOR_HOST`, tunnel localhost 19297 ke port 9297, profil emulator di `~/.aws/emulator/9297` pada Pi dan AWS CLI di Pi. Kredensial emulator diteruskan dalam lingkungan proses Core dan CA disimpan sementara. Bucket privat `superlightbase-dev` dibuat bila diperlukan. Gunakan data uji saja. Jangan mengandalkan emulator untuk menyimpan file penting setelah kontainer berhenti.

Untuk endpoint lain, siapkan satu bucket privat khusus (3–63 huruf kecil, angka dan tanda hubung) dengan akses PutObject, GetObject dan DeleteObject di `superlightbase/v1/*`. Endpoint harus mendukung HTTPS, path-style, SigV4 dan PUT kondisional dengan If-None-Match. Atur variabel berikut pada proses server sebelum menjalankan `./bin/slb start`.

- `SLB_STORAGE_BACKEND=s3`, `SLB_S3_ENDPOINT` (URL HTTPS tanpa path), `SLB_S3_REGION`, `SLB_S3_BUCKET`.
- `SLB_S3_ACCESS_KEY_ID`, `SLB_S3_SECRET_ACCESS_KEY`, dan bila perlu `SLB_S3_SESSION_TOKEN`. Gunakan pengelola rahasia. Jangan simpan kunci dalam kode, Studio atau Git.
- `SLB_S3_CA_FILE` opsional untuk CA privat. Jika disetel, hanya CA di file ini yang dipercaya untuk S3.

Pilih satu profil server dengan `SLB_S3_PROVIDER`. Profil bawaan `compatible` memakai endpoint dan region eksplisit. Untuk `minio`, tentukan endpoint HTTPS, dengan region awal us-east-1. Untuk `aws`, isi region agar Core membentuk endpoint regional Amazon S3 standar. Untuk `r2`, isi `SLB_R2_ACCOUNT_ID` dengan 32 digit heksadesimal huruf kecil agar Core membentuk endpoint Cloudflare R2 dan memakai region auto. Profil aws dan r2 mengabaikan endpoint manual. Profil ini diuji pada tingkat konfigurasi. Pengujian transfer dilakukan dengan AWS Emulator.

Bucket Studio adalah pengelompokan logis di PostgreSQL. Semua objek S3 memakai ID acak di satu bucket fisik. Secara default, unggahan baru mengikuti mode proses. File lokal lama tetap lokal. Identitas tujuan S3 mencakup endpoint beserta port, region dan bucket. Pertahankan ketiganya untuk mengakses file lama. Kegagalan akses S3 menghasilkan HTTP 503 tanpa pengalihan ke disk. Status /health hanya memeriksa PostgreSQL. File S3 memakai ruang sementara pada host selama transfer dan diverifikasi dengan SHA-256 saat diunduh. Transaksi PostgreSQL dan operasi objek terpisah sehingga gangguan bisa menyisakan objek atau metadata yang perlu direkonsiliasi.

### Log Explorer

Buka [Log Explorer](http://127.0.0.1:8090/#logs) setelah masuk ke Studio. Daftar diperbarui setiap tiga detik selama tab terlihat. **Jeda** menghentikan pembaruan tampilan. Core tetap merekam permintaan. Memilih halaman lain menjeda tampilan dan membuka detail menjeda pembaruan selama dialog terbuka. **Lanjutkan** kembali ke halaman pertama. **Kunci** mencabut token admin.

- Setiap proses menyimpan hingga 500 permintaan terakhir di memori dengan urutan penyelesaian terbaru dahulu. Riwayat hilang saat proses berhenti. Tidak ada tabel log atau berkas log tambahan.
- Cakupan meliputi REST, Auth, Editor SQL, operasi admin dan respons HTTP 5xx. Permintaan rutin yang berhasil untuk kesehatan, metrik dan pembacaan log sendiri tidak memenuhi daftar. Jika PostgreSQL terputus, pemeriksaan token admin memerlukan koneksi yang pulih sebelum log baru bisa dibaca.
- Waktu lokal menunjukkan awal permintaan. Durasi mencakup penanganan di Core. P95 adalah persentil ke-95 dari durasi seluruh entri yang cocok dengan filter, termasuk halaman lain.
- Log memuat ID entri, waktu, metode, pola rute, status dan durasi dalam mikrodetik. Nilai parameter, nama tabel dinamis, header, isi permintaan dan respons, SQL serta pesan galat internal tidak disimpan. Detail memberi arti status HTTP dan saran pemeriksaan umum.
- GET /studio/admin/logs mengembalikan entries, capacity dan reset. Gunakan after dengan ID terbaru untuk mengambil perubahan. Jika ID sudah keluar dari riwayat, reset bernilai true dan klien perlu mengganti daftar lokal.

### Migrasi database 0.9.4

Buka [Migrasi](http://127.0.0.1:8090/#migrations) setelah masuk ke Studio. **Riwayat Studio** menampilkan 100 perubahan aplikasi terakhir yang berhasil melalui Studio atau API skema sejak 0.9.4, termasuk SQL, waktu, sidik token admin dan ID backup. **Migrasi Core** menampilkan versi Goose yang diterapkan saat server mulai. Perubahan SQL manual di luar Studio tidak tercatat di riwayat aplikasi.

1. Pilih **Buat tabel** atau pilih tabel tujuan dan **Tambah kolom**. **Tinjau** menguji SQL yang dibentuk Core di dalam transaksi PostgreSQL yang dibatalkan. Bandingkan kolom tabel sebelum dan sesudah perubahan. Pratinjau penambahan kolom memerlukan kunci eksklusif sementara.
2. **Ekspor SQL** mengunduh skrip transaksi PostgreSQL untuk perubahan maju dari pratinjau atau riwayat. Periksa perbedaan izin, role, fungsi dan skema di tujuan, buat backup tujuan lalu jalankan dengan `psql -X -v ON_ERROR_STOP=1 -f nama.sql` di database yang sesuai. Skrip ini tidak menyertakan data, backup atau jurnal Studio. Simpan terpisah dari migrasi Goose bawaan Core.
3. **Backup dan terapkan** memvalidasi ulang rencana, membuat dan memverifikasi arsip lokal terenkripsi, kemudian memeriksa ulang skema sebelum menyimpan DDL dan riwayat dalam satu transaksi. Jika skema berubah, muat ulang lalu tinjau kembali. Core memerlukan PostgreSQL lokal, `pg_dump`, `pg_restore`, ruang disk dan akses ke berkas Storage. Operasi dibatasi dua menit atau sisa masa berlaku token admin. Jika backup gagal, perubahan tidak diterapkan. Arsip yang sudah berhasil dibuat tetap ada meskipun penerapan dibatalkan. Periksa ruang disk dan simpan `backup.key` secara terpisah.
4. **Tinjau rollback** hanya tersedia untuk perubahan Studio paling akhir berupa penambahan kolom tanpa relasi pada tabel tanpa RLS. Core memeriksa kembali identitas tabel, struktur, dependensi PostgreSQL, cakupan agen, webhook dan isi kolom. Jika ada nilai selain NULL, tindakan ditolak. Tinjau juga kode aplikasi eksternal yang bergantung pada kolom itu. Ketik `ROLLBACK` untuk mengonfirmasi. Core membuat backup baru sebelum menghapus kolom dengan `RESTRICT`. Pembuatan tabel, penghapusan sebelumnya dan migrasi Core tidak dapat dibatalkan dari Studio.

API admin menggunakan `/studio/admin/schema`. GET mengembalikan `tables`, `links`, `history` dan `core`. Untuk pratinjau gunakan POST (buat tabel) atau PATCH (tambah kolom) ke `/schema/preview` di bawah `/studio/admin`. Kirim objek yang sama beserta nilai `plan` hasil pratinjau ke `/schema` dengan metode yang sama. Klien lama tanpa `plan` tetap melalui validasi dan backup, tanpa perbandingan ke pratinjau pengguna. Untuk rollback, POST `{"id":42}` ke `/schema/rollback/preview` lalu POST `id`, `plan` dan `confirm` bernilai `ROLLBACK` ke `/schema/rollback`. Endpoint hanya menerima isian terstruktur.


### Pengelola skema

Buka [Skema](http://127.0.0.1:8090/#schema) setelah masuk ke Studio. Pengelola ini menampilkan tabel biasa milik role database Core dalam slb_api. Tabel partisi dan pewarisan tidak didukung. Studio memakai alur pratinjau dan backup yang sama dengan menu Migrasi.

1. Pilih **Buat tabel** dan isi nama menggunakan huruf kecil, angka dan garis bawah. Panjang maksimal 63 karakter. Karakter pertama tidak boleh angka.
2. Pilih satu primary key dan hingga 24 kolom saat membuat tabel. Tipe tersedia meliputi text, integer, bigint, numeric, boolean, date, timestamp with time zone dan uuid. PK integer dan bigint mendukung identity. PK uuid mendukung nilai awal gen_random_uuid().
3. Pilih **Privat** untuk membuat tabel tanpa izin API. Akses aplikasi baca memberi SELECT kepada slb_api_user. Baca dan tulis menambahkan INSERT, UPDATE dan DELETE untuk semua baris. Siapkan role dengan scripts/enable-api.sql sebelum memakai akses aplikasi. Studio tidak membuat kebijakan RLS, memberi akses JWT atau mengubah izin tabel lama.
4. Pilih foreign key untuk merujuk primary key tunggal bertipe sama. Target dengan RLS tidak ditawarkan. Tabel yang dapat diakses aplikasi hanya boleh merujuk target yang dapat dibaca aplikasi. Penambahan relasi pada tabel yang juga memberi izin ke role lain tidak didukung.
5. Pilih **Tinjau** lalu konfirmasi. **Tambah kolom** pada tabel yang sudah ada menambahkan satu kolom nullable tanpa nilai awal. Baris lama mendapat NULL untuk kolom ini. Penggantian nama dan perubahan tipe tidak tersedia. Lihat menu Migrasi untuk rollback terbatas.

Endpoint lokal /studio/admin/schema menerima Bearer token admin. GET membaca struktur, POST membuat tabel dan PATCH menambahkan kolom. Perintah DDL dibentuk dari isian terstruktur dengan tipe yang diizinkan server. Jika izin bawaan PostgreSQL mengekspos tabel baru kepada role lain, pembuatan tabel dibatalkan.

#### Diagram ERD

Setelah akses admin dibuka, tab **Diagram ERD** menampilkan tabel dari katalog skema. Panah mengarah dari kolom foreign key ke kolom tujuan. Pilih kartu untuk melihat daftar relasinya, lalu pilih satu relasi untuk menyorot pasangan kolom. Foreign key gabungan dihitung sebagai satu relasi. Referensi ke tabel di luar katalog, termasuk slb_auth, tidak ditampilkan. Tombol **Segarkan** memuat ulang metadata.

- Geser kartu atau latar kanvas dengan mouse atau sentuhan. Setelah fokus pada judul kartu atau kanvas, gunakan tombol panah untuk menggeser dan Shift untuk langkah lebih besar.
- Gunakan tombol + dan −, Ctrl atau ⌘ sambil menggulir, atau dua jari untuk zoom. Pilih persentase untuk kembali ke 100%. **Tampilkan semua** menyesuaikan skala dan **Susun ulang** mengembalikan tata letak otomatis.
- Pilih nama tabel dari menu untuk memusatkannya. Pilih **Lihat struktur** untuk membuka kolom tabel tersebut dan menggunakan formulir penambahan kolom.

Pergeseran kartu hanya mengubah tampilan di memori browser. Tata letak tidak disimpan saat keluar dari Skema, mengunci akses, memuat ulang halaman, atau mengubah daftar tabel atau jumlah kolom. GET /studio/admin/schema mengembalikan tables dan links dalam satu snapshot PostgreSQL. Setiap entri links memuat constraint, from, column, to, dan target.

### Pengelola autentikasi

Setelah Core menerapkan migrasi 00017, buat akun Owner untuk database baru dari terminal kedua. Gunakan konfigurasi server yang sama dan ganti alamat contoh dengan email Anda.

```sh
./bin/slb studio-admin admin@example.com
```

Untuk Docker yang sudah memuat perubahan ini, gunakan `docker compose exec core slb studio-admin admin@example.com`. Masukkan kata sandi minimal 12 karakter saat diminta. Masuk ke Studio dengan email dan kata sandi tersebut.

- Sesi berlaku delapan jam dan tetap aktif ketika berpindah menu atau memuat ulang halaman. **Keluar** mencabut sesi browser itu di server.
- Untuk memulihkan Owner, ulangi perintah dengan `--reset`. Tindakan ini menonaktifkan 2FA Owner, menghapus kode pemulihannya dan mencabut semua sesi browser Studio dalam database tersebut. Backup bawaan tidak membawa akun admin atau sesi browser. Buat akun setelah pemulihan ke database baru.
- Akun pengguna aplikasi, JWT dan kunci aplikasi tidak memberikan hak admin. Token CLI `slb admin-token` untuk otomasi tetap berlaku 15 menit.

#### Akun saya dan tim Studio

Migrasi 00017 mempertahankan email dan kata sandi admin lama sebagai Owner. Masuk kembali setelah upgrade. Jangan menjalankan Core lama dan baru bersamaan pada database yang sama. Buat salinan PostgreSQL sebelum upgrade. Backup bawaan Studio tidak menyertakan akun tim maupun faktor autentikasi mereka.

Buka **Akun saya** untuk mengubah nama, email, foto (JPG, PNG, WebP hingga 5 MB) atau kata sandi. Daftar perangkat menggunakan identitas browser dan jam masuk. Anda dapat mencabut satu sesi atau seluruh sesi lain. Perubahan email atau kata sandi otomatis mencabut sesi lain.

| Peran | Akses Studio |
| --- | --- |
| Owner | Satu pemilik per database. Seluruh operasi Admin dan pengelolaan anggota tim. |
| Admin | Operasi proyek termasuk skema, akun aplikasi, keamanan, agen, backup, storage, webhook dan log. |
| Developer | Membaca skema dan log. Pemakaian alat data memerlukan kredensial aplikasi terpisah. |
| Viewer | Ringkasan, metrik, penggunaan storage dan dokumentasi lokal. |

Owner dapat membuat akun dari **Tim Studio → Tambah admin**. Pilih peran minimum dan sampaikan kata sandi awal melalui saluran privat. Anggota perlu mengganti kata sandi awal sendiri. Mengganti peran atau menghapus akses mencabut sesi anggota tersebut. Setiap anggota mengelola profil dan keamanan pribadinya sendiri. Peran ini tidak mengubah izin REST, SQL atau kebijakan RLS aplikasi.

Pilih **Aktifkan 2FA**, konfirmasi kata sandi, lalu pindai QR atau masukkan kunci dalam lima menit. Gunakan kode enam digit untuk menyelesaikan aktivasi. Simpan delapan kode pemulihan di tempat aman. Setiap kode pemulihan hanya berlaku sekali sebagai pengganti kode autentikator setelah memasukkan kata sandi. Untuk perubahan sensitif gunakan kode baru. Pembuatan ulang kode membatalkan seluruh daftar lama. Jika anggota kehilangan semua faktor, Owner dapat menghapus lalu membuat ulang akses anggota itu.

#### Akun aplikasi

- Cari email dan pilih akun untuk melihat sesi yang masih aktif. Daftar akun berisi hingga 20 pengguna per halaman. **Buat akun** membutuhkan email dan kata sandi minimal 12 karakter. Core tidak menerbitkan sesi saat admin membuat akun.
- **Cabut sesi** memerlukan konfirmasi. Core memeriksa ID pengguna dan sesi, lalu menghapus sesi dan refresh token terkait. Sesi lain tetap berlaku.
- API lokal memakai Bearer token admin di bawah /studio/admin. GET dan POST /users melayani daftar dan pembuatan akun. GET /users/{id}/sessions menampilkan sesi. DELETE /users/{id}/sessions/{session} mencabut sesi. DELETE /token mencabut token admin saat ini.

### Editor SQL

Buka [Editor SQL](http://127.0.0.1:8090/#sql), pilih Contoh kueri, isi kunci API atau JWT yang berhak, lalu tekan ⌘ Enter atau Ctrl Enter. Contoh untuk data POS dengan kunci aplikasi:

```sql
SELECT name, stock
FROM slb_api.products
WHERE stock > 0
ORDER BY stock DESC
LIMIT 20;
```

Editor memproses satu SELECT dari satu tabel API. Pilih semua kolom, daftar nama sederhana tanpa tanda kutip, atau COUNT(*). Filter mendukung AND, perbandingan, LIKE, ILIKE, IS NULL dan IS NOT NULL. LIMIT bawaan 50, maksimum 100. OFFSET dimulai dari 0. JOIN, subkueri, fungsi bebas, DDL dan operasi tulis tidak tersedia.

POST /studio/query menerima JSON dengan field sql (maksimum 16 KiB, 512 token) dan Bearer token yang sama dengan REST. Core menyusun kueri berparameter dari sintaks yang diizinkan, memakai transaksi hanya baca dengan batas waktu empat detik, izin SELECT eksplisit dan RLS. Hasil memuat columns dan rows. Waktu pada layar mencakup perjalanan permintaan dan pemrosesan hasil.

Riwayat memuat 20 kueri berhasil terakhir di memori halaman. Kunci membersihkan kredensial, hasil dan daftar riwayat. Tinggalkan halaman editor untuk membuang teks serta riwayat undo. Hindari memasukkan rahasia dalam teks kueri.

### Database REST API

Setelah Core menerapkan migrasi, jalankan skrip pertama di terminal kedua dengan akun administrator pengembangan yang juga menjalankan migrasi. Skrip ini menyiapkan dua role NOLOGIN tingkat klaster, slb_api_user untuk aplikasi dan slb_authenticated untuk pengguna. Jalankan ulang skrip pertama saat naik dari 0.2. Dua skrip contoh bersifat opsional dan masing-masing cukup dipasang sekali pada database pengembangan.

```sh
psql -X -h 127.0.0.1 -d superlightbase_core -f scripts/enable-api.sql
psql -X -h 127.0.0.1 -d superlightbase_core -f examples/pos.sql
psql -X -h 127.0.0.1 -d superlightbase_core -f examples/notes.sql
```

Core membaca kunci dari `api_key` dalam `slb.json` saat mulai. Perintah init menghasilkan kunci acak. Untuk konfigurasi lama, isi api_key dengan nilai acak minimal 24 karakter atau set `SLB_API_KEY` sebelum start. Variabel lingkungan menang saat keduanya ada. Simpan kunci ini di aplikasi server tepercaya. Klien pengguna mengirim JWT miliknya.

Contoh berikut memakai konfigurasi lokal default dan mencetak status stok. Jalankan dari root proyek.

```sh
export SLB_API_KEY="$(python3 -c 'import json; print(json.load(open("slb.json"))["api_key"])')"
base=http://127.0.0.1:8090/rest/v1
curl -fsS -H "Authorization: Bearer $SLB_API_KEY" "$base/products?stock=gte.0&order=name.asc&limit=10&offset=0&include=categories"
```

Gunakan header Authorization yang sama pada semua operasi. Isi POST dan PATCH berupa satu objek JSON dengan Content-Type application/json, maksimum 64 KiB.

| Operasi | Jalur relatif terhadap /rest/v1 | Isi |
|---|---|---|
| Buat produk | POST /products | `{"name":"Kopi","stock":10}` |
| Baca produk | GET /products?id=eq.1 | Hasil berupa array |
| Ubah stok | PATCH /products?id=eq.1 | `{"stock":12}` |
| Hapus produk tanpa transaksi | DELETE /products?id=eq.1 | Mengembalikan baris yang dihapus |
| Penjualan atomik | POST /rpc/sell | `{"product_id":1,"qty":2,"receipt":"POS-001"}` |

Ganti 1 dengan ID hasil POST. RPC sell mengembalikan sold, replay jika struk yang sama diulang, atau unavailable jika produk atau stok tidak tersedia. Perubahan isi struk lama memicu 409. Contoh ini memberi pemegang kunci akses edit stok langsung. Ledger slb.sales berada di luar skema REST.

- Tabel ditemukan saat permintaan masuk dalam skema slb_api. Gunakan nama tabel dan fungsi berhuruf kecil, angka dan garis bawah, diawali huruf atau garis bawah. Tabel memerlukan primary key dan GRANT SELECT langsung ke slb_api_user. Berikan hak INSERT, UPDATE atau DELETE sesuai kebutuhan. Untuk kolom serial, berikan USAGE pada sequence terkait. Kolom identity dan generated ditentukan database. PATCH dan DELETE memerlukan filter eq pada seluruh komponen primary key.
- Filter digabung dengan AND. Operator tersedia meliputi eq, neq, gt, gte, lt, lte, like, ilike, is.null dan not.is.null. Gunakan %25 untuk wildcard persen. GET mencadangkan nama parameter limit (default 50, maksimum 100), offset, order (misalnya stock.desc,name.asc) dan include. Primary key menjadi pengurutan akhir. Include menerima satu nama tabel induk dengan satu relasi foreign key yang jelas dan izin SELECT langsung.
- Untuk halaman berikutnya dalam urutan primary key menaik, kirim parameter `page.after` berupa objek JSON yang di-URL-encode. Contoh `products?limit=20&page.after=%7B%22id%22%3A%2290000%22%7D` melanjutkan sesudah ID 90000. Sertakan seluruh kolom primary key sebagai string dari baris terakhir. Pertahankan filter dan hindari penggabungan dengan order atau offset. Setiap halaman membaca keadaan database saat itu dan tetap mengikuti RLS.
- RPC menerima satu argumen jsonb dan mengembalikan jsonb. Gunakan nama unik tanpa overload, cabut EXECUTE dari PUBLIC dan berikan EXECUTE langsung ke slb_api_user. Seluruh operasi per permintaan memakai transaksi dengan SET LOCAL ROLE. Lihat [contoh SQL](examples/pos.sql). Tes integrasi juga mencakup RLS dengan kebijakan contoh, izin role, kunci gabungan dan transaksi bersamaan.

### MFA dengan aplikasi autentikator

Migrasi 00011 menambahkan faktor TOTP opsional untuk akun aplikasi. Login Studio memakai akun admin terpisah. Buka [Autentikasi](http://127.0.0.1:8090/#auth) dan pilih **Kelola MFA saya**. Masuk, pindai QR dengan aplikasi autentikator dan masukkan kode enam digit. Simpan delapan kode pemulihan sebelum menutup dialog. Jangan membagikan QR, URI atau kunci manual. Pendaftaran membutuhkan sesi berumur kurang dari lima menit. Konfirmasi mencabut sesi lain. Dialog Studio meminta logout ketika ditutup.

Kode mengikuti [RFC 6238](https://www.rfc-editor.org/rfc/rfc6238) dengan SHA-1 dan interval 30 detik. Sinkronkan waktu Core dan perangkat. Core menerima selisih satu interval dan menolak langkah waktu yang sudah digunakan. Setelah lima percobaan gagal dalam jendela satu menit, tunggu hingga jendela berakhir. Kode pemulihan sekali pakai disimpan sebagai digest SHA-256. Rahasia TOTP dienkripsi AES-GCM dengan kunci turunan dari rahasia penandatanganan Core. Database memuat kunci induk, jadi lindungi akses database dan cadangan lengkap.

- Login password dan OAuth untuk akun MFA mengembalikan HTTP 200 dengan mfa_required, challenge dan expires_in tanpa JWT. Selesaikan dalam lima menit lewat POST /auth/v1/mfa/verify dengan challenge dan code. [SDK](packages/sdk/README.md#mfa) menyediakan MFARequiredError untuk menangani tahap ini.
- Gunakan JWT untuk GET /auth/v1/mfa dan POST /auth/v1/mfa/enroll (tanpa isi), /confirm, /recovery, /disable (dengan code, semua di bawah /auth/v1/mfa). Pendaftaran baru mengganti QR yang belum dikonfirmasi. Untuk ganti perangkat, nonaktifkan MFA lalu daftar ulang.
- Menonaktifkan atau mereset MFA menghapus faktor, kode pemulihan, tantangan tertunda dan seluruh sesi. Reset kata sandi mempertahankan MFA. Bila semua faktor hilang, admin dapat memeriksa identitas pemilik secara terpisah lalu membuka akun dan memilih **Reset MFA**. Admin tidak dapat melihat kunci TOTP maupun kode pemulihan.
- Jalankan `SLB_TEST_SDK=1 SLB_TEST_MFA=1 SLB_TEST_OAUTH=1 SLB_TEST_MAIL=1 sh scripts/test-core.sh` setelah build SDK dan Core untuk pengujian lintas proses. Pengujian memakai akun sementara.

### Login Google dan GitHub

Migrasi 00010 menambahkan provider, identitas pengguna dan permintaan OAuth sementara. Kedua provider nonaktif secara default. Mengaktifkan satu provider mengizinkan pendaftaran publik melalui provider tersebut tanpa API key. Sesi yang sudah diterbitkan tetap berlaku setelah provider dinonaktifkan. Cabut sesi dari halaman akun bila diperlukan.

1. Tentukan `SLB_OAUTH_ORIGIN` di server, misalnya `http://127.0.0.1:8090` untuk lokal. Gunakan HTTPS di luar loopback. Aplikasi browser dan Core harus berada pada origin yang sama. Gunakan reverse proxy bila perlu. Jangan mengekspos Studio admin ke internet.
2. Daftarkan callback tepat sesuai origin di aplikasi web [Google](https://developers.google.com/identity/openid-connect/openid-connect) atau [GitHub OAuth App](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps). Salin URL dari Studio setelah mengatur origin. Hindari mencatat query string callback di proxy.
3. Siapkan pasangan variabel untuk provider pilihan pada setiap proses Core. Simpan rahasia di lingkungan server dan mulai ulang Core. Jangan simpan secret dalam kode, browser atau Git.
4. Buka [Autentikasi](http://127.0.0.1:8090/#auth), lalu pilih **OAuth**. Periksa callback dan klik **Aktifkan**. Status konfigurasi menunjukkan keberadaan variabel server. Login dengan akun uji diperlukan untuk memastikan kredensial diterima provider.

| Provider | Variabel | Path callback |
|---|---|---|
| Google | SLB_GOOGLE_CLIENT_ID dan SLB_GOOGLE_CLIENT_SECRET | /auth/v1/oauth/google/callback |
| GitHub | SLB_GITHUB_CLIENT_ID dan SLB_GITHUB_CLIENT_SECRET | /auth/v1/oauth/github/callback |

SDK memulai POST ke /auth/v1/oauth/{provider}/start dengan challenge PKCE S256. Callback meneruskan kode lewat BroadcastChannel ke tab peminta. POST ke /auth/v1/oauth/{provider}/exchange membutuhkan state sekali pakai, verifier dan kode. Masa berlaku permintaan lima menit. Token provider hanya digunakan untuk membaca profil terverifikasi. GitHub memerlukan email utama terverifikasi melalui [user:email](https://docs.github.com/en/rest/users/emails). Akun yang sudah terdaftar harus masuk terlebih dahulu untuk menautkan identitas dengan email yang sama. Perubahan email di provider yang tidak lagi cocok akan menolak login.

Lihat [contoh SDK](packages/sdk/README.md#login-google-dan-github). Jalankan `SLB_TEST_OAUTH=1 sh scripts/test-core.sh` setelah build untuk pengujian dengan provider simulasi tanpa koneksi eksternal.

### Pengaturan autentikasi dan SMTP

Migrasi 00009 menambah pengaturan, status verifikasi, digest kode email dan riwayat login. Akun lama tetap bisa masuk dan ditandai belum terverifikasi. Aplikasi menentukan apakah akses tertentu memerlukan email terverifikasi. Core tidak mengirim email otomatis saat signup.

Buka [Autentikasi](http://127.0.0.1:8090/#auth) setelah masuk ke Studio. Atur durasi sesi baru 1–90 hari dan token akses baru 5–60 menit. Tanggal kedaluwarsa sesi lama tetap. Riwayat menampilkan 20 login terakhir untuk akun yang dikenal, termasuk kegagalan pemeriksaan password. Core menyimpan sekitar 1.000 entri terakhir.

Email nonaktif secara default. Siapkan variabel lingkungan berikut pada setiap proses Core sebelum memulai layanan.

| Variabel | Penggunaan |
|---|---|
| SLB_SMTP_RELAY | Host dan port, misalnya smtp.example.com:587. Port 465 memakai TLS langsung, port lain wajib STARTTLS. |
| SLB_SMTP_USER dan SLB_SMTP_PASSWORD | Keduanya untuk AUTH PLAIN melalui TLS. Kosongkan keduanya untuk relay tanpa autentikasi. Jangan simpan kredensial dalam repositori. |
| SLB_SMTP_CA_FILE | Opsional, berkas CA PEM khusus relay privat yang menggantikan CA sistem untuk SMTP. |

Di **Email & SMTP**, pilih relay yang diizinkan server, isi email pengirim dan simpan. Setiap templat teks harus memiliki satu `{{code}}` dan maksimal 2.048 byte. Kode acak 32 karakter berlaku selama 15 menit, sekali pakai per tujuan. Ada jeda satu menit per akun dan tujuan. Pengiriman berjalan di latar belakang tanpa antrean persisten. Respons ok berarti permintaan diterima, tanpa menjamin email sampai. Server memberi respons generik untuk alamat yang tidak terdaftar. Status 503 menandakan fitur belum tersedia atau konfigurasi tidak dapat dibaca.

| Jalur | Akses | JSON |
|---|---|---|
| POST /auth/v1/request-verification | JWT | Tanpa isi |
| POST /auth/v1/verify-email | JWT | code |
| GET /auth/v1/email-status | JWT | Mengembalikan verified |
| POST /auth/v1/forgot-password | Publik | email |
| POST /auth/v1/reset-password | Publik | email, code, password |

Reset yang berhasil mencabut seluruh sesi akun dan mengharuskan login baru. Uji lokal setelah membangun Core dan SDK dengan `SLB_TEST_MAIL=1 SLB_TEST_SDK=1 sh scripts/test-core.sh`. Pengujian memerlukan OpenSSL dan memakai SMTP STARTTLS sementara di loopback.

### Autentikasi dan sesi

Gunakan JSON untuk POST. Login dan pendaftaran menerima email serta password sepanjang minimal 12 karakter dan maksimal 1.024 byte. Batas isi permintaan kredensial dan refresh 8 KiB. Login dan pendaftaran berbagi batas 10 permintaan awal, pulih satu per detik per proses, dengan dua proses hashing bersamaan. Kode 429 berarti klien perlu menunggu.

| Permintaan | Otorisasi | Hasil |
|---|---|---|
| POST /auth/v1/signup | Bearer API key aplikasi | Buat akun dan sesi |
| POST /auth/v1/login | Email dan password di JSON | Sesi baru |
| POST /auth/v1/refresh | JSON dengan field refresh_token | Sepasang token baru |
| GET /auth/v1/me | Bearer JWT | ID pengguna, email dan session_id |
| GET /auth/v1/sessions | Bearer JWT | Daftar sesi aktif sendiri |
| DELETE /auth/v1/sessions/{id} | Bearer JWT | Cabut sesi sendiri berdasarkan ID |
| POST /auth/v1/logout | Bearer JWT | Cabut sesi saat ini |

Signup, login yang telah selesai dan refresh menghasilkan `access_token`, `refresh_token`, `expires_in` dalam detik dan `user`. Secara default JWT HS256 berlaku hingga 15 menit. Server memeriksa sesi aktif setiap permintaan. Sesi secara default berakhir 30 hari setelah dibuat. Kirim satu permintaan refresh pada satu waktu dan ganti kedua token bersama-sama. Pemakaian ulang token refresh lama mencabut sesi terkait, termasuk pasangan yang baru diterbitkan. Login ulang jika rotasi terputus dan hasilnya tidak diketahui.

Contoh dari root proyek setelah memasang notes.sql, dengan api_key bawaan. Gunakan email uji baru. Untuk akun yang sudah ada, gunakan jalur /auth/v1/login dan ganti argumen key dengan string kosong.

```python
import getpass
import json
from pathlib import Path
from urllib.request import Request, urlopen

def call(path, token, body=None):
    headers = {"Content-Type": "application/json", "Authorization": "Bearer " + token}
    data = json.dumps(body).encode() if body is not None else None
    with urlopen(Request("http://127.0.0.1:8090" + path, data, headers)) as response:
        return json.load(response)

key = json.loads(Path("slb.json").read_text())["api_key"]
session = call("/auth/v1/signup", key, {"email": input("Email "), "password": getpass.getpass()})
jwt = session["access_token"]
call("/rest/v1/notes", jwt, {"body": "Catatan pribadi"})
print(call("/rest/v1/notes", jwt))
call("/auth/v1/logout", jwt, {})
```

REST menempatkan identitas JWT dalam transaksi dengan role slb_authenticated. Beri role ini izin per tabel atau fungsi secara eksplisit. Aktifkan RLS pada setiap tabel pribadi dan gunakan `slb.uid()` dalam USING serta WITH CHECK. Fungsi ini menghasilkan NULL untuk API key aplikasi. [Contoh catatan](examples/notes.sql) mencakup pembacaan, penulisan dan RPC note_count. [Contoh POS](examples/pos.sql) tetap khusus role aplikasi.

Skema privat slb_auth menyimpan akun, hash Argon2id v1 (19 MiB, dua iterasi, paralelisme satu, salt acak 16 byte), sesi, digest SHA-256 refresh token dan kunci penandatanganan acak untuk proses yang berbagi database. Lindungi cadangan database seperti kredensial server. Akun Core terpisah dari akun Studio Node. Verifikasi email dan pemulihan kata sandi memakai SMTP yang diaktifkan admin.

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
