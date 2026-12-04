#!/usr/bin/env bash
# GrowServer Web Client - Local (Linux / macOS)
# Padanan Linux dari START_WEB.bat.
# Memeriksa DNS lokal + server discovery GrowServer, lalu membuka
# client web melalui Caddy HTTPS (bukan static server 127.0.0.1:8080).
set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

echo
echo "============================================================"
echo "  GrowServer Web Client - Local"
echo "============================================================"
echo
echo "This launcher MUST use GrowServer Caddy on HTTPS."
echo "Do not open the client from http://127.0.0.1:8080 because"
echo "that static server bypasses GrowServer server discovery."
echo

if ! command -v curl >/dev/null 2>&1; then
  echo "[ERROR] curl tidak ditemukan."
  echo "  Debian/Ubuntu : sudo apt install curl"
  echo "  Fedora        : sudo dnf install curl"
  echo "  Arch          : sudo pacman -S curl"
  exit 1
fi

# Resolve sebuah hostname menjadi daftar alamat IPv4 (satu per baris).
# getent (Linux) -> python3 (fallback) -> kosong bila tidak bisa.
resolve_ipv4() {
  local name="$1"
  if command -v getent >/dev/null 2>&1; then
    getent ahostsv4 "$name" 2>/dev/null | awk '{print $1}' | sort -u
  elif command -v python3 >/dev/null 2>&1; then
    python3 -c 'import socket, sys
try:
    print(socket.gethostbyname(sys.argv[1]))
except Exception:
    pass' "$name" 2>/dev/null
  fi
}

# client.wasm dibangun untuk server CreativePS (ws.creativeps.eu). Pastikan
# semua endpoint CreativePS sudah diganti ke localhost sebelum client dibuka.
echo "[CHECK] Memeriksa client.wasm (tidak boleh mengarah ke CreativePS)..."
JS_RUNTIME=""
if command -v bun >/dev/null 2>&1; then JS_RUNTIME="bun"
elif command -v node >/dev/null 2>&1; then JS_RUNTIME="node"
fi
if [ -n "$JS_RUNTIME" ]; then
  if ! "$JS_RUNTIME" scripts/patch-client-local.mjs; then
    echo "[ERROR] Gagal mem-patch client.wasm ke server lokal."
    exit 1
  fi
elif grep -qi "creativeps" creativegrowtopia_web/client.wasm; then
  echo "[ERROR] client.wasm masih mengarah ke CreativePS dan Bun/Node tidak ditemukan."
  echo "Jalankan: bun scripts/patch-client-local.mjs"
  exit 1
fi

echo "[CHECK] Memeriksa DNS lokal..."
bad=0
for name in growtopia1.com www.growtopia1.com growtopia2.com www.growtopia2.com login.growserver.test cdn.growserver.test; do
  ips="$(resolve_ipv4 "$name")"
  if [ -z "$ips" ]; then
    echo "[ERROR] ${name} -> TIDAK TERDETEKSI"
    bad=1
  elif ! printf '%s\n' "$ips" | grep -qx "127.0.0.1"; then
    echo "[ERROR] ${name} -> $(printf '%s' "$ips" | tr '\n' ',' | sed 's/,$//')"
    bad=1
  fi
done

if [ "$bad" -ne 0 ]; then
  echo
  echo "[ERROR] DNS hosts belum diarahkan ke 127.0.0.1."
  echo "Edit /etc/hosts dengan sudo:"
  echo "  sudo nano /etc/hosts        (atau: sudoedit /etc/hosts)"
  echo "Tambahkan baris (butuh sudo):"
  echo "  127.0.0.1 growtopia1.com www.growtopia1.com growtopia2.com www.growtopia2.com login.growserver.test cdn.growserver.test"
  echo
  echo "Lokasi file: /etc/hosts"
  exit 1
fi
echo "[OK] Semua domain mengarah ke 127.0.0.1"

echo "[CHECK] Meminta server discovery langsung dari GrowServer..."
TMP="$(mktemp)"
trap 'rm -f "$TMP"' EXIT
if ! curl -k --silent --show-error --fail \
     -A "UbiServices_SDK_2022.Release.9_PC64_ansi_static" \
     --data "protocol=216&version=5.62&platform=0" \
     "https://growtopia1.com/growtopia/server_data.php" > "$TMP"; then
  echo
  echo "[ERROR] Endpoint GrowServer tidak dapat diakses."
  echo "Pastikan START_GROWSERVER.sh sudah berjalan dan Caddy aktif."
  echo "URL tes: https://growtopia1.com/growtopia/server_data.php"
  exit 1
fi

if grep -qi "creativeps" "$TMP"; then
  echo
  echo "[ERROR] Endpoint masih mengembalikan konfigurasi CreativePS:"
  cat "$TMP"
  echo
  echo "Periksa log GrowServer dan konfigurasi Caddy."
  exit 1
fi

if ! grep -q "RTENDMARKERBS1001" "$TMP"; then
  echo
  echo "[ERROR] Respons server discovery tidak valid:"
  cat "$TMP"
  exit 1
fi

echo "[OK] Respons server discovery:"
cat "$TMP"
echo
echo "[OK] Membuka client melalui GrowServer Caddy..."
if command -v xdg-open >/dev/null 2>&1; then
  xdg-open "https://growtopia1.com/" >/dev/null 2>&1 || true
elif command -v open >/dev/null 2>&1; then
  open "https://growtopia1.com/" >/dev/null 2>&1 || true
else
  echo "[INFO] Buka secara manual di browser: https://growtopia1.com/"
fi
