@echo off
setlocal
title GrowServer - Local Development

cd /d "%~dp0GrowServer"
if not exist "package.json" (
  echo [ERROR] Folder GrowServer atau package.json tidak ditemukan.
  pause
  exit /b 1
)

where bun >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Bun belum terpasang atau belum ada di PATH.
  echo Install Bun dari https://bun.sh/ lalu buka terminal baru.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [INFO] Dependency belum terpasang. Menjalankan bun install...
  bun install
  if errorlevel 1 (
    echo [ERROR] bun install gagal.
    pause
    exit /b 1
  )
)

if not exist "configs\server.toml" (
  echo [INFO] Konfigurasi belum ada. Menjalankan setup awal.
  echo [INFO] Setup awal dapat memerlukan koneksi internet dan waktu.
  bun run setup --with-caddy
  if errorlevel 1 (
    echo [ERROR] Setup GrowServer gagal.
    pause
    exit /b 1
  )
)

rem Always refresh the generated local Caddyfile from the repository template.
rem ensureCaddyfile() otherwise keeps using an older configs\caddy\Caddyfile.dev.
if not exist "configs\caddy" mkdir "configs\caddy"
if exist "configs\caddy\Caddyfile.dev" (
  copy /Y "configs\caddy\Caddyfile.dev" "configs\caddy\Caddyfile.dev.backup" >nul
)
copy /Y "src\resources\caddy\Caddyfile.dev" "configs\caddy\Caddyfile.dev" >nul
if errorlevel 1 (
  echo [ERROR] Gagal memperbarui configs\caddy\Caddyfile.dev.
  pause
  exit /b 1
)

echo.
echo [INFO] Starting GrowServer with local Caddy HTTPS...
echo [INFO] Client URL: https://growtopia1.com/
echo [INFO] Jalankan START_WEB.bat di jendela lain setelah server siap.
echo [INFO] Tekan Ctrl+C pada jendela ini untuk menghentikan server.
echo.
bun run start:local
if errorlevel 1 (
  echo.
  echo [ERROR] GrowServer berhenti dengan error. Periksa log di atas.
  pause
)
endlocal
