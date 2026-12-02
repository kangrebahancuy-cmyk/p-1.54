#!/usr/bin/env node
/**
 * Build the Emscripten .data package from the GrowServer cache and synchronize
 * the embedded client manifest (offsets, package size, and SHA-256 UUID).
 *
 * Usage:
 *   node scripts/build-data.mjs
 *   node scripts/build-data.mjs --check-only
 *   node scripts/build-data.mjs --force
 *
 * Set GROWSERVER_CLIENT_DIR to the cache public/play folder to use its client version.\n * Set GROWSERVER_ASSETS_DIR to the matching cache public/growtopia folder.
 */
import { createHash } from "node:crypto";
import {
  createReadStream, createWriteStream, existsSync, mkdirSync,
  readFileSync, statSync, writeFileSync, unlinkSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CLIENT_DIR = resolve(process.env.GROWSERVER_CLIENT_DIR || join(ROOT, "creativegrowtopia_web"));
const ASSETS_DIR = resolve(process.env.GROWSERVER_ASSETS_DIR || join(ROOT, "growtopia"));
const CLIENT_NAME = "ReGrowtopia";

function detectVersion(source) {
  return source.match(/var gameVersion = "([^"]+)"/)?.[1] || "";
}

function extractPackageMetadata(source) {
  const marker = "})({files:";
  const markerIndex = source.indexOf(marker);
  if (markerIndex < 0) throw new Error('Manifest paket tidak ditemukan (marker "})({files:" tidak ada).');

  const start = markerIndex + 3;
  let depth = 0;
  let end = -1;
  let inString = false;
  let quote = "";

  for (let i = start; i < source.length; i++) {
    const char = source[i];
    if (inString) {
      if (char === "\\") { i++; continue; }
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
      if (depth === 0) { end = i + 1; break; }
    }
  }

  if (end < 0) throw new Error("Manifest paket tidak tertutup dengan benar.");
  const literal = source.slice(start, end);
  if (/[\r\n;=()]|\bfunction\b|=>/.test(literal.replace(/\\./g, ""))) {
    throw new Error("Manifest berisi sintaks tak terduga; proses dihentikan.");
  }
  return { metadata: Function('"use strict"; return (' + literal + ');')(), start, end };
}

async function writeChunk(output, chunk) {
  if (!output.write(chunk)) await once(output, "drain");
}

async function main() {
  const force = process.argv.includes("--force");
  const checkOnly = process.argv.includes("--check-only");
  const rtLoader = join(CLIENT_DIR, "WebLoaderData", "RTLoader.js");
  if (!existsSync(rtLoader)) throw new Error("File WebLoaderData/RTLoader.js tidak ditemukan.");

  const version = detectVersion(readFileSync(rtLoader, "utf8"));
  if (!version) throw new Error("Versi client tidak ditemukan di RTLoader.js.");

  const jsPath = join(CLIENT_DIR, CLIENT_NAME + "-" + version + ".js");
  const outputPath = join(CLIENT_DIR, CLIENT_NAME + "-" + version + ".data");
  if (!existsSync(jsPath)) throw new Error("File client JS tidak ditemukan: " + jsPath);
  if (existsSync(outputPath) && !force && !checkOnly) {
    throw new Error("File sudah ada: " + outputPath + " (gunakan --force untuk membangun ulang).");
  }

  const source = readFileSync(jsPath, "utf8");
  const extracted = extractPackageMetadata(source);
  const metadata = extracted.metadata;
  const files = metadata.files;
  if (!Array.isArray(files) || files.length === 0) throw new Error("Manifest tidak memiliki daftar file.");

  console.log("Client: " + version);
  console.log("Folder client: " + CLIENT_DIR);
  console.log("Sumber aset GrowServer: " + ASSETS_DIR);
  console.log("Manifest awal: " + files.length + " file");

  let missing = 0;
  let offset = 0;
  const rebasedFiles = [];
  for (const entry of files) {
    const relative = String(entry.filename || "").replace(/^\//, "");
    if (!relative || relative.includes("..")) throw new Error("Path manifest tidak aman: " + entry.filename);
    const filePath = join(ASSETS_DIR, relative);
    if (!existsSync(filePath) || !statSync(filePath).isFile()) {
      if (missing < 12) console.error("HILANG: " + relative);
      missing++;
      continue;
    }
    const size = statSync(filePath).size;
    rebasedFiles.push({ ...entry, start: offset, end: offset + size });
    offset += size;
  }

  if (missing) {
    throw new Error("Tidak bisa menyusun paket: " + missing + " file manifest tidak tersedia pada cache GrowServer.");
  }

  const nextMetadata = {
    ...metadata,
    files: rebasedFiles,
    remote_package_size: offset,
  };

  if (checkOnly) {
    console.log("CHECK OK: semua file manifest tersedia.");
    console.log("Ukuran paket setelah penyesuaian: " + offset.toLocaleString() + " byte");
    console.log("Perubahan manifest: offset dan ukuran akan disesuaikan dengan cache GrowServer.");
    return;
  }

  mkdirSync(CLIENT_DIR, { recursive: true });
  const output = createWriteStream(outputPath);
  const hash = createHash("sha256");
  let written = 0;
  let lastPercent = -1;

  try {
    for (let i = 0; i < rebasedFiles.length; i++) {
      const entry = rebasedFiles[i];
      const relative = String(entry.filename).replace(/^\//, "");
      for await (const chunk of createReadStream(join(ASSETS_DIR, relative))) {
        hash.update(chunk);
        await writeChunk(output, chunk);
        written += chunk.length;
      }
      const percent = Math.floor((written / offset) * 100);
      if (percent >= lastPercent + 5) {
        lastPercent = percent;
        console.log("Progress: " + percent + "% (" + (written / 1048576).toFixed(1) + " MiB)");
      }
    }
    output.end();
    await once(output, "finish");
  } catch (error) {
    output.destroy();
    if (existsSync(outputPath)) unlinkSync(outputPath);
    throw error;
  }

  if (written !== offset) {
    if (existsSync(outputPath)) unlinkSync(outputPath);
    throw new Error("Ukuran hasil tidak cocok: " + written + " byte, seharusnya " + offset + " byte.");
  }

  const sha256 = hash.digest("hex");
  nextMetadata.package_uuid = "sha256-" + sha256;
  const updatedSource =
    source.slice(0, extracted.start) +
    JSON.stringify(nextMetadata) +
    source.slice(extracted.end);

  // Write the manifest only after the data package has been completed successfully.
  writeFileSync(jsPath, updatedSource, "utf8");

  console.log("Selesai: " + outputPath);
  console.log("Manifest diperbarui: " + jsPath);
  console.log("File: " + rebasedFiles.length);
  console.log("Ukuran: " + written.toLocaleString() + " byte");
  console.log("SHA-256 / package_uuid: " + sha256);
  console.log("VERIFIKASI: manifest dan .data sekarang memakai client " + version + " serta aset dari cache yang dipilih.");
}

main().catch((error) => {
  console.error("\nGAGAL:", error.message);
  process.exitCode = 1;
});
