@echo off
setlocal EnableExtensions
title GrowServer Web Client

cd /d "%~dp0"

echo.
echo ============================================================
echo   GrowServer Web Client - Local
echo ============================================================
echo.
echo This launcher MUST use GrowServer Caddy on HTTPS.
echo Do not open the client from http://127.0.0.1:8080 because
echo that static server bypasses GrowServer server discovery.
echo.

where curl.exe >nul 2>nul
if errorlevel 1 (
  echo [ERROR] curl.exe tidak ditemukan.
  pause
  exit /b 1
)

rem client.wasm dibangun untuk server CreativePS (ws.creativeps.eu). Pastikan
rem semua endpoint CreativePS sudah diganti ke localhost sebelum client dibuka.
echo [CHECK] Memeriksa client.wasm (tidak boleh mengarah ke CreativePS)...
set "JS_RUNTIME="
where bun >nul 2>nul && set "JS_RUNTIME=bun"
if not defined JS_RUNTIME where node >nul 2>nul && set "JS_RUNTIME=node"
if not defined JS_RUNTIME (
  echo [ERROR] Bun/Node tidak ditemukan untuk memeriksa client.wasm.
  pause
  exit /b 1
)
%JS_RUNTIME% scripts\patch-client-local.mjs
if errorlevel 1 (
  echo [ERROR] Gagal mem-patch client.wasm ke server lokal.
  pause
  exit /b 1
)

echo [CHECK] Memeriksa DNS lokal...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$names=@('growtopia1.com','www.growtopia1.com','growtopia2.com','www.growtopia2.com','login.growserver.test','cdn.growserver.test'); $bad=@(); foreach($name in $names){ try { $addresses=[System.Net.Dns]::GetHostAddresses($name); $found=$false; foreach($address in $addresses){ if($address.IPAddressToString -eq '127.0.0.1'){ $found=$true } }; if(-not $found){ $bad += ($name + ' -> ' + (($addresses | ForEach-Object { $_.IPAddressToString }) -join ',')) } } catch { $bad += ($name + ' -> TIDAK TERDETEKSI') } }; if($bad.Count -gt 0){ foreach($item in $bad){ Write-Host ('[ERROR] ' + $item) }; exit 1 } else { Write-Host '[OK] Semua domain mengarah ke 127.0.0.1' }"
if errorlevel 1 (
  echo.
  echo [ERROR] DNS hosts belum diarahkan ke 127.0.0.1.
  echo Pastikan file hosts berisi teks biasa, tanpa tanda kurung atau URL:
  echo 127.0.0.1 growtopia1.com www.growtopia1.com growtopia2.com www.growtopia2.com login.growserver.test cdn.growserver.test
  echo.
  echo Lokasi: C:\Windows\System32\drivers\etc\hosts
  pause
  exit /b 1
)

echo [CHECK] Meminta server discovery langsung dari GrowServer...
curl.exe -k --silent --show-error --fail -A "UbiServices_SDK_2022.Release.9_PC64_ansi_static" --data "protocol=216&version=5.62&platform=0" "https://growtopia1.com/growtopia/server_data.php" > "%TEMP%\growserver-server-data.txt"
if errorlevel 1 (
  echo.
  echo [ERROR] Endpoint GrowServer tidak dapat diakses.
  echo Pastikan START_GROWSERVER.bat sudah berjalan dan Caddy aktif.
  echo URL tes: https://growtopia1.com/growtopia/server_data.php
  pause
  exit /b 1
)

findstr /I /C:"creativeps" "%TEMP%\growserver-server-data.txt" >nul
if not errorlevel 1 (
  echo.
  echo [ERROR] Endpoint masih mengembalikan konfigurasi CreativePS:
  type "%TEMP%\growserver-server-data.txt"
  echo.
  echo Periksa log GrowServer dan konfigurasi Caddy.
  pause
  exit /b 1
)

findstr /C:"RTENDMARKERBS1001" "%TEMP%\growserver-server-data.txt" >nul
if errorlevel 1 (
  echo.
  echo [ERROR] Respons server discovery tidak valid:
  type "%TEMP%\growserver-server-data.txt"
  pause
  exit /b 1
)

echo [OK] Respons server discovery:
type "%TEMP%\growserver-server-data.txt"
echo.
echo [OK] Membuka client melalui GrowServer Caddy...
start "" "https://growtopia1.com/"
endlocal
