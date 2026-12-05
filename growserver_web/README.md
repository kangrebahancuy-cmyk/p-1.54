# GrowServer Web (growserver_web/)

Browser client untuk menjalankan **GrowServer** di local — dibuat berdasarkan struktur `example-creative-web/` dan bekerja sama persis seperti `creativegrowtopia_web/`, tetapi seluruh isinya mengarah ke GrowServer: judul halaman "GrowServer Web Client", tombol "Start GrowServer!", `appName` = `GrowServer`, dan tidak ada endpoint CreativePS / ReGrowtopia.

## Isi folder

| File | Fungsi |
|---|---|
| `index.html` | Halaman client. Memuat `WebLoaderData/LocalServer.js` paling awal, lalu `WebLoaderData/GameInterstitial.js`. |
| `WebLoaderData/LocalServer.js` | Penjaga endpoint lokal: menentukan WebSocket game = origin halaman (`wss://<host>/` atau `ws://` di localhost), dan membelokkan setiap WebSocket / fetch / XHR / `window.open` yang masih menuju host pihak ketiga (mis. `*.creativeps.eu`, `growalonegame.com`) ke origin halaman. |
| `WebLoaderData/GameInterstitial.js` | Interstitial mobile (mode landscape / fullscreen), pemeriksaan HTTPS + header COOP/COEP, lalu memuat `RTLoader.js`. |
| `WebLoaderData/RTLoader.js` | Loader Emscripten: meneruskan `LocalServer.websocketUrl` sebagai `Module.websocket.url`, lalu mengunduh `client.js` + `client.wasm` + `assets.data`. |
| `client.js`, `client.wasm`, `assets.data`, `WebLoaderData/game_title.png` | **Hasil build** — dibuat oleh `scripts/build-growserver-web.mjs`, tidak di-commit (lihat `.gitignore`). |

## Build

Dari root repository (pilih node atau bun):

```bash
node scripts/build-growserver-web.mjs
# atau: bun scripts/build-growserver-web.mjs
```

Script ini:

1. menyalin `client.js` + `client.wasm` dari `creativegrowtopia_web/` (engine build universal yang di-commit),
2. menjalankan `scripts/build-data.mjs` dengan `GROWSERVER_CLIENT_DIR=growserver_web` untuk mengemas folder `growtopia/` menjadi `growserver_web/assets.data`,
3. menyalin logo loading screen `WebLoaderData/game_title.png` dari `creativegrowtopia_web/WebLoaderData/`,
4. menjalankan `scripts/patch-client-local.mjs` dengan `GROWSERVER_CLIENT_DIR=growserver_web` agar `client.wasm` tidak lagi mengandung string CreativePS.

## Menjalankan

GrowServer harus berjalan dulu (`./START_GROWSERVER.sh` atau `START_GROWSERVER.bat`). Lalu sajikan folder ini:

```bash
# Linux / macOS
WEB_ROOT=growserver_web bun run scripts/serve-web.ts
```

```bat
:: Windows
set WEB_ROOT=growserver_web
bun run scripts\serve-web.ts
```

Buka `http://localhost:8080/`. Ganti host/port dengan `WEB_HOST` / `WEB_PORT` bila perlu.

Untuk penyajian lewat Caddy (HTTPS, pengalaman paling dekat deployment), ganti root web di `GrowServer/configs/caddy/Caddyfile.dev` dari `creativegrowtopia_web` menjadi `growserver_web`, lalu jalankan ulang GrowServer dan buka `https://localhost/`.

## Lapisan pengaman (sama seperti creativegrowtopia_web)

1. **`WebLoaderData/LocalServer.js`** memaksa endpoint game ke origin halaman dan mengalihkan trafik host pihak ketiga.
2. **`WebLoaderData/RTLoader.js`** meneruskan endpoint itu ke Emscripten sebagai `Module.websocket.url`, sehingga semua trafik ENet masuk ke Caddy / `serve-web.ts` lalu ke bridge WebSocket <-> UDP `127.0.0.1:17012` -> GrowServer.
3. **`scripts/patch-client-local.mjs`** mengganti semua string CreativePS di dalam `client.wasm` (panjang byte sama, WASM tetap valid).

Verifikasi di browser: DevTools -> Console harus muncul `[LocalServer] Game WebSocket endpoint: wss://<host>/` (atau `ws://` di localhost), dan di tab Network tidak ada koneksi ke `creativeps.eu`.

## Catatan

- Jangan membuka halaman ini dengan `file://`; gunakan `http://localhost` atau HTTPS.
- Jika `client.wasm` diganti dengan build baru, jalankan ulang `node scripts/build-growserver-web.mjs` (patcher bersifat idempoten).
- Ketiga file engine (`client.js`, `client.wasm`, `assets.data`) harus berasal dari satu build yang sama; mengganti nama file tidak membuat build berbeda menjadi kompatibel.
