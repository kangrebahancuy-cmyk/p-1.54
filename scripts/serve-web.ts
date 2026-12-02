import { extname, join, normalize, resolve, sep } from "node:path";
import { existsSync, statSync } from "node:fs";

const ROOT = resolve(import.meta.dir, "..", "creativegrowtopia_web");
const HOST = process.env.WEB_HOST || "127.0.0.1";
const PORT = Number(process.env.WEB_PORT || 8080);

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

const server = Bun.serve({
  hostname: HOST,
  port: PORT,
  async fetch(request) {
    const url = new URL(request.url);
    let pathname: string;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      return new Response("Bad request", { status: 400 });
    }

    const relativePath = normalize(pathname.replace(/^[/\\]+/, ""));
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
});

console.log("CreativeGrowtopia Web Client is running");
console.log("URL: http://" + HOST + ":" + server.port);
console.log("COOP: same-origin | COEP: require-corp");
console.log("Press Ctrl+C to stop.");
