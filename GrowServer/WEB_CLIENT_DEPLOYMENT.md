# GrowServer + Growtopia Web Client deployment

This repository is a monorepo. Run GrowServer with the working directory set to `GrowServer/`; the web client is served from the sibling `creativegrowtopia_web/` directory and the public CDN cache is served from the sibling `growtopia/` directory.

## 1. Configure the game server

Copy `server.toml.example` to `configs/server.toml` and replace the example values:

- `server.host`: public IP or DNS name reachable by web clients. Never set this to `0.0.0.0`.
- `server.login_domain`: the HTTPS hostname used for GrowID login endpoints.
- `game.server_ports`: ENet game ports; default is UDP 17091.
- `game.switch_sub_server_ip`: public IP/DNS used for server transfers.
- CDN host fields: use the hostname that serves `/growtopia/*`.

For local testing, use `127.0.0.1` for server host and switch IP, and `localhost` for login/CDN hostnames.

## 2. Configure Caddy

The embedded production Caddyfile serves the browser client, proxies server discovery/login/CDN routes, and adds:

If you already ran setup before pulling these changes, an older generated file may exist at `configs/caddy/Caddyfile` and take precedence over the embedded template. Refresh it from the updated template before starting Caddy:

- `Cross-Origin-Opener-Policy: same-origin`
- `Cross-Origin-Embedder-Policy: require-corp`

Linux/macOS:

```bash
mkdir -p configs/caddy
cp src/resources/caddy/Caddyfile configs/caddy/Caddyfile
PUBLIC_DOMAIN=play.example.com caddy run --config configs/caddy/Caddyfile
```

Windows PowerShell:

```powershell
New-Item -ItemType Directory -Force configs/caddy | Out-Null
Copy-Item src/resources/caddy/Caddyfile configs/caddy/Caddyfile -Force
$env:PUBLIC_DOMAIN = "play.example.com"
caddy run --config configs/caddy/Caddyfile
```

Replace `play.example.com` with your actual DNS hostname.

Set `PUBLIC_DOMAIN` to the DNS hostname pointing to the VPS before starting Caddy. Caddy must be able to bind TCP 80 and 443 and obtain a valid certificate. For local testing, use `bun run start:local` and trust Caddy's local root CA in the browser.

The web client is available at `https://PUBLIC_DOMAIN/`. GrowServer's dynamic discovery endpoint is `https://PUBLIC_DOMAIN/growtopia/server_data.php`.

## 3. Cache/CDN assets

The CDN service now checks both `GrowServer/resources/cdn-static` and the monorepo `../growtopia` folder. Requests under `/growtopia/` are mapped against that cache folder. Keep the cache's directory structure intact.

## 4. Network ports

Expose TCP 80/443 for Caddy and UDP 17091 (or every configured `game.server_ports` entry) for ENet. The HTTP reverse proxy does not carry ENet game traffic.

## 5. Version-neutral client and asset package

The web client uses stable filenames and the loader no longer reads a game version string:

- client.js — Emscripten engine loader
- client.wasm — matching WebAssembly engine
- assets.data — package containing every file under the local growtopia/ asset directory, recursively, except server_data.php

The first build migrates the existing ReGrowtopia-*.js and its paired WASM into those stable names. After a successful build, the old versioned input filenames are removed. Future builds use client.js and client.wasm directly. The build does not use an old manifest file list: it generates a fresh manifest from the actual files present in growtopia/, recalculates offsets, total package size, and SHA-256 package UUID.

### Windows PowerShell

Run from the repository root (the folder containing scripts, creativegrowtopia_web, and growtopia):

```powershell
node .\scripts\build-data.mjs --check-only
node .\scripts\build-data.mjs --force
```

No separate growserver-cache clone or environment variables are required when using the growtopia/ directory already in this repository.

Expected output:

```text
creativegrowtopia_web/
  client.js
  client.wasm
  assets.data
  WebLoaderData/
    RTLoader.js
    GameInterstitial.js
```

The loader requests these stable names, so deploy the three files together. Do not rename only the DATA file or mix a WASM from one engine build with a JS from another. The package can contain a different number of assets than an older build; its manifest is generated from the actual folder on every build. This makes asset packaging independent of an old version's manifest, but it does not make different native WASM engines mutually interchangeable.

## 6. Start

From `GrowServer/`:

```bash
bun install
bun run setup
bun run start
```

Run Caddy using the configured production Caddyfile (or use `bun run start:local` for local development). Ensure the DNS name in `PUBLIC_DOMAIN` matches the hostname configured in `server.toml`.
