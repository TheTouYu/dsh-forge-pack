/**
 * PNG codec for qianxing/shapefit — 8-bit, non-interlaced.
 *
 * Decode: color types 0 (gray), 2 (RGB), 3 (palette, with tRNS), 4 (gray+alpha),
 * 6 (RGBA); bit depth 8 only; tRNS transparency for gray/RGB/palette is honored.
 * Encode: always 8-bit RGBA (color type 6), filter 0, zlib level 9.
 *
 * Zero runtime dependencies: node:zlib only.
 */

import { deflateSync, inflateSync } from "node:zlib";

const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

// channels per pixel for each PNG color type
const COLOR_TYPE_CHANNELS = new Map([
  [0, 1], // grayscale
  [2, 3], // truecolor
  [3, 1], // indexed palette
  [4, 2], // grayscale + alpha
  [6, 4], // truecolor + alpha
]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function readU32(bytes, offset) {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

function writeU32(bytes, offset, value) {
  bytes[offset] = (value >>> 24) & 0xff;
  bytes[offset + 1] = (value >>> 16) & 0xff;
  bytes[offset + 2] = (value >>> 8) & 0xff;
  bytes[offset + 3] = value & 0xff;
}

function concatBytes(parts) {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function buildChunk(type, data) {
  const typeBytes = new Uint8Array(4);
  for (let i = 0; i < 4; i += 1) typeBytes[i] = type.charCodeAt(i);
  const chunk = new Uint8Array(12 + data.length);
  writeU32(chunk, 0, data.length);
  chunk.set(typeBytes, 4);
  chunk.set(data, 8);
  writeU32(chunk, 8 + data.length, crc32(chunk.subarray(4, 8 + data.length)));
  return chunk;
}

function ascii(bytes, offset, length) {
  let out = "";
  for (let i = 0; i < length; i += 1) out += String.fromCharCode(bytes[offset + i]);
  return out;
}

function toBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof Uint8ClampedArray) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  throw new TypeError("PNG: expected a Uint8Array/Buffer/ArrayBuffer");
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Reverses PNG scanline filters (types 0..4) in place.
 * @param {Uint8Array} raw decompressed zlib stream
 * @param {number} width
 * @param {number} height
 * @param {number} bpp bytes per pixel (1, 2, 3 or 4)
 * @returns {Uint8Array} unfiltered pixel bytes (row-major, no filter bytes)
 */
function unfilter(raw, width, height, bpp) {
  const rowBytes = width * bpp;
  const expected = (rowBytes + 1) * height;
  if (raw.length < expected) {
    throw new Error(
      `PNG decode: image data too short (got ${raw.length} bytes, expected ${expected})`,
    );
  }
  const pixels = new Uint8Array(rowBytes * height);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (rowBytes + 1)];
    const src = y * (rowBytes + 1) + 1;
    const dst = y * rowBytes;
    const prev = y > 0 ? dst - rowBytes : -1;
    for (let x = 0; x < rowBytes; x += 1) {
      const value = raw[src + x];
      const left = x >= bpp ? pixels[dst + x - bpp] : 0;
      const up = prev >= 0 ? pixels[prev + x] : 0;
      const upLeft = prev >= 0 && x >= bpp ? pixels[prev + x - bpp] : 0;
      let out;
      switch (filter) {
        case 0:
          out = value;
          break;
        case 1:
          out = value + left;
          break;
        case 2:
          out = value + up;
          break;
        case 3:
          out = value + ((left + up) >> 1);
          break;
        case 4:
          out = value + paethPredictor(left, up, upLeft);
          break;
        default:
          throw new Error(`PNG decode: invalid scanline filter type ${filter} on row ${y}`);
      }
      pixels[dst + x] = out & 0xff;
    }
  }
  return pixels;
}

/**
 * Decode an 8-bit, non-interlaced PNG into RGBA8.
 * @param {Uint8Array|ArrayBuffer} bytes
 * @returns {{ width: number, height: number, data: Uint8ClampedArray }}
 */
export function decodePng(bytes) {
  const input = toBytes(bytes);
  if (input.length < PNG_SIGNATURE.length) {
    throw new Error("PNG decode: file too short");
  }
  for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
    if (input[i] !== PNG_SIGNATURE[i]) throw new Error("PNG decode: bad signature");
  }

  let offset = PNG_SIGNATURE.length;
  let header = null;
  let palette = null;
  let transparency = null;
  const idatParts = [];
  let sawIdat = false;
  let sawIend = false;

  while (offset + 8 <= input.length) {
    const length = readU32(input, offset);
    const type = ascii(input, offset + 4, 4);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > input.length) {
      throw new Error(`PNG decode: truncated ${type} chunk`);
    }
    const expectedCrc = readU32(input, dataEnd);
    const actualCrc = crc32(input.subarray(offset + 4, dataEnd));
    if (expectedCrc !== actualCrc) {
      throw new Error(`PNG decode: CRC mismatch in ${type} chunk`);
    }
    const data = input.subarray(dataStart, dataEnd);

    if (type === "IHDR") {
      if (header) throw new Error("PNG decode: duplicate IHDR");
      if (length !== 13) throw new Error("PNG decode: malformed IHDR");
      header = {
        width: readU32(data, 0),
        height: readU32(data, 4),
        bitDepth: data[8],
        colorType: data[9],
        compression: data[10],
        filter: data[11],
        interlace: data[12],
      };
    } else if (type === "PLTE") {
      if (length % 3 !== 0) throw new Error("PNG decode: malformed PLTE");
      palette = Uint8Array.from(data);
    } else if (type === "tRNS") {
      transparency = Uint8Array.from(data);
    } else if (type === "IDAT") {
      sawIdat = true;
      idatParts.push(data);
    } else if (type === "IEND") {
      sawIend = true;
      break;
    }
    offset = dataEnd + 4;
  }

  if (!header) throw new Error("PNG decode: missing IHDR");
  if (!sawIdat) throw new Error("PNG decode: missing IDAT");
  if (!sawIend) throw new Error("PNG decode: missing IEND");
  const { width, height, bitDepth, colorType, compression, filter, interlace } = header;
  if (width <= 0 || height <= 0) throw new Error("PNG decode: invalid dimensions");
  if (compression !== 0) throw new Error(`PNG decode: unsupported compression method ${compression}`);
  if (filter !== 0) throw new Error(`PNG decode: unsupported filter method ${filter}`);
  if (interlace !== 0) throw new Error("PNG decode: interlaced PNGs are not supported");
  if (bitDepth !== 8) {
    throw new Error(`PNG decode: only 8-bit images are supported (got bit depth ${bitDepth})`);
  }
  const channels = COLOR_TYPE_CHANNELS.get(colorType);
  if (!channels) throw new Error(`PNG decode: unsupported color type ${colorType}`);
  if (colorType === 3 && !palette) throw new Error("PNG decode: palette image without PLTE");

  const inflated = inflateSync(Buffer.from(concatBytes(idatParts)));
  const pixels = unfilter(inflated, width, height, channels);
  const data = new Uint8ClampedArray(width * height * 4);

  if (colorType === 6) {
    data.set(pixels);
    return { width, height, data };
  }

  if (colorType === 4) {
    for (let i = 0, j = 0; i < pixels.length; i += 2, j += 4) {
      const gray = pixels[i];
      data[j] = gray;
      data[j + 1] = gray;
      data[j + 2] = gray;
      data[j + 3] = pixels[i + 1];
    }
    return { width, height, data };
  }

  if (colorType === 0) {
    const transparentGray =
      transparency && transparency.length >= 2 ? transparency[1] : null;
    for (let i = 0, j = 0; i < pixels.length; i += 1, j += 4) {
      const gray = pixels[i];
      data[j] = gray;
      data[j + 1] = gray;
      data[j + 2] = gray;
      data[j + 3] = gray === transparentGray ? 0 : 255;
    }
    return { width, height, data };
  }

  if (colorType === 2) {
    const transparent = transparency && transparency.length >= 6;
    for (let i = 0, j = 0; i < pixels.length; i += 3, j += 4) {
      const r = pixels[i];
      const g = pixels[i + 1];
      const b = pixels[i + 2];
      data[j] = r;
      data[j + 1] = g;
      data[j + 2] = b;
      data[j + 3] =
        transparent && r === transparency[1] && g === transparency[3] && b === transparency[5]
          ? 0
          : 255;
    }
    return { width, height, data };
  }

  // colorType === 3: indexed palette
  const paletteSize = palette.length / 3;
  for (let i = 0, j = 0; i < pixels.length; i += 1, j += 4) {
    const index = pixels[i];
    if (index >= paletteSize) {
      throw new Error(`PNG decode: palette index ${index} out of range (${paletteSize} colors)`);
    }
    data[j] = palette[index * 3];
    data[j + 1] = palette[index * 3 + 1];
    data[j + 2] = palette[index * 3 + 2];
    data[j + 3] = transparency && index < transparency.length ? transparency[index] : 255;
  }
  return { width, height, data };
}

/**
 * Encode RGBA8 pixels as an 8-bit RGBA PNG.
 * @param {{ width: number, height: number, data: Uint8Array|Uint8ClampedArray }} image
 * @returns {Uint8Array}
 */
export function encodePng({ width, height, data } = {}) {
  if (!Number.isInteger(width) || width <= 0) throw new Error("PNG encode: width must be a positive integer");
  if (!Number.isInteger(height) || height <= 0) throw new Error("PNG encode: height must be a positive integer");
  if (!data || typeof data.length !== "number") throw new Error("PNG encode: missing RGBA data");
  const pixels = toBytes(data);
  const expected = width * height * 4;
  if (pixels.length < expected) {
    throw new Error(`PNG encode: expected at least ${expected} RGBA bytes, got ${pixels.length}`);
  }

  const rowBytes = width * 4;
  const raw = new Uint8Array((rowBytes + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const src = y * rowBytes;
    const dst = y * (rowBytes + 1) + 1;
    raw[dst - 1] = 0; // filter: none
    raw.set(pixels.subarray(src, src + rowBytes), dst);
  }

  const ihdr = new Uint8Array(13);
  writeU32(ihdr, 0, width);
  writeU32(ihdr, 4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // truecolor + alpha
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const idat = new Uint8Array(deflateSync(Buffer.from(raw), { level: 9 }));
  return concatBytes([
    PNG_SIGNATURE,
    buildChunk("IHDR", ihdr),
    buildChunk("IDAT", idat),
    buildChunk("IEND", new Uint8Array(0)),
  ]);
}
