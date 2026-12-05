#!/usr/bin/env node
/**
 * Convert a PNG into an .rttex texture in the format Growtopia ships:
 * an RTPACK wrapper (32 byte header + zlib) around an RTTEX image.
 *
 * Usage:
 *   node scripts/png-to-rttex.mjs <input.png> <output.rttex> [--fit WxH]
 *
 * Without --fit the texture is the smallest power-of-two canvas that holds the
 * image. With --fit the image keeps its aspect ratio, is resampled and centered
 * inside a WxH "used" area, so it can drop into the place of an existing
 * texture that the game draws at a fixed size (for example game_title.rttex).
 */
import { deflateSync, inflateSync } from "node:zlib";
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const RTTEX_OVERHEAD = 124; // 100 byte image header + 12 byte mipmap entry + 12 reserved bytes

/** Parses the command line into input, output and optional fit box. */
function parseArgs(argv) {
  const positional = [];
  let fit = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--fit") {
      const match = /^(\d+)x(\d+)$/.exec(argv[i + 1] || "");
      if (!match) throw new Error("Format --fit adalah WxH, contoh: --fit 1024x404");
      fit = { width: Number(match[1]), height: Number(match[2]) };
      i++;
    } else if (argv[i].startsWith("--")) {
      throw new Error("Opsi tidak dikenal: " + argv[i]);
    } else {
      positional.push(argv[i]);
    }
  }
  if (positional.length !== 2) throw new Error("Pemakaian: node scripts/png-to-rttex.mjs <input.png> <output.rttex> [--fit WxH]");
  if (fit && (!fit.width || !fit.height)) throw new Error("Ukuran --fit harus lebih dari 0.");
  return { input: positional[0], output: positional[1], fit };
}

/** Decodes a non-interlaced 8 bit PNG into an upright RGBA buffer. */
export function decodePng(buffer) {
  if (buffer.length < 8 || buffer.readUInt32BE(0) !== 0x89504e47 || buffer.readUInt32BE(4) !== 0x0d0a1a0a) {
    throw new Error("File input bukan PNG.");
  }

  let header = null;
  let palette = null;
  let paletteAlpha = null;
  const idat = [];
  for (let offset = 8; offset + 12 <= buffer.length; ) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("latin1", offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      header = {
        width: data.readUInt32BE(0),
        height: data.readUInt32BE(4),
        bitDepth: data[8],
        colorType: data[9],
        compression: data[10],
        filter: data[11],
        interlace: data[12],
      };
    } else if (type === "PLTE") {
      palette = data;
    } else if (type === "tRNS") {
      paletteAlpha = data;
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + length;
  }
  if (!header) throw new Error("PNG tidak memiliki chunk IHDR.");
  if (header.compression !== 0 || header.filter !== 0) throw new Error("Metode kompresi/filter PNG tidak didukung.");
  if (header.interlace !== 0) throw new Error("PNG interlaced (Adam7) tidak didukung; simpan ulang tanpa interlace.");
  if (header.bitDepth !== 8) throw new Error("Kedalaman bit PNG harus 8, ditemukan " + header.bitDepth + ".");
  if (!idat.length) throw new Error("PNG tidak memiliki data gambar (IDAT).");

  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[header.colorType];
  if (!channels) throw new Error("Tipe warna PNG tidak didukung: " + header.colorType);

  const { width, height } = header;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  if (raw.length !== (stride + 1) * height) throw new Error("Data piksel PNG tidak lengkap.");

  // Undo the per-scanline filters in place, one channel byte at a time.
  let previous = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? line[i - channels] : 0;
      const b = previous[i];
      const c = i >= channels ? previous[i - channels] : 0;
      let value = line[i];
      if (filter === 1) value += a;
      else if (filter === 2) value += b;
      else if (filter === 3) value += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        value += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (filter !== 0) throw new Error("Filter scanline PNG tidak dikenal: " + filter);
      line[i] = value & 0xff;
    }
    previous = line;
  }

  // Each scanline is prefixed by one filter byte, so pixel data of row y starts
  // at y*(stride+1)+1 — reading at y*stride would drift one byte per row.
  const rgba = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < width; x++) {
      const s = x * channels;
      const t = (y * width + x) * 4;
      if (header.colorType === 6) rgba.set(line.subarray(s, s + 4), t);
      else if (header.colorType === 2) rgba.set([line[s], line[s + 1], line[s + 2], 255], t);
      else if (header.colorType === 4) rgba.set([line[s], line[s], line[s], line[s + 1]], t);
      else if (header.colorType === 0) rgba.set([line[s], line[s], line[s], 255], t);
      else {
        const index = line[s] * 3;
        if (!palette) throw new Error("PNG berpalet tanpa chunk PLTE.");
        rgba.set([palette[index], palette[index + 1], palette[index + 2], paletteAlpha ? paletteAlpha[raw[s]] : 255], t);
      }
    }
  }
  return { width, height, rgba };
}

/** Catmull-Rom cubic kernel; its support widens when downsampling to avoid aliasing. */
function cubicWeight(distance, radius) {
  const t = Math.abs(distance) / radius;
  if (t >= 2) return 0;
  if (t < 1) return 1.5 * t * t * t - 2.5 * t * t + 1;
  return -0.5 * t * t * t + 2.5 * t * t - 4 * t + 2;
}

/** Resamples one axis of a premultiplied RGBA float image. */
function resampleAxis(src, srcSize, otherSize, dstSize, axis) {
  const dst = new Float64Array(dstSize * otherSize * 4);
  const scale = dstSize / srcSize;
  const radius = Math.max(1, 1 / scale);
  const taps = Math.ceil(2 * radius);
  for (let d = 0; d < dstSize; d++) {
    const center = (d + 0.5) / scale - 0.5;
    const start = Math.floor(center) - (taps >> 1) + 1;
    let weightSum = 0;
    const weights = new Float64Array(taps);
    for (let t = 0; t < taps; t++) {
      weights[t] = cubicWeight(start + t - center, radius);
      weightSum += weights[t];
    }
    for (let o = 0; o < otherSize; o++) {
      for (let c = 0; c < 4; c++) {
        let sum = 0;
        for (let t = 0; t < taps; t++) {
          const s = Math.min(srcSize - 1, Math.max(0, start + t));
          sum += weights[t] * src[(axis === 0 ? o * srcSize + s : s * otherSize + o) * 4 + c];
        }
        dst[(axis === 0 ? o * dstSize + d : d * otherSize + o) * 4 + c] = sum / weightSum;
      }
    }
  }
  return dst;
}

/**
 * Fits an RGBA image into width x height, keeping its aspect ratio and
 * centering it. Filtering happens on premultiplied alpha so transparent
 * edges stay clean; the result is straight RGBA like the source textures.
 */
export function fitToBox(image, width, height) {
  const scale = Math.min(width / image.width, height / image.height);
  const drawWidth = Math.max(1, Math.round(image.width * scale));
  const drawHeight = Math.max(1, Math.round(image.height * scale));
  const count = image.width * image.height;
  const source = new Float64Array(count * 4);
  for (let p = 0; p < count; p++) {
    const alpha = image.rgba[p * 4 + 3] / 255;
    for (let c = 0; c < 3; c++) source[p * 4 + c] = image.rgba[p * 4 + c] * alpha;
    source[p * 4 + 3] = image.rgba[p * 4 + 3];
  }
  const horizontal = resampleAxis(source, image.width, image.height, drawWidth, 0);
  const resampled = resampleAxis(horizontal, image.height, drawWidth, drawHeight, 1);

  const out = Buffer.alloc(width * height * 4);
  const offsetX = (width - drawWidth) >> 1;
  const offsetY = (height - drawHeight) >> 1;
  for (let y = 0; y < drawHeight; y++) {
    for (let x = 0; x < drawWidth; x++) {
      const s = (y * drawWidth + x) * 4;
      const alpha = Math.min(255, Math.max(0, Math.round(resampled[s + 3])));
      const t = ((y + offsetY) * width + x + offsetX) * 4;
      // Undo the premultiplication: the filtered RGB was scaled by alpha/255.
      for (let c = 0; c < 3; c++) out[t + c] = alpha ? Math.min(255, Math.round(resampled[s + c] * 255 / alpha)) : 0;
      out[t + 3] = alpha;
    }
  }
  return out;
}

/**
 * Builds the RTTEX image. Rows are stored bottom-up (OpenGL convention), so the
 * used area of a padded texture sits at the end of the rows and starts at
 * column 0. Dimensions are written height first, then width.
 */
export function buildRttex(textureWidth, textureHeight, usedWidth, usedHeight, used) {
  const inner = Buffer.alloc(RTTEX_OVERHEAD + textureWidth * textureHeight * 4);
  inner.write("RTTXTR\0\0", 0, "latin1");
  inner.writeUInt32LE(textureHeight, 8);
  inner.writeUInt32LE(textureWidth, 12);
  inner.writeUInt16LE(0x1401, 16);
  inner.writeUInt32LE(usedHeight, 20);
  inner.writeUInt32LE(usedWidth, 24);
  inner.writeUInt32LE(1, 28);
  inner.writeUInt32LE(1, 32);
  inner.writeUInt32LE(textureHeight, 100);
  inner.writeUInt32LE(textureWidth, 104);
  inner.writeUInt32LE(textureWidth * textureHeight * 4, 108);

  const stride = textureWidth * 4;
  for (let row = 0; row < textureHeight; row++) {
    // The last file row is the top of the picture.
    const upright = textureHeight - 1 - row;
    if (upright < usedHeight) used.copy(inner, RTTEX_OVERHEAD + row * stride, upright * usedWidth * 4, (upright + 1) * usedWidth * 4);
  }

  const payload = deflateSync(inner);
  const outer = Buffer.alloc(32 + payload.length);
  outer.write("RTPACK\0\0", 0, "latin1");
  outer.writeUInt32LE(payload.length, 8);
  outer.writeUInt32LE(inner.length, 12);
  outer.writeUInt32LE(1, 16);
  payload.copy(outer, 32);
  return outer;
}

function nextPowerOfTwo(value) {
  let size = 1;
  while (size < value) size *= 2;
  return size;
}

export function main() {
  const { input, output, fit } = parseArgs(process.argv.slice(2));
  const image = decodePng(readFileSync(input));
  const usedWidth = fit ? fit.width : image.width;
  const usedHeight = fit ? fit.height : image.height;
  const textureWidth = nextPowerOfTwo(usedWidth);
  const textureHeight = nextPowerOfTwo(usedHeight);

  const used = fit ? fitToBox(image, usedWidth, usedHeight) : image.rgba;
  writeFileSync(output, buildRttex(textureWidth, textureHeight, usedWidth, usedHeight, used));

  console.log("Sumber PNG: " + input + " (" + image.width + "x" + image.height + ")");
  console.log("Area gambar: " + usedWidth + "x" + usedHeight + (fit ? " (fit, aspek rasio dijaga, dipusatkan)" : ""));
  console.log("Tekstur: " + textureWidth + "x" + textureHeight);
  console.log("Output: " + output);
  console.log("BUILD OK");
}

// Run the CLI only when executed directly; importing this file gives access to
// decodePng/fitToBox/buildRttex for testing and tooling.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    console.error("\nBUILD FAILED:", error.message);
    process.exitCode = 1;
  }
}
