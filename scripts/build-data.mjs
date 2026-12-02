#!/usr/bin/env node
/**
 * Build a version-neutral Emscripten asset package.
 * Inputs: one ReGrowtopia-*.js and its paired WASM (first migration), or client.js/client.wasm.
 * Packages every file under growtopia/, except server_data.php.
 * Outputs: client.js, client.wasm, assets.data.
 */
import { createHash } from "node:crypto";
import {
  createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync,
  readFileSync, statSync, writeFileSync, copyFileSync, unlinkSync, renameSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
function collectAssetDirectories(assets) {
  const directories = new Set();
  for (const asset of assets) {
    let directory = dirname(asset.filename);
    while (directory && directory !== "/" && directory !== ".") {
      directories.add(directory.startsWith("/") ? directory : "/" + directory);
      directory = dirname(directory);
    }
  }
  return [...directories].sort((a, b) => {
    const depthA = a.split("/").filter(Boolean).length;
    const depthB = b.split("/").filter(Boolean).length;
    return depthA - depthB || a.localeCompare(b);
  });
}
function addMissingFilesystemDirectories(source, assets) {
  const functionStart = source.indexOf("async function runWithFS(Module){");
  if (functionStart < 0) throw new Error("Fungsi runWithFS(Module) tidak ditemukan pada client engine.");
  const packageMarker = source.indexOf("var PACKAGE_UUID=", functionStart);
  if (packageMarker < 0) throw new Error("Bagian metadata package pada client engine tidak ditemukan.");

  const fsSection = source.slice(functionStart, packageMarker);
  const pathPattern = /Module\["FS_createPath"\]\("([^"]*)","([^"]+)",true,true\);/g;
  const existing = new Set();
  let match;
  while ((match = pathPattern.exec(fsSection)) !== null) {
    const parent = match[1] || "/";
    existing.add((parent === "/" ? "" : parent) + "/" + match[2]);
  }

  const required = new Set([...existing, ...collectAssetDirectories(assets)]);
  const ordered = [...required].sort((a, b) => {
    const depthA = a.split("/").filter(Boolean).length;
    const depthB = b.split("/").filter(Boolean).length;
    return depthA - depthB || a.localeCompare(b);
  });
  const missing = collectAssetDirectories(assets).filter((directory) => !existing.has(directory));

  // Normalize ALL directory-creation calls, not only newly discovered ones.
  // This also repairs client.js files produced by the previous buggy builder,
  // where newly inserted child directories appeared before their parents.
  const cleanSection = fsSection.replace(pathPattern, "");
  const statements = ordered.map((directory) => {
    const parent = dirname(directory);
    const child = directory.slice(parent === "/" ? 1 : parent.length + 1);
    return 'Module["FS_createPath"]("' + parent + '","' + child + '",true,true);';
  }).join("");
  const normalizedSection = cleanSection + statements;
  return {
    source: source.slice(0, functionStart) + normalizedSection + source.slice(packageMarker),
    missing
  };
}

import { once } from "node:events";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CLIENT_DIR = resolve(process.env.GROWSERVER_CLIENT_DIR || join(ROOT, "creativegrowtopia_web"));
const ASSETS_DIR = resolve(process.env.GROWSERVER_ASSETS_DIR || join(ROOT, "growtopia"));
const ENGINE_JS = "client.js";
const ENGINE_WASM = "client.wasm";
const DATA_FILE = "assets.data";

function findInputJs() {
  const universal = join(CLIENT_DIR, ENGINE_JS);
  if (existsSync(universal)) return universal;
  const candidates = readdirSync(CLIENT_DIR).filter((name) => /^ReGrowtopia(?:-[^.]+)?\.js$/i.test(name)).sort();
  if (candidates.length !== 1) {
    throw new Error("Butuh client.js atau tepat satu ReGrowtopia-*.js sebagai sumber migrasi. Ditemukan: " + candidates.join(", "));
  }
  return join(CLIENT_DIR, candidates[0]);
}

function extractMetadata(source) {
  // Emscripten emits the metadata object as `})({"files":...})()`.
  // Match the invocation boundary, not the first property spelling: JSON keys are quoted.
  const marker = "})({";
  const markerIndex = source.indexOf(marker);
  if (markerIndex < 0) throw new Error('Manifest Emscripten tidak ditemukan (pemanggilan metadata `})({ ... })()` tidak ditemukan).');
  const start = markerIndex + 3;
  let depth = 0, end = -1, inString = false, quote = "";
  for (let i = start; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (ch === "\\") { i++; continue; }
      if (ch === quote) inString = false;
      continue;
    }
    if (ch === '"' || ch === "'") { inString = true; quote = ch; }
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) { end = i + 1; break; }
  }
  if (end < 0) throw new Error("Metadata manifest tidak tertutup.");
  const literal = source.slice(start, end);
  if (/[\r\n;=()]|\bfunction\b|=>/.test(literal.replace(/\\./g, ""))) {
    throw new Error("Sintaks manifest tidak dikenal; build dihentikan.");
  }
  return { metadata: Function('"use strict"; return (' + literal + ');')(), start, end };
}

function collectAssets(root) {
  if (!existsSync(root) || !statSync(root).isDirectory()) throw new Error("Folder aset tidak ditemukan: " + root);
  const files = [];
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.toLowerCase() !== "server_data.php") {
        files.push({ full, filename: "/" + relative(root, full).split(sep).join("/") });
      }
    }
  }
  walk(root);
  if (!files.length) throw new Error("Tidak ada aset yang bisa dikemas di " + root);
  return files;
}

async function writeChunk(stream, chunk) {
  if (!stream.write(chunk)) await once(stream, "drain");
}

async function main() {
  const checkOnly = process.argv.includes("--check-only");
  const force = process.argv.includes("--force");
  const inputJs = findInputJs();
  const source = readFileSync(inputJs, "utf8");
  const wasmMatch = source.match(/findWasmBinary\(\)\s*\{\s*return\s+locateFile\("([^"]+\.wasm)"\)/);
  if (!wasmMatch) throw new Error("Nama WASM tidak ditemukan di fungsi findWasmBinary().");
  const inputWasm = join(CLIENT_DIR, wasmMatch[1]);
  if (!existsSync(inputWasm)) throw new Error("File WASM pasangan tidak ditemukan: " + inputWasm);

  const extracted = extractMetadata(source);
  const assets = collectAssets(ASSETS_DIR);
  let offset = 0;
  const manifestFiles = assets.map((asset) => {
    const size = statSync(asset.full).size;
    const entry = { filename: asset.filename, start: offset, end: offset + size };
    offset += size;
    return entry;
  });
  const metadata = { ...extracted.metadata, files: manifestFiles, remote_package_size: offset };

  console.log("Sumber client JS: " + inputJs);
  console.log("Sumber WASM: " + inputWasm);
  console.log("Folder aset: " + ASSETS_DIR);
  console.log("Jumlah aset (server_data.php dikecualikan): " + assets.length);
  console.log("Ukuran paket: " + offset.toLocaleString() + " byte");
  console.log("Nama output: client.js, client.wasm, assets.data");
  const directoryCheck = addMissingFilesystemDirectories(source, assets);
  console.log("Direktori filesystem tambahan yang akan dibuat: " + directoryCheck.missing.length);
  if (directoryCheck.missing.length) console.log(directoryCheck.missing.join("\n"));
  if (checkOnly) {
    console.log("CHECK OK: seluruh aset dan direktori filesystem telah diperiksa; daftar file lama dari manifest tidak digunakan.");
    return;
  }

  const jsPath = join(CLIENT_DIR, ENGINE_JS);
  const wasmPath = join(CLIENT_DIR, ENGINE_WASM);
  const dataPath = join(CLIENT_DIR, DATA_FILE);
  if (!force && [jsPath, wasmPath, dataPath].some(existsSync)) {
    throw new Error("Output version-neutral sudah ada. Gunakan --force untuk mengganti.");
  }

  let nextSource = source.slice(0, extracted.start) + JSON.stringify(metadata) + source.slice(extracted.end);
  const normalizeNames = (text) => text
    .replaceAll(wasmMatch[1], ENGINE_WASM)
    .replace(/ReGrowtopia-[^"']+\.data/g, DATA_FILE)
    .replace(/datafile_ReGrowtopia-[^"']+\.data/g, "datafile_" + DATA_FILE);
  nextSource = normalizeNames(nextSource);

  const tempData = dataPath + ".tmp";
  const output = createWriteStream(tempData);
  const hash = createHash("sha256");
  let written = 0;
  try {
    for (const asset of assets) {
      for await (const chunk of createReadStream(asset.full)) {
        hash.update(chunk);
        await writeChunk(output, chunk);
        written += chunk.length;
      }
    }
    output.end();
    await once(output, "finish");
    if (written !== offset) throw new Error("Ukuran output tidak sesuai manifest.");
    const digest = hash.digest("hex");
    metadata.package_uuid = "sha256-" + digest;
    nextSource = normalizeNames(source.slice(0, extracted.start) + JSON.stringify(metadata) + source.slice(extracted.end));
    const filesystemPatch = addMissingFilesystemDirectories(nextSource, assets);
    nextSource = filesystemPatch.source;
    console.log("Direktori filesystem tambahan dibuat: " + filesystemPatch.missing.length);

    if (resolve(inputWasm) !== resolve(wasmPath)) copyFileSync(inputWasm, wasmPath);
    writeFileSync(jsPath, nextSource, "utf8");
    renameSync(tempData, dataPath);
    // Once the neutral outputs are complete, remove legacy versioned input names.
    if (resolve(inputJs) !== resolve(jsPath)) unlinkSync(inputJs);
    if (resolve(inputWasm) !== resolve(wasmPath)) unlinkSync(inputWasm);

    console.log("BUILD OK");
    console.log("Engine: " + jsPath);
    console.log("WASM: " + wasmPath);
    console.log("DATA: " + dataPath);
    console.log("SHA-256: " + digest);
    console.log("Seluruh file aset dikemas; server_data.php tidak disertakan.");
  } catch (error) {
    output.destroy();
    for (const file of [tempData, dataPath]) if (existsSync(file)) unlinkSync(file);
    throw error;
  }
}

main().catch((error) => {
  console.error("\nBUILD FAILED:", error.message);
  process.exitCode = 1;
});
