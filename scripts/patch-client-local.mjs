#!/usr/bin/env node
/**
 * Removes every hardcoded CreativePS endpoint from the web client binary so the
 * browser client can only talk to the local GrowServer.
 *
 * The CreativeGrowtopia build ships with these strings compiled into
 * creativegrowtopia_web/client.wasm:
 *
 *   ws.creativeps.eu            -> ENet-over-WebSocket game server (live, ~4000 players)
 *   http://shop.creativeps.eu   -> "Creative Coins" shop link
 *   play.creativeps.eu - ...    -> window/status text
 *   CreativePS                  -> UI text
 *
 * Each string is replaced IN PLACE with a value of exactly the same byte length,
 * so the WebAssembly data segments keep their size/offsets and the module stays
 * valid. `*.localhost` always resolves to the loopback address in modern browsers
 * (RFC 6761), so no hosts-file entry is required for `server.localhost`.
 *
 * The page-side shim (WebLoaderData/LocalServer.js) additionally redirects every
 * game WebSocket to the page origin, so even an unpatched binary cannot reach
 * CreativePS. This script is idempotent; run it again after replacing client.wasm.
 *
 * Usage (from the repository root, works with node or bun):
 *   node scripts/patch-client-local.mjs            # patch creativegrowtopia_web/client.wasm
 *   GROWSERVER_CLIENT_DIR=growserver_web node scripts/patch-client-local.mjs
 *                                                  # patch growserver_web/client.wasm
 *   node scripts/patch-client-local.mjs --check    # exit 1 if CreativePS strings remain
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// GROWSERVER_CLIENT_DIR selects the client folder to patch; the default is the
// CreativeGrowtopia client (also used by START_WEB.sh / START_WEB.bat).
const CLIENT_DIR = resolve(process.env.GROWSERVER_CLIENT_DIR || join(ROOT, "creativegrowtopia_web"));
const WASM = join(CLIENT_DIR, "client.wasm");

/** Longest/most specific first. Every pair MUST have the same byte length. */
const REPLACEMENTS = [
  ["http://shop.creativeps.eu", "https://localhost/player/"],
  ["shop.creativeps.eu", "GrowServer (local)"],
  ["play.creativeps.eu", "GrowServer (local)"],
  ["ws.creativeps.eu", "server.localhost"],
  ["CreativePS", "GrowServer"],
];

for (const [from, to] of REPLACEMENTS) {
  if (Buffer.byteLength(from) !== Buffer.byteLength(to)) {
    throw new Error(`Replacement length mismatch: "${from}" -> "${to}"`);
  }
}

const checkOnly = process.argv.includes("--check");

if (!existsSync(WASM)) {
  console.error("[ERROR] client.wasm tidak ditemukan: " + WASM);
  process.exit(1);
}

const data = readFileSync(WASM);
const LEFTOVER = /creativeps/i;

function countLeftovers(buffer) {
  // latin1 keeps a 1:1 byte <-> char mapping, so indexes match the binary.
  const text = buffer.toString("latin1");
  const matches = text.match(new RegExp(LEFTOVER.source, "gi"));
  return matches ? matches.length : 0;
}

if (checkOnly) {
  const left = countLeftovers(data);
  if (left > 0) {
    console.error(`[ERROR] client.wasm masih berisi ${left} referensi CreativePS (${WASM}).`);
    console.error("        Jalankan: node scripts/patch-client-local.mjs");
    process.exit(1);
  }
  console.log("[OK] client.wasm tidak berisi referensi CreativePS (" + WASM + ").");
  process.exit(0);
}

let total = 0;
for (const [from, to] of REPLACEMENTS) {
  const needle = Buffer.from(from, "latin1");
  const replacement = Buffer.from(to, "latin1");
  let count = 0;
  let index = data.indexOf(needle);
  while (index !== -1) {
    replacement.copy(data, index);
    count++;
    index = data.indexOf(needle, index + needle.length);
  }
  if (count) console.log(`[PATCH] "${from}" -> "${to}" (${count}x)`);
  total += count;
}

const left = countLeftovers(data);
if (total > 0) {
  writeFileSync(WASM, data);
  console.log(`[OK] client.wasm dipatch (${total} penggantian, ${WASM}).`);
} else {
  console.log("[OK] client.wasm sudah bersih, tidak ada yang diubah (" + WASM + ").");
}

if (left > 0) {
  console.error(`[WARN] Masih ada ${left} referensi "creativeps" yang tidak dikenali di client.wasm.`);
  process.exit(1);
}
