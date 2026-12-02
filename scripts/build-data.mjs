#!/usr/bin/env node
/**
 * Build the Emscripten .data package for the local Growtopia web client.
 *
 * Reads the file manifest (filenames + byte offsets) embedded in
 * creativegrowtopia_web/ReGrowtopia-<version>.js and concatenates the matching
 * files from ./growtopia in manifest order. It does NOT rename the folder.
 *
 * Usage:
 *   node scripts/build-data.mjs
 *   node scripts/build-data.mjs --force
 */
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CLIENT_DIR = join(ROOT, "creativegrowtopia_web");
const ASSETS_DIR = join(ROOT, "growtopia");
const CLIENT_NAME = "ReGrowtopia";

function detectVersion(source) {
  return source.match(/var gameVersion = "([^"]+)"/)?.[1] || "";
}

function extractPackageMetadata(source) {
  const marker = "})({files:";
  const markerIndex = source.indexOf(marker);
  if (markerIndex < 0) {
    throw new Error('Manifest paket tidak ditemukan di file client JS (marker "})({files:" tidak ada).');
  }

  const start = markerIndex + 3;
  let depth = 0;
  let end = -1;
  let inString = false;
  let quote = "";

  for (let i = start; i < source.length; i++) {
    const char = source[i];
    if (inString) {
      if (char === "\\\\") {
        i++;
        continue;
      }
      if (char === quote) inString = false;
      continue;
    }
    if (char === '"' || char === "'") {
      inString = true;
      quote = char;
    } else if (char === "{") {
      depth++;
    } else if (char === "}") {
      depth--;
      if (depth === 0) {
        end = i + 1;
        break;
      }
    }
  }

  if (end < 0) throw new Error("Manifest paket tidak tertutup dengan benar.");
  const literal = source.slice(start, end);

  // The embedded manifest is a JS object literal, not JSON. Reject executable
  // syntax before parsing it. The source JS must be the matching trusted client.
  if (/[\\r\\n;=()]|\\bfunction\\b|=>/.test(literal.replace(/\\\\./g, ""))) {
    throw new Error("Manifest berisi sintaks tak terduga; proses dihentikan.");
  }

  return Function('"use strict"; return (' + literal + ');')();
}

async function writeChunk(output, chunk) {
  if (!output.write(chunk)) await once(output, "drain");
}

async function main() {
  const force = process.argv.includes("--force");
  const rtLoader = join(CLIENT_DIR, "WebLoaderData", "RTLoader.js");
  if (!existsSync(rtLoader)) throw new Error("File WebLoaderData/RTLoader.js tidak ditemukan.");

  const version = detectVersion((await import("node:fs")).readFileSync(rtLoader, "utf8"));
  if (!version) throw new Error("Versi client tidak ditemukan di RTLoader.js.");

  const jsPath = join(CLIENT_DIR, `${CLIENT_NAME}-${version}.js`);
  const outputPath = join(CLIENT_DIR, `${CLIENT_NAME}-${version}.data`);
  if (!existsSync(jsPath)) throw new Error(`File client JS tidak ditemukan: ${jsPath}`);
  if (existsSync(outputPath) && !force) {
    console.log(`File sudah ada: ${outputPath}`);
    console.log("Gunakan --force untuk membangun ulang.");
    return;
  }

  console.log(`Membaca manifest dari ${CLIENT_NAME}-${version}.js ...`);
  const { readFileSync } = await import("node:fs");
  const metadata = extractPackageMetadata(readFileSync(jsPath, "utf8"));
  const files = metadata.files;
  if (!Array.isArray(files) || files.length === 0) throw new Error("Manifest tidak memiliki daftar file.");

  const expectedTotal = Number(metadata.remote_package_size);
  if (!Number.isSafeInteger(expectedTotal) || expectedTotal <= 0) {
    throw new Error("remote_package_size pada manifest tidak valid.");
  }

  console.log(`Manifest: ${files.length} file, total ${expectedTotal.toLocaleString()} byte (${(expectedTotal / 1048576).toFixed(1)} MiB)`);

  let missing = 0;
  let mismatched = 0;
  for (const entry of files) {
    const relative = String(entry.filename || "").replace(/^\\//, "");
    if (!relative || relative.includes("..")) throw new Error(`Path manifest tidak aman: ${entry.filename}`);
    const expectedSize = Number(entry.end) - Number(entry.start);
    const filePath = join(ASSETS_DIR, relative);
    if (!existsSync(filePath)) {
      if (missing < 8) console.error(`HILANG: ${relative}`);
      missing++;
      continue;
    }
    const actualSize = statSync(filePath).size;
    if (actualSize !== expectedSize) {
      if (mismatched < 8) console.error(`UKURAN BERBEDA: ${relative} — perlu ${expectedSize}, ada ${actualSize}`);
      mismatched++;
    }
  }

  if (missing || mismatched) {
    throw new Error(`Cache belum cocok: ${missing} file hilang, ${mismatched} file ukuran berbeda. Pastikan folder ./growtopia berasal dari cache versi yang sama dengan client ${version}.`);
  }

  mkdirSync(CLIENT_DIR, { recursive: true });
  const output = createWriteStream(outputPath);
  const hash = createHash("sha256");
  let written = 0;
  let lastPercent = -1;

  try {
    for (const entry of files) {
      const relative = String(entry.filename).replace(/^\\//, "");
      const filePath = join(ASSETS_DIR, relative);
      for await (const chunk of createReadStream(filePath)) {
        hash.update(chunk);
        await writeChunk(output, chunk);
        written += chunk.length;
      }
      const percent = Math.floor((written / expectedTotal) * 100);
      if (percent >= lastPercent + 5) {
        lastPercent = percent;
        console.log(`Progress: ${percent}% (${(written / 1048576).toFixed(1)} MiB)`);
      }
    }
    output.end();
    await once(output, "finish");
  } catch (error) {
    output.destroy();
    throw error;
  }

  if (written !== expectedTotal) {
    throw new Error(`Ukuran hasil tidak cocok: ${written} byte, seharusnya ${expectedTotal} byte.`);
  }

  const sha256 = hash.digest("hex");
  const expectedHash = String(metadata.package_uuid || "").replace(/^sha256-/, "");
  console.log(`Selesai: ${outputPath}`);
  console.log(`Ukuran: ${written.toLocaleString()} byte`);
  console.log(`SHA-256: ${sha256}`);
  if (expectedHash) {
    console.log(sha256 === expectedHash
      ? "VERIFIKASI: SHA-256 cocok dengan package_uuid client."
      : "PERINGATAN: SHA-256 berbeda dari package_uuid; cek apakah cache berasal dari versi/snapshot yang sama.");
  }
}

main().catch((error) => {
  console.error("\\nGAGAL:", error.message);
  process.exitCode = 1;
});
