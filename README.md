# CreativeGrowtopia Web + GrowServer

Repository ini menjalankan dua bagian secara lokal di Windows:

- **GrowServer**: game server, login/API, CDN dan (melalui Caddy) HTTPS reverse proxy.
- **CreativeGrowtopia Web**: browser client dari folder \`creativegrowtopia_web/\`.

Client memakai nama file universal:

- \`client.js\`
- \`client.wasm\`
- \`assets.data\`

Ketiga file tersebut harus berasal dari satu build yang sama. Mengganti nama file tidak membuat engine JS/WASM dari build berbeda menjadi kompatibel.

## Persyaratan

- Windows 10/11 64-bit.
- [Bun](https://bun.sh/) versi yang sesuai dengan project (README GrowServer mensyaratkan Bun 1.4+).
- Caddy untuk HTTPS lokal. Script GrowServer akan mencoba menggunakan Caddy yang sudah terpasang atau yang ada di \`GrowServer/.cache/bin\`.
- Browser modern dengan WebAssembly dan SharedArrayBuffer.

Periksa instalasi:

\`\`\`powershell
bun --version
\`\`\`

## 1. Persiapan pertama kali

Buka PowerShell di folder repository (folder yang berisi \`GrowServer\`, \`creativegrowtopia_web\`, \`growtopia\`, dan \`scripts\`).

Install dependency server:

\`\`\`powershell
cd .\GrowServer
bun install
\`\`\`

Buat konfigurasi awal:

\`\`\`powershell
bun run setup --with-caddy
\`\`\`

Perintah setup menyiapkan konfigurasi, TLS, database/migration, item data dan metadata wiki. Proses pertama kali dapat memerlukan waktu dan koneksi internet.

Setelah selesai, periksa file:

\`\`\`text
GrowServer\configs\server.toml
GrowServer\configs\caddy\Caddyfile.dev
GrowServer\.cache\bin\caddy.exe
\`\`\`

Konfigurasi server default untuk local development menggunakan alamat loopback. Jika kamu mengubah alamat/port, sesuaikan dengan konfigurasi client dan firewall.

## 2. Hosts Windows

Untuk local testing dengan domain Growtopia, buka Notepad **Run as administrator**, lalu edit:

\`\`\`text
C:\Windows\System32\drivers\etc\hosts
\`\`\`

Tambahkan baris berikut jika belum ada:

\`\`\`hosts
127.0.0.1 growtopia1.com
127.0.0.1 www.growtopia1.com
127.0.0.1 growtopia2.com
127.0.0.1 www.growtopia2.com
127.0.0.1 localhost
\`\`\`

Simpan file hosts. Jangan menambahkan duplikat jika entri tersebut sudah tersedia. Domain harus diarahkan ke komputer lokal hanya untuk pengujian lokal.

## 3. Menjalankan GrowServer

Klik dua kali:

\`\`\`text
START_GROWSERVER.bat
\`\`\`

Atau dari terminal:

\`\`\`powershell
cd .\GrowServer
bun run start:local
\`\`\`

Mode \`start:local\` menjalankan GrowServer dan mencoba menyalakan Caddy reverse proxy lokal. Caddy dev config melayani web client dan route server pada HTTPS lokal.

Untuk membuka client yang disajikan oleh Caddy, gunakan:

\`\`\`text
https://localhost/
\`\`\`

Jika browser memperingatkan sertifikat lokal, trust root CA milik Caddy pada komputer/browser ini. Jangan menonaktifkan pemeriksaan TLS untuk domain publik.

## 4. Menjalankan Web secara terpisah

Klik dua kali:

\`\`\`text
START_WEB.bat
\`\`\`

Script ini menjalankan static web server Bun pada:

\`\`\`text
http://127.0.0.1:8080/
\`\`\`

Server web ini mengirim header yang dibutuhkan client:

- \`Cross-Origin-Opener-Policy: same-origin\`
- \`Cross-Origin-Embedder-Policy: require-corp\`

Alamat localhost dianggap secure context oleh browser. Jalankan GrowServer terlebih dahulu agar endpoint game/login/CDN tersedia. Untuk jalur lokal terintegrasi yang direkomendasikan, gunakan URL HTTPS Caddy di bagian sebelumnya; jangan menjalankan dua web server pada port yang sama.

Untuk mengganti host/port web:

\`\`\`bat
set WEB_HOST=127.0.0.1
set WEB_PORT=8080
bun run scripts\serve-web.ts
\`\`\`

## 5. Build ulang assets.data

Dari root repository:

\`\`\`powershell
node .\scripts\build-data.mjs --check-only
node .\scripts\build-data.mjs --force
\`\`\`

Builder membaca semua file di \`growtopia/\` secara rekursif dan mengecualikan \`server_data.php\`. Output ditulis ke \`creativegrowtopia_web/\` sebagai \`client.js\`, \`client.wasm\`, dan \`assets.data\`.

Jika client engine input belum tersedia dengan nama universal, builder memerlukan tepat satu file \`ReGrowtopia-*.js\` dan file WASM pasangannya sebagai sumber migrasi. Jangan mencampur file JS dan WASM dari build berbeda.

## 6. Troubleshooting

| Gejala | Pemeriksaan |
|---|---|
| \`bun is not recognized\` | Install Bun, tutup dan buka ulang terminal. |
| Caddy tidak ditemukan | Jalankan \`bun run setup --with-caddy\` dari folder \`GrowServer\`, atau install Caddy. |
| Browser menolak SharedArrayBuffer | Pastikan halaman dibuka melalui HTTPS Caddy atau localhost dan kedua header COOP/COEP ada di Network → Response Headers. |
| Sertifikat lokal ditolak | Trust Caddy local root CA, lalu buka ulang browser. |
| Client gagal mengambil \`client.js\`, \`client.wasm\`, atau \`assets.data\` | Pastikan ketiga file berada di \`creativegrowtopia_web/\` dan nama pada loader sama persis. |
| Server game tidak bisa dihubungi | Periksa \`GrowServer/configs/server.toml\`, hosts file, Caddy, dan UDP port yang dikonfigurasi di \`game.server_ports\`. |
| Data cache tidak ditemukan | Pastikan struktur folder \`growtopia/\` tetap dipertahankan dan CDN route GrowServer berjalan. |

## 7. Port

- TCP 443: HTTPS Caddy local.
- TCP 80: HTTP/HTTPS certificate handling jika digunakan Caddy.
- UDP 17091: game server default; cek \`GrowServer/configs/server.toml\` untuk port aktual.
- TCP 8080: static web server terpisah dari \`START_WEB.bat\`.

## Catatan

- \`START_GROWSERVER.bat\` dan \`START_WEB.bat\` adalah dua proses terpisah.
- Untuk pengalaman lokal yang paling dekat dengan deployment GrowServer, jalankan GrowServer dengan Caddy lalu buka \`https://localhost/\`.
- Jangan membuka halaman client dengan \`file://\`; gunakan HTTP localhost atau HTTPS.
- Jangan mengekspos konfigurasi local testing ke internet tanpa mengubah domain, TLS, alamat server, firewall dan konfigurasi keamanan.
