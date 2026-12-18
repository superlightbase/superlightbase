# Superlightbase SDK 0.8.3

Klien ESM JavaScript dengan deklarasi TypeScript untuk Superlightbase Core. Gunakan Node.js 22.12+ atau browser modern dari origin Core yang sama. SDK memakai fetch dan WebSocket bawaan. Gunakan HTTPS di luar pengembangan lokal.

## Instalasi dari npm

Jalankan perintah berikut dari direktori aplikasi.

```sh
npm install @superlightbase/sdk
```

Lihat [contoh autentikasi dan catatan pribadi](https://superlightbase.github.io/id/docs/#auth) untuk Core 1.0.0.

## Instalasi lokal

Dari folder paket, jalankan `npm ci && npm test && npm pack`. Di proyek aplikasi, pasang arsip dengan `npm install ./superlightbase-sdk-0.8.3.tgz` setelah menyalinnya ke direktori proyek. Paket ini tidak membutuhkan dependensi runtime.

## Database dan RPC

Contoh Node.js ini memakai tabel dari examples/pos.sql. Simpan API key hanya di server tepercaya. Hindari menyertakannya dalam bundle browser atau log.

```js
import { createClient } from "@superlightbase/sdk"

const slb = createClient("http://127.0.0.1:8090", process.env.SLB_API_KEY)
const products = await slb.from("products").select("*")
  .gte("stock", 1).order("name").limit(10).offset(0)
console.log(products)
```

Gunakan `slb.from<Product>("products")` untuk tipe baris TypeScript. Tipe tidak memvalidasi respons saat runtime. JSON menggunakan presisi angka JavaScript. Untuk bilangan bulat besar, kembalikan string dari database.

- `select()` dan `select("*")` mengambil seluruh kolom. Batas awal 50 baris, maksimum 100. Gunakan `include("categories")` untuk satu tabel induk.
- Gabungkan eq, neq, gt, gte, lt, lte, like, ilike, isNull dan notNull. Masukkan wildcard persen langsung. Setiap filter menghasilkan kueri baru.
- `await productsTable.insert({name:"Teh", stock:5})` mengembalikan satu baris. Buat productsTable dengan `slb.from("products")`.
- Gunakan `await productsTable.update({stock:4}).eq("id", id)` atau `await productsTable.delete().eq("id", id)`. Core memeriksa seluruh komponen primary key. Menunggu objek kueri yang sama dua kali hanya menjalankannya sekali. Buat kueri baru untuk membaca ulang.

### Pagination dengan cursor

Gunakan Core 0.9.7 atau lebih baru untuk `.after()`. Mulai dengan filter yang diinginkan dan urutan primary key bawaan.

```js
const query = slb.from("products").select().gte("stock", 1).limit(20)
const first = await query
const next = first.length === 20 ? await query.after({ id: first.at(-1).id }) : []
```

Untuk kunci gabungan, masukkan semua komponen seperti `.after({store: 1, product: 75})`. Gunakan string untuk desimal atau bilangan di luar rentang aman JavaScript. Jangan menggabungkan cursor dengan order atau offset. Setiap halaman menerapkan filter dan RLS kembali. Perubahan data antarpermintaan dapat memengaruhi halaman berikutnya.

## Auth dan RLS

Pendaftaran melalui `slb.auth.signUp({email,password})` memerlukan API key. Untuk login browser gunakan klien tanpa kunci. Contoh berikut memakai examples/notes.sql dan akun yang sudah terdaftar.

```js
import { createClient } from "@superlightbase/sdk"

async function loadNotes(email, password) {
  const client = createClient(location.origin)
  const session = await client.auth.login({email, password})
  const user = client.asUser(session.access_token)
  const notes = await user.from("notes").select()
  const total = await user.rpc("note_count", {})
  return {notes, total}
}
```

Klien pengguna menyediakan auth.me(), auth.sessions(), auth.revokeSession(id) dan auth.logout(). Dengan asUser, kelola sesi di aplikasi. Panggil `client.auth.refresh(session.refresh_token)` sebelum kedaluwarsa, ganti kedua token dan buat klien pengguna baru. Dua refresh bersamaan dengan token sama pada satu klien berbagi satu permintaan. Jangan gunakan ulang token lama. Secara default SDK tidak menyimpan sesi ke disk atau mencoba ulang permintaan HTTP.

## MFA

Gunakan Core 0.8.2 atau lebih baru. Login password dan signInWithOAuth melempar MFARequiredError bila diperlukan faktor kedua. Tangani juga galat kode salah dan kedaluwarsa di formulir. Jangan menyimpan objek tantangan dalam log atau penyimpanan browser.

```js
import { createClient, MFARequiredError } from "@superlightbase/sdk"
const client = createClient(location.origin)

async function login(credentials, askForCode) {
  try {
    return await client.auth.login(credentials)
  } catch (error) {
    if (!(error instanceof MFARequiredError)) throw error
    const code = await askForCode()
    return error.verify(code)
  }
}
```

Untuk pendaftaran, gunakan sesi baru dari login. Tampilkan setup.qr langsung sebagai src gambar dengan latar putih dan ruang tepi. Jangan mengirim secret atau uri ke layanan QR eksternal.

```js
const user = client.asUser(session.access_token)
const setup = await user.auth.mfa.enroll()
document.querySelector("#qr").src = setup.qr
// Setelah pengguna memindai dan memasukkan kode enam digit
const { recovery_codes } = await user.auth.mfa.confirm(code)
```

Tampilkan recovery_codes satu kali untuk disimpan pengguna. status() mengembalikan enabled dan remaining. regenerate(code) mengganti seluruh kode pemulihan. disable(code) mencabut semua sesi dan menghapus MFA. Gunakan kode baru untuk setiap operasi. Jika perangkat hilang, gunakan kode pemulihan yang berbeda untuk login dan penonaktifan.

## Login Google dan GitHub

Aktifkan provider dari Studio. Gunakan browser modern pada origin Core yang sama, dengan HTTPS atau loopback. Panggil login dari klik pengguna agar browser mengizinkan popup. SDK tidak memerlukan API key untuk login sosial.

```js
import { createClient } from "@superlightbase/sdk"

const client = createClient(location.origin)
let user
document.querySelector("#google").onclick = async () => {
  try {
    const session = await client.auth.signInWithOAuth("google")
    user = client.auth.manageSession(session)
    console.log(await user.auth.identities())
  } catch (error) {
    console.error(error.message)
  }
}
```

Untuk GitHub gunakan `client.auth.signInWithOAuth("github")`. Bila email sudah terdaftar, masuk dengan metode lama. Dari klik terpisah, panggil `await user.auth.linkIdentity("github")` untuk menautkan identitas dengan email terverifikasi yang sama. Gunakan `await user.auth.unlinkIdentity("github")` untuk melepasnya. Akun harus memiliki password atau provider aktif lain. Pelepasan identitas tidak mencabut sesi yang sudah ada.

signInWithOAuth dan linkIdentity menerima AbortSignal opsional sebagai argumen kedua untuk membatalkan saat menunggu callback. Jika popup ditutup tanpa callback, permintaan bisa menunggu hingga lima menit. Panggil user.dispose() ketika pengelola sesi selesai digunakan.

## Verifikasi dan pemulihan akun

Aktifkan SMTP di Studio terlebih dahulu. Pemanggilan berikut dijalankan pada tahap berbeda di aplikasi. client adalah hasil createClient dan user adalah hasil asUser atau manageSession.

```js
// Pengguna masuk meminta kode verifikasi
await user.auth.requestVerification()

// Setelah pengguna memasukkan kode dari email
await user.auth.verifyEmail(code)
const { verified } = await user.auth.emailStatus()

// Di formulir lupa password
await client.auth.forgotPassword(email)

// Di formulir reset password
await client.auth.resetPassword({email, code: resetCode, password: newPassword})
```

Gunakan kode yang sesuai tujuan dalam 15 menit. Tampilkan pesan permintaan yang sama untuk setiap alamat. Setelah reset, semua sesi dicabut. Bersihkan sesi aplikasi yang tersimpan dan minta pengguna login lagi.

## Sesi otomatis dan pemulihan Realtime

Aktifkan pengelolaan sesi secara eksplisit. Contoh browser ini memakai tabel notes dari examples/notes.sql. Gunakan satu pengelola per sesi.

```js
import { createClient } from "@superlightbase/sdk"

async function watchNotes(email, password, render, onSessionEnd) {
  const client = createClient(location.origin)
  const user = client.auth.restoreSession(sessionStorage) ??
    client.auth.manageSession(await client.auth.login({email, password}), sessionStorage)

  const off = user.auth.onAuthStateChange((event, session) => {
    if (!session) {
      render([])
      onSessionEnd(event)
    }
  })

  const rows = new Map()
  function upsert({record}) {
    rows.set(record.id, record)
    render([...rows.values()])
  }
  const live = await user.realtime("notes")
    .on("SNAPSHOT", ({records}) => {
      rows.clear()
      for (const row of records) rows.set(row.id, row)
      render([...rows.values()])
    })
    .on("INSERT", upsert)
    .on("UPDATE", upsert)
    .on("DELETE", ({key}) => {
      rows.delete(key.id)
      render([...rows.values()])
    })
    .subscribe({reconnect:true, snapshot:true})

  return {
    closed: live.closed,
    logout: () => user.auth.logout(),
    dispose() { off(); live.unsubscribe(); user.dispose() }
  }
}
```

- Tanpa argumen penyimpanan, manageSession memakai memori. sessionStorage menyimpan token yang dapat dibaca JavaScript di origin tersebut. Gunakan hanya pada aplikasi tepercaya. Hindari berbagi atau menyalin sesi lintas tab dan proses. Pemeriksaan pengelola ganda berlaku dalam satu konteks JavaScript dan objek penyimpanan yang sama.
- restoreSession mengembalikan null jika tidak ada sesi. getSession() memberi salinan lokal. Gunakan auth.me() untuk memeriksa identitas ke Core. SDK memakai waktu exp dari JWT untuk menjadwalkan pembaruan, sementara Core memverifikasi token. Pastikan jam perangkat benar.
- Listener menerima INITIAL_SESSION, TOKEN_REFRESHED, SIGNED_OUT atau REFRESH_FAILED. Gunakan user.auth.refresh() untuk rotasi manual pada pengelola yang sama. Jangan memutar token yang sama lewat klien lain. SDK menghapus token tersimpan sebelum rotasi. Jika respons hilang atau rotasi gagal, masuk kembali untuk menghindari penggunaan ulang token.
- logout() meminta pencabutan ke Core dan membersihkan sesi lokal meski permintaan gagal. dispose() menghentikan timer dan koneksi tanpa mencabut sesi di server. Sesi tersimpan tetap tersedia jika tidak sedang dirotasi.
- Rotasi membuka ulang koneksi dengan JWT baru. reconnect mencoba ulang hingga lima kali berturut-turut pada gangguan sementara dengan jeda eksponensial. Penolakan kredensial, kuota dan izin menghentikan langganan. Tangani kegagalan subscribe() dan periksa live.closed untuk penutupan akhir.
- snapshot memerlukan Core 0.7.2 dan memicu SNAPSHOT pada setiap READY, termasuk koneksi pertama. Ganti data lokal dengan records, termasuk bila kosong. Batas 500 baris, 128 KiB per baris dan 2 MiB total. Perubahan di sela koneksi tidak diputar ulang.

## Storage

Siapkan bucket laporan dengan akses upload di Studio. Core memilih penyimpanan lokal atau S3. Hanya klien aplikasi yang dapat mengakses Storage.

```js
const files = slb.storage.from("laporan")
const file = await files.upload("stok.csv", new Blob(["nama,stok\nKopi,3"]))
const page = await files.list({q:"stok", offset:0})
const bytes = await files.download(file.id)
```

Unggah Blob, ArrayBuffer atau Uint8Array berukuran 1 byte sampai 8 MiB. Hasil unduh berupa ArrayBuffer. Halaman memuat hingga 20 file dan penanda more.

## Realtime

```js
const subscription = await slb.realtime("products")
  .on("INSERT", event => console.log(event.record))
  .on("UPDATE", event => console.log(event.record))
  .on("DELETE", event => console.log(event.key))
  .on("MODE", event => console.log(event.mode))
  .subscribe()

// Saat aplikasi selesai memantau tabel
subscription.unsubscribe()
await subscription.closed
```

subscribe() menunggu READY dan mengembalikan mode awal serta jumlah baris terlihat (visible). Perubahan cepat dapat digabung Core. Tanpa opsi reconnect, jika koneksi putus, cek code pada hasil closed, berlangganan lagi dan baca ulang data. Tidak ada replay. Gunakan klien pengguna untuk tabel pribadi.

Respons HTTP gagal menghasilkan SuperlightbaseError dengan status dan retryAfter bila tersedia. Tangani kesalahan jaringan dan validasi masukan secara terpisah.
