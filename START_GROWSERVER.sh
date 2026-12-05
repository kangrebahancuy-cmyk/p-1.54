#!/usr/bin/env bash
# GrowServer - Local Development (Linux / macOS)
# Padanan Linux dari START_GROWSERVER.bat.
# Menjalankan GrowServer (Bun) + Caddy HTTPS lokal, termasuk
# WebSocket <-> UDP ENet bridge untuk client web.
set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR/GrowServer" || { echo "[ERROR] Folder GrowServer tidak ditemukan."; exit 1; }

if [ ! -f "package.json" ]; then
  echo "[ERROR] Folder GrowServer atau package.json tidak ditemukan."
  exit 1
fi

if ! command -v bun >/dev/null 2>&1; then
  echo "[ERROR] Bun belum terpasang atau belum ada di PATH."
  echo "Install Bun dari https://bun.sh/ :"
  echo "  curl -fsSL https://bun.sh/install | bash"
  echo "lalu buka terminal baru atau reload shell."
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "[INFO] Dependency belum terpasang. Menjalankan bun install..."
  bun install || { echo "[ERROR] bun install gagal."; exit 1; }
fi

if [ ! -f "configs/server.toml" ]; then
  echo "[INFO] Konfigurasi belum ada. Menjalankan setup awal."
  echo "[INFO] Setup awal dapat memerlukan koneksi internet dan waktu."
  bun run setup --with-caddy || { echo "[ERROR] Setup GrowServer gagal."; exit 1; }
fi

# Always refresh the generated local Caddyfile from the repository template.
# ensureCaddyfile() otherwise keeps using an older configs/caddy/Caddyfile.dev.
mkdir -p "configs/caddy"
if [ -f "configs/caddy/Caddyfile.dev" ]; then
  cp -f "configs/caddy/Caddyfile.dev" "configs/caddy/Caddyfile.dev.backup"
fi
if ! cp -f "src/resources/caddy/Caddyfile.dev" "configs/caddy/Caddyfile.dev"; then
  echo "[ERROR] Gagal memperbarui configs/caddy/Caddyfile.dev."
  exit 1
fi

# Linux: Caddy perlu izin untuk bind port 443/80 (di bawah 1024).
# Jika Caddy gagal bind, jalankan salah satu dari:
#   sudo setcap 'cap_net_bind_service=+ep' "$(command -v caddy || echo GrowServer/.cache/bin/caddy)"
# atau jalankan ulang skrip ini dengan: sudo -E ./START_GROWSERVER.sh

echo
echo "[INFO] Starting GrowServer with local Caddy HTTPS..."
echo "[INFO] Client URL: https://growtopia1.com/"
echo "[INFO] Jalankan START_WEB.sh di jendela lain setelah server siap."
echo "[INFO] Tekan Ctrl+C pada jendela ini untuk menghentikan server."
echo
exec bun run start:local
