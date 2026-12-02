@echo off
setlocal
title CreativeGrowtopia Web Client

cd /d "%~dp0"
if not exist "creativegrowtopia_web\index.html" (
  echo [ERROR] creativegrowtopia_web\index.html tidak ditemukan.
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

if not exist "creativegrowtopia_web\client.js" (
  echo [WARNING] client.js belum ditemukan.
)
if not exist "creativegrowtopia_web\client.wasm" (
  echo [WARNING] client.wasm belum ditemukan.
)
if not exist "creativegrowtopia_web\assets.data" (
  echo [WARNING] assets.data belum ditemukan.
)

set WEB_HOST=127.0.0.1
set WEB_PORT=8080

echo.
echo [INFO] Starting CreativeGrowtopia Web...
echo [INFO] URL: http://127.0.0.1:8080/
echo [INFO] COOP/COEP headers are enabled by the Bun web server.
echo [INFO] GrowServer must be started separately with START_GROWSERVER.bat.
echo [INFO] Press Ctrl+C to stop.
echo.
start "" http://127.0.0.1:8080/
bun run scripts\serve-web.ts
if errorlevel 1 (
  echo.
  echo [ERROR] Web server stopped with an error.
  pause
)
endlocal
