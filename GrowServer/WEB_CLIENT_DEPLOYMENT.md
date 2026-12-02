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

## 5. Build client data from the selected GrowServer cache version

The client version is no longer fixed to 1.54. The builder detects the version from the `RTLoader.js` inside the client folder selected by `GROWSERVER_CLIENT_DIR`. To use the client that belongs to the GrowServer cache repository, point it at that repository's `public/play` folder and point `GROWSERVER_ASSETS_DIR` at its matching `public/growtopia` folder.

For the cache currently published in `kangrebahancuy-cmyk/growserver-cache`, the bundled client version is **1.53**. Use the matching client JS/loader and cache assets together; do not combine the 1.53 assets with the 1.54 client from this repository.

### Windows PowerShell

First clone the cache repository next to this repository (only once):

```powershell
cd "D:\program\Downloads\creativegrowtopia_web\New folder"
git clone https://github.com/kangrebahancuy-cmyk/growserver-cache.git
```

Then from the `p-1.54` folder:

```powershell
$cache = (Resolve-Path "..\growserver-cache").Path
$env:GROWSERVER_CLIENT_DIR = Join-Path $cache "public\play"
$env:GROWSERVER_ASSETS_DIR = Join-Path $cache "public\growtopia"

node .\scripts\build-data.mjs --check-only
node .\scripts\build-data.mjs
```

This builds the `.data` beside the selected cache client JS and updates that same JS manifest. For the 1.53 cache, the output is `growserver-cache/public/play/ReGrowtopia-1.53.data` and the matching `ReGrowtopia-1.53.js` manifest is synchronized. The builder recalculates file offsets, total package size, and SHA-256 UUID from the actual cache files; it stops if a manifest file is missing.

If you want the cache's web client to be served by this project, copy the matching `public/play` client files (including `WebLoaderData`, `.js`, and `.wasm`) into the web-client directory configured for your hosting. Keep the JS, WASM, RTLoader, and DATA from the same version together. Do not copy only the `.data` file into the 1.54 client folder.

To use a different cache/client snapshot later, point both environment variables at that snapshot's matching folders. No version number needs to be edited in the builder.

## 6. Start

From `GrowServer/`:

```bash
bun install
bun run setup
bun run start
```

Run Caddy using the configured production Caddyfile (or use `bun run start:local` for local development). Ensure the DNS name in `PUBLIC_DOMAIN` matches the hostname configured in `server.toml`.
