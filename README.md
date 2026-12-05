# CreativeGrowtopia Web + GrowServer

Repository ini menjalankan dua bagian secara lokal di **Windows dan Linux (juga macOS)**:

- **GrowServer**: game server, login/API, CDN dan (melalui Caddy) HTTPS reverse proxy.
- **CreativeGrowtopia Web**: browser client dari folder `creativegrowtopia_web/`.
- **GrowServer Web**: browser client alternatif dari folder `growserver_web/` — alur dan lapisan pengaman sama persis dengan CreativeGrowtopia Web, tetapi seluruh branding/isi-nya mengarah ke GrowServer (lihat bagian 4b).

Client memakai nama file universal:

- `client.js`
- `client.wasm`
- `assets.data`

Ketiga file tersebut harus berasal dari satu build yang sama. Mengganti nama file tidak membuat engine JS/WASM dari build berbeda menjadi kompatibel.

## Launcher lintas platform

| Sistem operasi | Jalankan server | Jalankan client web |
|---|---|---|
| Windows | `START_GROWSERVER.bat` (klik dua kali) | `START_WEB.bat` (klik dua kali) |
| Linux / macOS | `./START_GROWSERVER.sh` | `./START_WEB.sh` |

Skrip `.sh` melakukan hal yang sama dengan `.bat`: cek Bun, install dependency, setup awal, refresh Caddyfile lokal, cek DNS hosts, cek server discovery, lalu membuka client. Kedua skrip adalah dua proses terpisah — jalankan server dulu.

```bash
# Linux / macOS, sekali saja setelah clone:
chmod +x START_GROWSERVER.sh START_WEB.sh
```

## Persyaratan

- **Windows 10/11 64-bit** atau **Linux 64-bit** (Debian/Ubuntu/Fedora/Arch dan sejenisnya; macOS juga didukung).
- [Bun](https://bun.sh/) versi yang sesuai dengan project (README GrowServer mensyaratkan Bun 1.4+).
- Caddy untuk HTTPS lokal. Script GrowServer akan mencoba menggunakan Caddy yang sudah terpasang atau otomatis mengunduhnya ke `GrowServer/.cache/bin`.
- Browser modern dengan WebAssembly dan SharedArrayBuffer.
- `curl` (sudah ada secara default di Windows 10/11 dan hampir semua distro Linux).

Periksa instalasi:

```bash
bun --version
```

Install Bun (jika belum):

```powershell
# Windows (PowerShell):
powershell -c "irm bun.sh/install.ps1 | iex"
```

```bash
# Linux / macOS:
curl -fsSL https://bun.sh/install | bash
```

## 1. Persiapan pertama kali

Buka terminal di folder repository (folder yang berisi `GrowServer`, `creativegrowtopia_web`, `growserver_web`, `growtopia`, dan `scripts`). Perintahnya identik di Windows dan Linux:

```bash
cd GrowServer
bun install
bun run setup --with-caddy
```

Perintah setup menyiapkan konfigurasi, TLS, database/migration, item data dan metadata wiki. Proses pertama kali dapat memerlukan waktu dan koneksi internet.

Setelah selesai, periksa file:

```text
GrowServer/configs/server.toml
GrowServer/configs/caddy/Caddyfile.dev
GrowServer/.cache/bin/caddy.exe    (Windows)
GrowServer/.cache/bin/caddy       (Linux/macOS)
```

Konfigurasi server default untuk local development menggunakan alamat loopback. Jika kamu mengubah alamat/port, sesuaikan dengan konfigurasi client dan firewall.

## 2. File hosts

Domain Growtopia harus diarahkan ke 127.0.0.1 hanya untuk pengujian lokal.

**Windows** — buka Notepad **Run as administrator**, lalu edit:

```text
C:\Windows\System32\drivers\etc\hosts
```

**Linux / macOS** — edit `/etc/hosts` dengan sudo:

```bash
sudo nano /etc/hosts
# atau tambahkan langsung:
echo "127.0.0.1 growtopia1.com www.growtopia1.com growtopia2.com www.growtopia2.com login.growserver.test cdn.growserver.test localhost" | sudo tee -a /etc/hosts
```

Tambahkan baris berikut jika belum ada:

```hosts
127.0.0.1 growtopia1.com
127.0.0.1 www.growtopia1.com
127.0.0.1 growtopia2.com
127.0.0.1 www.growtopia2.com
127.0.0.1 login.growserver.test
127.0.0.1 cdn.growserver.test
127.0.0.1 localhost
```

Simpan file hosts. Jangan menambahkan duplikat jika entri tersebut sudah tersedia.

> **Jangan** menambahkan `ws.creativeps.eu` / `play.creativeps.eu` ke file hosts. Itu tidak dibutuhkan lagi (lihat bagian 2b). Jika sebelumnya sudah ditambahkan, boleh dihapus.

## 2b. Client web hanya ke server lokal (bukan CreativePS)

Build `client.wasm` aslinya dikompilasi untuk server publik **CreativePS** (`ws.creativeps.eu`, `play.creativeps.eu`, `shop.creativeps.eu`). Tanpa perbaikan, browser langsung tersambung ke server CreativePS yang live (ribuan player online), walaupun GrowServer lokal sedang berjalan. Penyebab lamanya: `Module.websocket.url` di `GameInterstitial.js` ditimpa oleh `var Module = {...}` di `RTLoader.js`, sehingga override tidak pernah aktif.

Sekarang ada tiga lapis pengaman:

1. **`creativegrowtopia_web/WebLoaderData/LocalServer.js`** (dimuat paling awal oleh `index.html`) menentukan endpoint WebSocket game = origin halaman (`wss://<host halaman>/`, atau `ws://` pada http://localhost) dan membelokkan setiap WebSocket / fetch / XHR / `window.open` yang mengarah ke `*.creativeps.eu` ke origin halaman.
2. **`RTLoader.js`** meneruskan endpoint itu ke Emscripten sebagai `Module.websocket.url`, jadi seluruh trafik ENet masuk ke Caddy (atau `serve-web.ts`) lalu ke bridge WebSocket <-> UDP `127.0.0.1:17012` -> GrowServer.
3. **`scripts/patch-client-local.mjs`** mengganti semua string CreativePS di dalam `client.wasm` (panjang byte sama, jadi WASM tetap valid):

| Sebelum | Sesudah |
|---|---|
| `ws.creativeps.eu` | `server.localhost` (`*.localhost` selalu = 127.0.0.1, tanpa file hosts) |
| `http://shop.creativeps.eu` | `https://localhost/player/` |
| `play.creativeps.eu`, `shop.creativeps.eu` (teks UI) | `GrowServer (local)` |
| `CreativePS` (teks UI) | `GrowServer` |

`START_WEB.sh` / `START_WEB.bat` menjalankan patcher ini otomatis setiap kali (idempoten). Jika `client.wasm` diganti dengan build baru, jalankan manual:

```bash
node scripts/patch-client-local.mjs           # atau: bun scripts/patch-client-local.mjs
node scripts/patch-client-local.mjs --check   # gagal (exit 1) jika masih ada "creativeps"
```

Verifikasi di browser: buka DevTools -> Console, harus muncul `[LocalServer] Game WebSocket endpoint: wss://<host lokal>/`, dan di tab Network -> WS tidak ada koneksi ke `creativeps.eu`. Untuk menguji bridge lain, tambahkan `?ws=wss://host:port/` pada URL halaman.

Logo pada layar loading sekarang memakai `creativegrowtopia_web/WebLoaderData/game_title.png` (dikonversi dari `growtopia/interface/large/game_title.rttex`), menggantikan `logo.png` (logo Creative Growtopia).

## 3. Menjalankan GrowServer

**Windows** — klik dua kali:

```text
START_GROWSERVER.bat
```

**Linux / macOS**:

```bash
./START_GROWSERVER.sh
```

Atau dari terminal (semua OS, sama saja):

```bash
cd GrowServer
bun run start:local
```

Mode `start:local` menjalankan GrowServer dan mencoba menyalakan Caddy reverse proxy lokal. Caddy dev config melayani web client dan route server pada HTTPS lokal.

**Catatan Linux**: Caddy bind port 443/80 (di bawah 1024) yang butuh izin khusus. Jika Caddy gagal bind port, pilih salah satu:

```bash
# Opsi A - beri capability sekali saja (tanpa sudo tiap run):
sudo setcap 'cap_net_bind_service=+ep' "$(command -v caddy || echo GrowServer/.cache/bin/caddy)"

# Opsi B - jalankan skrip dengan sudo:
sudo -E ./START_GROWSERVER.sh
```

Untuk membuka client yang disajikan oleh Caddy, gunakan:

```text
https://localhost/
```

Jika browser memperingatkan sertifikat lokal, trust root CA milik Caddy pada komputer/browser ini. Jangan menonaktifkan pemeriksaan TLS untuk domain publik.

## 3b. WebSocket <-> UDP ENet Bridge (client web)

Client browser tidak bisa mengirim paket UDP langsung. Client ini memakai build Emscripten: ENet di dalam WASM berjalan di atas socket UDP simulasi Emscripten (SOCKFS) yang transport aslinya **WebSocket**. GrowServer sendiri mendengarkan ENet melalui **UDP**. Keduanya dijembatani oleh komponen bridge:

```text
Browser (client.js + client.wasm)
   |  ENet over WebSocket (wss://<server>:<port>/)
   v
Caddy (terminates WSS, route @websocket)
   |  TCP ke 127.0.0.1:17012
   v
WebSocket <-> UDP ENet Bridge (GrowServer/src/services/websocket-bridge.ts)
   |  ENet datagram UDP 1:1 per pesan WebSocket
   v
GrowServer ENet/UDP 127.0.0.1:2053 (listener khusus client web, "web-2053")
```

Bridge otomatis ikut berjalan saat `bun run start:local` atau `bun run start`. Konfigurasi di `GrowServer/configs/server.toml` bagian `[web]` (contoh lengkap di `GrowServer/server.toml.example`):

- `enabled` (default `true`) — aktif/nonaktifkan bridge.
- `bridge_port` (default `17012`) — TCP port tempat bridge mendengarkan; route `@websocket` di Caddyfile mengarah ke sini.
- `game_host` / `game_port` — tujuan UDP internal (default `127.0.0.1` dan **`2053`**). GrowServer otomatis membuka listener game tambahan di UDP 2053 (lihat catatan protokol di bawah).
- `advertise_port` — port yang dilaporkan ke client web pada relay handshake (default port pertama `game.server_ports`).
- `idle_timeout_ms` (default `300000`) — sesi di-drop jika tidak ada trafik selama ini.

Detail protokol yang diimplementasikan bridge (dipetakan dari `client.js`):

1. Client membuka WebSocket ke `Module.websocket.url` = origin halaman (`wss://<host halaman>/`, diset oleh `LocalServer.js` + `RTLoader.js`). Caddy (`@websocket`) atau `serve-web.ts` meneruskannya ke bridge.
2. Pesan pertama adalah handshake relay 10 byte: `FF FF FF FF "port" <sport BE16>`.
3. Bridge membalas `FF FF FF FF "port" <newport BE16>`; client mengadopsi `<newport>` sebagai port ENet tujuan.
4. Setelah itu setiap pesan biner WebSocket = tepat satu datagram ENet UDP, diteruskan dua arah tanpa diubah (ENet tetap utuh, termasuk enkripsi dan fragmentasi internal ENet).
5. Satu WebSocket = satu peer ENet: tiap sesi punya socket UDP ephemeral sendiri di bridge, jadi balasan game server selalu kembali ke WebSocket yang benar.

Desktop client memakai `server|127.0.0.1` + `port|17091` dari discovery (UDP 17091). Browser selalu memakai WebSocket ke origin halaman (TCP 443 via Caddy, atau port `serve-web.ts`), lalu bridge meneruskannya ke UDP 2053.

### Catatan protokol client web CreativeGrowtopia (hasil test lokal)

Semua ini sudah ditangani GrowServer, dicatat di sini untuk debugging:

1. **Startup flag**: sebelum `server_data.php`, client mengambil `https://growalonegame.com/reEhtkssvWbhygankja.txt` dan hanya lanjut jika isinya `1`. `LocalServer.js` mengarahkan request ini ke origin halaman, lalu GrowServer menjawab `1`.
2. **server_data untuk browser** (User-Agent `Mozilla/...`) memakai format lama tanpa `loginurl`, dengan `type2|1` dan `meta|localhost`. Nilai `server|` harus persis `ws.creativeps.eu`, karena client menolak nama lain (misalnya `server.localhost` tidak pernah membuka socket). Nama ini hanya label: WebSocket tetap ke origin halaman, browser tidak pernah menghubungi host tersebut. Bisa diganti lewat env `GROWSERVER_WEB_SERVER_HOST`.
3. **`type2|1`** membuat client memakai framing ENet "new packet" (prefix 6 byte + CRC32 + kompresi range coder). Dengan `type2|0` paket CONNECT diabaikan server.
4. **Routing header** `BF D4 12 8C CD 67 AF 69 <port LE16>` (paket pertama tiap sesi, untuk proxy CreativePS) dibuang oleh bridge.
5. **Port 2053**: prefix new-packet berisi `acak ^ 2053`, berapa pun port di server_data. ENet host GrowServer membuang paket yang prefix-nya tidak cocok dengan port bind-nya, jadi bridge harus ke host yang bind di UDP 2053.
6. **3 channel ENet**: client meminta 3 channel dan mengirim login di channel 2, jadi listener web dibuat dengan channel limit 3.
7. **XOR payload**: semua paket client → server di-XOR dengan key 17 byte `-_-.PAWG69420.-_-` (lihat `GrowServer/src/game/network/web-client-payload.ts`). Paket server → client tetap plaintext.

**Status saat ini:** login legacy client web sudah ditangani `handleLegacyLogin` di `GrowServer/src/game/server/game-server.ts`. Client web mengirim login format lama (protocol 71: `requestedName|...`, `game_version|-4.46`, tanpa `ltoken`/`token`); server menjawabnya di koneksi yang sama dengan `SetHasGrowID` + SuperMain (`OnSuperMainStartAcceptLogonHrdxs47254722215a`) — format diverifikasi terhadap implementasi referensi client ReGrowtopia 1.50. Login tamu membuat record player guest baru (nama dari `requestedName`), login dengan kredensial GrowID diverifikasi ke tabel akun. `enter_game` dijawab `EnterGame` yang langsung memasukkan client legacy ke world `START`/home world (build ReGrowtopia ditandai `game_version` negatif dan tidak membuka world select sendiri). Jika hash items.dat client berbeda, client meminta `action|refresh_item_data` dan items.dat dikirim lewat paket ENet seperti biasa.

## 3c. Pengalihan trafik client ke server lokal

Build client ini menyematkan host pihak ketiga di dalam mesinnya (`client.wasm`), sehingga tanpa penanganan browser client akan menyambung ke server publik tersebut. Semua trafik kini dialihkan ke asal halaman (Caddy GrowServer lokal) melalui dua lapis di `creativegrowtopia_web/WebLoaderData/` (lapisan ketiga ada di `scripts/patch-client-local.mjs`, lihat bagian 2b):

- `LocalServer.js` — dimuat paling awal oleh `index.html`; menentukan endpoint WebSocket game (origin halaman) dan membelokkan setiap WebSocket / fetch / XHR / `window.open` yang masih menuju host tersemat (`*.creativeps.eu`, `growalonegame.com`, `server.localhost`) ke asal halaman.
- `RTLoader.js` — meneruskan endpoint dari `LocalServer.websocketUrl` ke Emscripten sebagai `Module.websocket.url`, sehingga setiap socket game dari lapisan SOCKFS Emscripten diarahkan ke `wss://<asal-halaman>/`.

Discovery `/growtopia/server_data.php` menerima User-Agent browser karena client web (Emscripten) tidak dapat mengatur header tersebut; respons `server|`/`port|` lokal selalu dipakai. Tidak perlu menambahkan host tersemat ke file hosts.

## 3d. Mengganti logo judul dalam game

Tekstur judul dalam game (`growtopia/interface/large/game_title.rttex` dan `game_title_themed.rttex`) dibuat dari `creativegrowtopia_web/WebLoaderData/logo.png` menggunakan script konversi PNG → RTTEX (pembungkus RTPACK/zlib, RGBA 8-bit, baris tersimpan bottom-up, dimensi pangkat-dua):

```bash
node scripts/png-to-rttex.mjs creativegrowtopia_web/WebLoaderData/logo.png growtopia/interface/large/game_title.rttex --fit 1024x404
node scripts/png-to-rttex.mjs creativegrowtopia_web/WebLoaderData/logo.png growtopia/interface/large/game_title_themed.rttex --fit 1024x404
```

Opsi `--fit WxH` menjaga aspek rasio dan memusatkan gambar di dalam area terpakai WxH. Tanpa `--fit`, tekstur memakai ukuran PNG apa adanya. Setelah mengganti tekstur, bangun ulang paket: `node ./scripts/build-data.mjs --force`.

## 4. Menjalankan Web secara terpisah

**Windows** — klik dua kali:

```text
START_WEB.bat
```

**Linux / macOS**:

```bash
./START_WEB.sh
```

Kedua skrip tidak menjalankan server web sendiri: mereka memeriksa DNS lokal, meminta `server_data.php` langsung dari GrowServer, lalu membuka `https://growtopia1.com/` yang dilayani Caddy (browser dibuka otomatis dengan `start` di Windows / `xdg-open` di Linux).

Untuk web server Bun terpisah (opsional, tanpa Caddy dan tanpa file hosts) — GrowServer tetap harus berjalan:

```bash
bun run scripts/serve-web.ts
```

Lalu buka `http://localhost:8080/`. Server web ini:

- meneruskan WebSocket game ke bridge `ws://127.0.0.1:17012/` (ubah dengan `WS_BRIDGE_URL`),
- mem-proxy `/growtopia/server_data.php` (17900), `/player/*`, `/login*`, `/register*`, `/dashboard*` (17901) dan `/growtopia/*` (17902) seperti Caddyfile.dev,
- mengirim header yang dibutuhkan client:

- `Cross-Origin-Opener-Policy: same-origin`
- `Cross-Origin-Embedder-Policy: require-corp`

Alamat localhost dianggap secure context oleh browser. Jalankan GrowServer terlebih dahulu agar endpoint game/login/CDN tersedia. Untuk jalur lokal terintegrasi yang direkomendasikan, gunakan URL HTTPS Caddy di bagian sebelumnya; jangan menjalankan dua web server pada port yang sama.

Untuk mengganti host/port web:

```bat
:: Windows
set WEB_HOST=127.0.0.1
set WEB_PORT=8080
bun run scripts\serve-web.ts
```

```bash
# Linux / macOS
export WEB_HOST=127.0.0.1
export WEB_PORT=8080
bun run scripts/serve-web.ts
```

## 4b. Website client GrowServer (growserver_web/)

Folder `growserver_web/` adalah browser client untuk menjalankan GrowServer — dibuat berdasarkan struktur `example-creative-web/`, bekerja sama persis seperti `creativegrowtopia_web/` (alur loading `LocalServer.js` -> `GameInterstitial.js` -> `RTLoader.js`, lapisan pengaman, format `client.js`/`client.wasm`/`assets.data`), tetapi seluruh isinya mengarah ke GrowServer: judul "GrowServer Web Client", tombol "Start GrowServer!", `appName` = `GrowServer`, tanpa endpoint CreativePS/ReGrowtopia.

Hanya file sumber (HTML + loader JS) yang di-commit; file engine dibangun dengan satu perintah dari root repository:

```bash
node scripts/build-growserver-web.mjs      # atau: bun scripts/build-growserver-web.mjs
```

Script ini menyalin engine dari `creativegrowtopia_web/`, mengemas `assets.data` dari `growtopia/` (via `build-data.mjs` dengan `GROWSERVER_CLIENT_DIR=growserver_web`), menyalin logo `game_title.png`, lalu mem-patch `client.wasm` agar tidak mengarah ke CreativePS (`patch-client-local.mjs` dengan `GROWSERVER_CLIENT_DIR=growserver_web`).

Menjalankannya (GrowServer harus tetap berjalan):

```bash
WEB_ROOT=growserver_web bun run scripts/serve-web.ts
```

Lalu buka `http://localhost:8080/` (Windows: `set WEB_ROOT=growserver_web`). Untuk penyajian lewat Caddy, ganti root web di `GrowServer/configs/caddy/Caddyfile.dev` menjadi `growserver_web`. Detail lengkap: `growserver_web/README.md`.

## 5. Build ulang assets.data

Dari root repository (sama di semua OS):

```bash
node ./scripts/build-data.mjs --check-only
node ./scripts/build-data.mjs --force
```

Builder membaca semua file di `growtopia/` secara rekursif dan mengecualikan `server_data.php`. Output ditulis ke `creativegrowtopia_web/` sebagai `client.js`, `client.wasm`, dan `assets.data`. Untuk mengarahkan output ke `growserver_web/`, set `GROWSERVER_CLIENT_DIR=growserver_web` (atau cukup jalankan `scripts/build-growserver-web.mjs`).

Jika client engine input belum tersedia dengan nama universal, builder memerlukan tepat satu file `ReGrowtopia-*.js` dan file WASM pasangannya sebagai sumber migrasi. Jangan mencampur file JS dan WASM dari build berbeda.

## 6. Troubleshooting

| Gejala | Pemeriksaan |
|---|---|
| `bun is not recognized` / `bun: command not found` | Install Bun, tutup dan buka ulang terminal. Linux: `curl -fsSL https://bun.sh/install \| bash` lalu reload shell. |
| Caddy tidak ditemukan | Jalankan `bun run setup --with-caddy` dari folder `GrowServer`, atau install Caddy. |
| Linux: Caddy gagal bind port 443/80 | `sudo setcap 'cap_net_bind_service=+ep' "$(command -v caddy \|\| echo GrowServer/.cache/bin/caddy)"` atau `sudo -E ./START_GROWSERVER.sh`. |
| Linux: `Permission denied` saat menjalankan `.sh` | `chmod +x START_GROWSERVER.sh START_WEB.sh`. |
| Linux: `curl` / `getent` tidak ada | `sudo apt install curl` (atau sesuai distro); START_WEB.sh juga otomatis fallback ke `python3` untuk cek DNS. |
| `Failed to start server. Is port 17900 in use?` / `required port(s) are not available` | Biasanya GrowServer lama masih berjalan (jendela lain, `START_GROWSERVER`, atau sisa `bun run dev` sebelumnya). Pesan error sekarang menyebut nama proses dan PID-nya. Windows: `netstat -ano \| findstr :17900` lalu `taskkill /PID <PID> /F` (atau `taskkill /IM bun.exe /F` untuk menutup semua Bun). Jika tidak ada proses tapi port tetap ditolak, port masuk rentang yang dicadangkan Hyper-V/WSL2/Docker (`netsh interface ipv4 show excludedportrange protocol=tcp`): jalankan terminal Administrator, `net stop winnat` lalu `net start winnat`. Port yang dipakai: TCP 17900, 17901, 17902, 17012. |
| Browser menolak SharedArrayBuffer | Pastikan halaman dibuka melalui HTTPS Caddy atau localhost dan kedua header COOP/COEP ada di Network → Response Headers. |
| Sertifikat lokal ditolak | Trust Caddy local root CA, lalu buka ulang browser. |
| Client gagal mengambil `client.js`, `client.wasm`, atau `assets.data` | Pastikan ketiga file berada di folder client (`creativegrowtopia_web/` atau `growserver_web/`) dan nama pada loader sama persis. Untuk `growserver_web/` jalankan dulu `node scripts/build-growserver-web.mjs`. |
| Server game tidak bisa dihubungi | Periksa `GrowServer/configs/server.toml`, hosts file, Caddy, dan UDP port yang dikonfigurasi di `game.server_ports`. |
| Data cache tidak ditemukan | Pastikan struktur folder `growtopia/` tetap dipertahankan dan CDN route GrowServer berjalan. |

## 7. Port

- TCP 443: HTTPS Caddy local.
- TCP 80: HTTP/HTTPS certificate handling jika digunakan Caddy.
- UDP 17091: game server default; cek `GrowServer/configs/server.toml` untuk port aktual.
- UDP 2053: listener game khusus client web (tujuan bridge); hanya dipakai lokal oleh bridge.
- TCP 17012: WebSocket <-> UDP ENet bridge untuk client web; route `@websocket` Caddy mem-proxy WSS ke port ini.
- TCP 8080: static web server terpisah dari `serve-web.ts` (opsional).

## Catatan

- `START_GROWSERVER` dan `START_WEB` (`.bat` di Windows, `.sh` di Linux/macOS) adalah dua proses terpisah.
- Untuk pengalaman lokal yang paling dekat dengan deployment GrowServer, jalankan GrowServer dengan Caddy lalu buka `https://localhost/`.
- Jangan membuka halaman client dengan `file://`; gunakan HTTP localhost atau HTTPS.
- Jangan mengekspos konfigurasi local testing ke internet tanpa mengubah domain, TLS, alamat server, firewall dan konfigurasi keamanan.
