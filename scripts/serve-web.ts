import { extname, join, normalize, resolve, sep } from "node:path";
import { existsSync, statSync } from "node:fs";

// WEB_ROOT lets you serve another client folder (e.g. a test build with its own assets.data).
const ROOT = resolve(process.env.WEB_ROOT || join(import.meta.dir, "..", "creativegrowtopia_web"));
const HOST = process.env.WEB_HOST || "127.0.0.1";
const PORT = Number(process.env.WEB_PORT || 8080);

// Local GrowServer services (same routes as GrowServer Caddyfile.dev), so the
// client can be tested on http://localhost:<WEB_PORT>/ without Caddy or hosts
// entries. The game WebSocket (LocalServer.js -> ws://<page host>/) is piped to
// the WebSocket <-> UDP ENet bridge; nothing is ever sent to CreativePS.
const GROWSERVER_HOST = process.env.GROWSERVER_HOST || "127.0.0.1";
const BRIDGE_URL = process.env.WS_BRIDGE_URL || `ws://${GROWSERVER_HOST}:${process.env.WS_BRIDGE_PORT || 17012}/`;
const PROXY_ROUTES: Array<{ match: (path: string) => boolean; port: number }> = [
  { match: (p) => p === "/growtopia/server_data.php", port: 17900 },
  { match: (p) => p === "/reEhtkssvWbhygankja.txt", port: 17900 }, // web client discovery (see LocalServer.js)
  { match: (p) => p.startsWith("/player/"), port: 17901 },
  { match: (p) => p.startsWith("/login"), port: 17901 },
  { match: (p) => p.startsWith("/register"), port: 17901 },
  { match: (p) => p.startsWith("/dashboard"), port: 17901 },
  { match: (p) => p.startsWith("/growtopia/"), port: 17902 },
];

const SECURITY_HEADERS = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "X-Content-Type-Options": "nosniff",
};

interface BridgeSocketData {
  upstream: WebSocket | null;
  pending: Array<string | ArrayBuffer | Uint8Array>;
}

async function proxyHttp(request: Request, url: URL, port: number): Promise<Response> {
  const target = `http://${GROWSERVER_HOST}:${port}${url.pathname}${url.search}`;
  const headers = new Headers(request.headers);
  headers.set("host", url.host);
  try {
    const upstream = await fetch(target, {
      method: request.method,
      headers,
      body: request.method === "GET" || request.method === "HEAD" ? undefined : await request.arrayBuffer(),
      redirect: "manual",
    });
    const responseHeaders = new Headers(upstream.headers);
    for (const [key, value] of Object.entries(SECURITY_HEADERS)) responseHeaders.set(key, value);
    responseHeaders.delete("content-encoding");
    responseHeaders.delete("content-length");
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
  } catch (error) {
    return new Response(`GrowServer service on port ${port} is not reachable. Start GrowServer first.\n`, {
      status: 502,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".data": "application/octet-stream",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".xml": "application/xml",
  ".yaml": "text/yaml; charset=utf-8",
};

if (!existsSync(join(ROOT, "index.html"))) {
  console.error("Web client not found: " + ROOT);
  process.exit(1);
}

const server = Bun.serve<BridgeSocketData, never>({
  hostname: HOST,
  port: PORT,
  async fetch(request, serverObj) {
    const url = new URL(request.url);

    // Game WebSocket (ENet over SOCKFS) -> local WebSocket <-> UDP bridge.
    if (request.headers.get("upgrade")?.toLowerCase() === "websocket") {
      const requested = request.headers.get("sec-websocket-protocol");
      const protocol = requested?.split(",").map((value) => value.trim()).find((value) => value === "binary");
      const upgraded = serverObj.upgrade(request, {
        data: { upstream: null, pending: [] },
        headers: protocol ? { "Sec-WebSocket-Protocol": protocol } : undefined,
      });
      return upgraded ? undefined : new Response("WebSocket upgrade failed", { status: 400 });
    }

    const route = PROXY_ROUTES.find((entry) => entry.match(url.pathname));
    if (route) return proxyHttp(request, url, route.port);
    let pathname: string;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      return new Response("Bad request", { status: 400 });
    }

    const relativePath = normalize(pathname.replace(/^[\/\\]+/, ""));
    const filePath = resolve(ROOT, relativePath || "index.html");
    if (filePath !== ROOT && !filePath.startsWith(ROOT + sep)) {
      return new Response("Forbidden", { status: 403 });
    }

    let target = filePath;
    if (existsSync(target) && statSync(target).isDirectory()) target = join(target, "index.html");
    if (!existsSync(target) || !statSync(target).isFile()) {
      return new Response("Not found: " + pathname, { status: 404 });
    }

    const headers = new Headers({
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-cache",
      "Content-Type": MIME[extname(target).toLowerCase()] || "application/octet-stream",
    });
    return new Response(Bun.file(target), { headers });
  },
  websocket: {
    open(ws) {
      const upstream = new WebSocket(BRIDGE_URL);
      upstream.binaryType = "arraybuffer";
      ws.data.upstream = upstream;
      upstream.onopen = () => {
        for (const message of ws.data.pending) upstream.send(message);
        ws.data.pending = [];
      };
      upstream.onmessage = (event) => {
        ws.send(event.data instanceof ArrayBuffer ? new Uint8Array(event.data) : event.data);
      };
      upstream.onclose = () => ws.close();
      upstream.onerror = () => {
        console.error("[ws] WebSocket bridge not reachable at " + BRIDGE_URL + " (is GrowServer running?)");
        ws.close();
      };
    },
    message(ws, message) {
      const upstream = ws.data.upstream;
      if (upstream && upstream.readyState === WebSocket.OPEN) upstream.send(message);
      else ws.data.pending.push(message);
    },
    close(ws) {
      try {
        ws.data.upstream?.close();
      } catch {}
    },
  },
});

console.log("GrowServer Web Client is running");
console.log("Web root: " + ROOT);
console.log("URL: http://" + HOST + ":" + server.port);
console.log("COOP: same-origin | COEP: require-corp");
console.log("Game WebSocket -> " + BRIDGE_URL + " | GrowServer HTTP -> " + GROWSERVER_HOST + ":17900/17901/17902");
console.log("Press Ctrl+C to stop.");
