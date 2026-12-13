# Superlightbase • Audit fase 0 • 13 Desember 2026

**Rekomendasi sementara** — Bangun purwarupa Core kecil dalam Go dengan PostgreSQL dan bandingkan dengan StaticBackend sebelum menetapkan fork. Uji penentu untuk POS Kopi ialah membuat tabel produk dan transaksi berelasi, menjalankan RPC pengurangan stok secara atomik, lalu memeriksa akses dua proyek. Pola ini menguji kebutuhan utama yang luput dari benchmark CRUD dokumen.

## Sumber dan pengukuran

Snapshot di `research/` diabaikan Git. Kolom modul menghitung deklarasi langsung/total di go.mod, termasuk kebutuhan pengujian. Ukuran dalam MB desimal untuk executable Linux setelah stripping, sebelum kompresi. [Bukti build dan pemindaian](evidence.json) memuat byte, SHA-256, versi modul, ID advisori, dan versi perbaikan yang dilaporkan.

| Sumber | Revisi | Modul | ARM64 | AMD64 | Advisori modul |
|---|---|---:|---:|---:|---:|
| [StaticBackend](https://github.com/staticbackendhq/core/tree/7c37570311c38630622b109b9f1a9f02e7aeee72) | 7c37570311c38630622b109b9f1a9f02e7aeee72 | 20/97 | 41,48 | 44,91 | 24 |
| [PocketBase aktif](https://ganigeorgiev.com/pocketbase/pocketbase) v0.43.1 | 8e44a21343687c926bc03aadf19e64cf2065ad5d | 20/41 | 31,85 | 33,58 | 2 |
| [PocketBase arsip](https://github.com/pocketbase/pocketbase/tree/7f2773ec234b62d0b80ca47c508397cb3d0da3ea) v0.40.6 | 7f2773ec234b62d0b80ca47c508397cb3d0da3ea | 20/41 | 31,79 | 33,48 | 5 |
| [pREST](https://github.com/prest/prest/tree/d450cefc101722031371345bbeb37453ecf81fa2) | d450cefc101722031371345bbeb37453ecf81fa2 | 37/88 | 35,98 | 39,06 | 0 |
| [PostgREST](https://github.com/PostgREST/postgrest/tree/892266431cf2b8fb5f1bec3dacaeda54f2cc2c10) | 892266431cf2b8fb5f1bec3dacaeda54f2cc2c10 | Cabal | — | — | belum diuji |

Semua build Go berada di bawah target ukuran Core 80 MB. PocketBase juga memenuhi target ukuran Lite 50 MB. Ukuran file tidak mengukur RAM. Go 1.27.5 di Mac ARM64, sumber sementara terpisah, cache khusus, dependensi diambil melalui proxy Go, kompilasi offline. Verifikasi ELF statis dengan file. Skrip instalasi, plugin eksternal, dan binary kandidat tidak dijalankan. Ini isolasi direktori dan jaringan build, belum sandbox runtime Linux. Podman gagal membuka konfigurasi libkrun di Mac ini. GHC, Cabal, Stack dan Nix tidak tersedia untuk PostgREST.

Untuk mengulang, periksa HEAD setiap snapshot terhadap tabel. `sh candidates.sh` mengambil HEAD GitHub saat dijalankan pertama kali. Ambil versi aktif dengan `git clone --no-checkout --depth=1 --branch v0.43.1 https://ganigeorgiev.com/git/pocketbase/pocketbase research/pocketbase-active`. Ekspor tiap revisi melalui git archive ke direktori kosong. Untuk versi aktif, build menggunakan modul `ganigeorgiev.com/pocketbase/pocketbase@v0.43.1` dari proxy Go dengan Origin.Hash yang cocok dengan Git dan checksum `h1:1KyNR6/Q3gtlFKROkkjfTUDqlolrv/I+C7iYifepvSo=`. Jalankan di root sumber, sesuaikan target menjadi ./cmd, ./examples/base atau ./cmd/prestd.

```sh
export GOTOOLCHAIN=local GOENV=off GOWORK=off CGO_ENABLED=0
go mod download
govulncheck -scan=module -format=json
for arch in arm64 amd64
do
  GOPROXY=off GOOS=linux GOARCH="$arch" go build -p 3 -mod=readonly -trimpath -ldflags='-s -w' -o "../server-$arch" ./cmd
done
```

govulncheck v1.11.0 memakai basis data Go tanggal 11 Desember 2026 UTC. Jumlah menunjukkan advisori yang cocok dengan versi modul. Keterjangkauan fungsi saat runtime, paket UI, image, dan dependensi Haskell belum dievaluasi. Nol kecocokan juga memiliki batas cakupan ini. [Basis data Go](https://vuln.go.dev/)

## Temuan per kandidat

### 1. StaticBackend

GitHub mengarsipkan proyek pada 6 November 2026. Commit yang diperiksa bertanggal 1 Agustus. Pemilik fork perlu menangani pemeliharaan. Go 1.26.4 di manifest. Makefile dan Dockerfile membangun ./cmd. Makefile juga memiliki target plugin PDF terpisah. Goja, Bleve, ChromeDP, Redis, MongoDB, SQLite, lib/pq dan integrasi penyedia eksternal menambah pekerjaan jika Core hanya melayani PostgreSQL.

- **Redis bisa dievaluasi secara opsional sejak awal.** backend/backend.go:193–228 memilih cache memori saat REDIS_HOST=mem dan memilih penyimpanan secara terpisah. Tersedia cabang SQLite, MongoDB dan PostgreSQL. Pertahankan DATABASE_URL PostgreSQL saat menguji. cache/dev.go mengimplementasikan pub/sub dan antrean dalam proses. Uji kehilangan antrean setelah restart dan pengiriman antarproses sebelum mengandalkannya.
- **Model dokumen memengaruhi keputusan fork.** database/postgresql/base.go:57–76 membuat tabel per koleksi dengan account_id, owner_id dan data JSONB. Proyek Core memerlukan relasi, constraint, RPC dan kebijakan pada tabel bisnis yang sudah ada. Fork masih memerlukan lapisan katalog dan eksekusi SQL baru untuk kontrak tersebut. SLB 0.0.1 sendiri menyimpan JSON sebagai TEXT di slb_records.
- **Migrasi dan akses.** database/postgresql/sql mempunyai enam berkas. database/postgresql/migration_test.go:8 melewati satu tes migrasi. Uji bootstrap, upgrade dan restore sebelum adopsi. middleware/auth.go menangani jalur publik dan validasi kunci. Periksa dua akun dengan nama koleksi sama, termasuk file dan event, sebelum mengklaim isolasi proyek.
- **Integrasi.** config/config.go membaca variabel lingkungan. docker-compose.yml menyertakan contoh konfigurasi database. sms/sms.go menghubungi Twilio dan manifest memuat SES serta Stripe. Uji lokal dengan layanan tiruan. Prioritaskan pembaruan x/net, x/image, x/crypto, x/text dan compress jika melakukan fork.

### 2. PocketBase

Arsip GitHub sejak 26 Oktober memuat perubahan jalur pembaruan. Rilis aktif v0.43.1 dipublikasikan 8 Desember UTC. Konfirmasi tag memakai metadata rilis dan Git. Gunakan direktori pocketbase-active dalam research untuk meninjau kode saat ini.

- core/db_connect.go:16 membuka SQLite. apis/record_crud.go:52–67 membedakan aturan daftar kosong dan nihil serta hak superuser. Pola UI untuk aturan koleksi sesuai untuk Lite. Migrasi ke PostgreSQL akan menyentuh dialek, metadata, migrasi dan perilaku konkurensi.
- apis/backup.go:19–24 memproteksi operasi admin dan memakai token file untuk unduhan. examples/base/main.go:89–107 mengaktifkan JSVM, migrasi dan updater. Periksa sumber hooks dan migrasi sebelum eksekusi. Evaluasi update, email, OAuth dan penyimpanan eksternal secara terpisah. UI dist sudah disertakan. Dua advisori modul versi aktif terkait x/net.

### 3. pREST

Commit 9 Desember. Gunakan sebagai referensi Go untuk adapters/catalog.go, schema_scope.go, sql_builder.go, middlewares/request_settings.go, skrip SQL dan migrasi CLI. Ada adapter PostgreSQL dan MySQL. Dockerfile membangun Studio dengan pnpm. Uji ini memakai dist yang tersedia dan mengabaikan plugin tambahan. config/auth.go:25, config/jwt.go:18, config/config.go:270 dan config/db.go:15–21 memuat default terkait autentikasi, JWT, alamat semua antarmuka dan akun database contoh. Untuk uji gunakan loopback serta role terbatas dan pastikan kebijakan akses efektif. OTLP nonaktif secara default di config/otel.go. Discovery JWT dan ekspor telemetri dapat menambah koneksi keluar bila dikonfigurasi.

### 4. PostgREST

Commit 12 Desember. postgrest.cabal mencantumkan versi sumber 17, build Simple, WAI, Warp dan jose-jwt-botan. Setup.hs memakai defaultMain. cabal.project.freeze mengacu pada indeks 24 November. Tinjau juga vendor/hasql*. src/library/PostgREST/SchemaCache.hs:109–126 membaca tabel dan fungsi. Query/PreQuery.hs:48–56 dalam direktori yang sama menerapkan role dan klaim JWT per transaksi. Jadikan ini acuan untuk RPC dan RLS pada PostgreSQL. Uji pergantian pengguna pada koneksi pool yang dipakai kembali. Config.hs memuat contoh schema public, database URI, role anonim dan JWT. Pisahkan role runtime dari pemilik migrasi. PostgreSQL adalah tujuan koneksi utama. Integrasi sebagai proses terpisah akan menambah satu layanan jika SLB masih menyediakan autentikasi dan storage.

## Lisensi dan batas adopsi

Semua snapshot memuat MIT pada LICENSE atau LICENSE.md. Pemegang yang tercantum meliputi Focus Centric dan kontributor terkait, Gani Georgiev, prestd dan kontributor PostgREST. Saat menyalin bagian substansial, sertakan pemberitahuan hak cipta dan izin asli. Catat sumber, SHA, berkas dan perubahan dalam THIRD_PARTY_NOTICES bila mulai mengadopsi kode. Periksa lisensi dependensi, vendor dan aset UI tersendiri. Apache 2.0 masih usulan untuk kode baru. Perubahan upstream pada audit ini nihil. [Teks MIT](https://opensource.org/license/mit)

## Baseline lokal SLB 2d3f475

Mac ARM64, Node 22.23.4, PostgreSQL 18.6, pool empat koneksi, satu akun, satu koleksi, 10.000 dokumen awal. Klien dan server berbagi proses Node melalui HTTP loopback. Satu siklus membuat, membaca lewat ID, mengganti lalu menghapus dokumen. Validasi status dan stok. Pemanasan 50 siklus, kemudian tiga ulangan berurutan masing-masing 1.000 siklus per tingkat konkurensi. p95/p99 dalam ms per metode. Median antarulangan per kolom. [Data tiap ulangan](baseline.csv)

| Klien | Request/detik | POST | GET | PUT | DELETE |
|---:|---:|---:|---:|---:|---:|
| 1 | 3.643 | 0,38 / 0,56 | 0,23 / 0,70 | 0,34 / 0,84 | 0,29 / 0,56 |
| 10 | 9.314 | 1,69 / 2,50 | 1,63 / 1,83 | 1,67 / 1,89 | 1,65 / 2,06 |
| 50 | 6.535 | 9,44 / 11,15 | 8,82 / 10,66 | 9,13 / 16,64 | 9,62 / 13,43 |

36.000 operasi terukur selesai tanpa galat. Satu pengukuran dari inisialisasi database hingga respons health sebesar 46,85 ms, di luar startup Node. pg_dump format custom dan pg_restore ke database baru berhasil. Kueri pascapemulihan menemukan 10.000 baris dengan pemilik, koleksi dan stok yang sesuai. Kedua database sementara telah dihapus. Pemulihan file dan sesi belum diuji.

## Syarat sebelum memilih fondasi

1. Jalankan kandidat di Linux terisolasi. Validasi dua proyek memakai ID, nama tabel dan akun serupa. Periksa operasi lintas proyek, akses file, event, role dan RPC. Uji upgrade lalu restore ke instance kosong. Audit jalur keluar saat runtime dan lisensi transitif.
2. Di Pi 4 RAM 8 GB dengan SSD dan OS 64-bit yang sama, gunakan klien terpisah, 10.000 data awal, pemanasan dan tiga ulangan per beban seperti di atas. Reset data antarulangan. Catat cold start hingga health, CPU, memori idle dan beban per proses serta total layanan, galat dan p95/p99. Sertakan biaya Redis jika digunakan. Pisahkan API murni dari BaaS, dan uji beban tulis SQLite tersendiri.
3. Bandingkan StaticBackend dan Core Go minimal dengan kontrak POS yang sama serta batas idle Core 150 MB backend dan 512 MB seluruh layanan. Pilih fork hanya bila biaya adaptasi model relasional, migrasi, izin dan pemeliharaan lebih rendah dengan hasil uji setara. Benchmark Mac di atas hanya berlaku untuk prototipe SLB.
