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

## 5. Important distinction: CDN cache vs Emscripten preload package

The `growtopia/` folder is the individual asset/CDN cache used by GrowServer. The browser build's `ReGrowtopia-1.54.js` separately declares an Emscripten preload package named `ReGrowtopia-1.54.data` with a fixed expected size and package UUID. Serving the CDN folder does not automatically create that binary preload package. If the client still reports a failed game-data download, verify that the exact matching `.data` package exists beside the generated JS/WASM files, or rebuild the package and update the generated loader metadata together. Do not rename an arbitrary cache folder to `.data`.

## 5. GrowServer cache vs Emscripten client package

GrowServer's `growtopia/` cache is the source of truth for CDN assets. It is not the CreativePS cache, and its individual file sizes can differ from values embedded in a separately built client manifest. Do not copy CreativePS package offsets or rename a CreativePS `.data` file to make it look like a GrowServer package.

The web client still needs one Emscripten preload file named `ReGrowtopia-1.54.data`. The builder now reads the client 1.54 file list, takes the matching files from the GrowServer cache, recalculates every manifest `start`/`end` offset, recomputes `remote_package_size` and the SHA-256 `package_uuid`, then writes the matching `.data` file. This keeps the client manifest and package aligned with the actual GrowServer assets.

If the cache is in this repository's root `growtopia/` directory:

```powershell
node .\\scripts\\build-data.mjs --check-only
node .\\scripts\\build-data.mjs
```

If you cloned `kangrebahancuy-cmyk/growserver-cache` next to this repository and want to use its `public/growtopia` directory:

```powershell
$env:GROWSERVER_ASSETS_DIR = (Resolve-Path "..\\growserver-cache\\public\\growtopia").Path
node .\\scripts\\build-data.mjs --check-only
node .\\scripts\\build-data.mjs
```

The build updates both `creativegrowtopia_web/ReGrowtopia-1.54.js` and `creativegrowtopia_web/ReGrowtopia-1.54.data`. Commit or deploy both together. If the cache changes later, rerun the builder; use `--force` to replace an existing `.data` file. The builder stops if any filename from the 1.54 client manifest is missing. It intentionally does not silently substitute unrelated files.

## 6. Start

From `GrowServer/`:

```bash
bun install
bun run setup
bun run start
```

Run Caddy using the configured production Caddyfile (or use `bun run start:local` for local development). Ensure the DNS name in `PUBLIC_DOMAIN` matches the hostname configured in `server.toml`.
