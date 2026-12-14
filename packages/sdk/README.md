# Superlightbase SDK 0.7.0

Klien ESM JavaScript dengan deklarasi TypeScript untuk Core 0.6.1. Gunakan Node.js 22.12+ atau browser modern dari origin Core yang sama. SDK memakai fetch dan WebSocket bawaan. Gunakan HTTPS di luar pengembangan lokal.

## Instalasi lokal

Dari folder paket, jalankan `npm ci && npm test && npm pack`. Di proyek aplikasi, pasang arsip dengan `npm install ./superlightbase-sdk-0.7.0.tgz` setelah menyalinnya ke direktori proyek. Paket ini tidak membutuhkan dependensi runtime.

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

Klien pengguna menyediakan auth.me(), auth.sessions(), auth.revokeSession(id) dan auth.logout(). Kelola sesi di aplikasi. Panggil `client.auth.refresh(session.refresh_token)` sebelum kedaluwarsa, ganti kedua token dan buat klien pengguna baru. Dua refresh bersamaan dengan token sama pada satu klien berbagi satu permintaan. Jangan gunakan ulang token lama. SDK tidak menyimpan sesi ke disk atau mencoba ulang permintaan secara otomatis.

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

subscribe() menunggu READY dan mengembalikan mode awal serta jumlah baris terlihat (visible). Perubahan cepat dapat digabung Core. Jika koneksi putus, cek code pada hasil closed, berlangganan lagi dan baca ulang data. Tidak ada replay. Gunakan klien pengguna untuk tabel pribadi.

Respons HTTP gagal menghasilkan SuperlightbaseError dengan status dan retryAfter bila tersedia. Tangani kesalahan jaringan dan validasi masukan secara terpisah.
