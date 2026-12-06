/**
 * Image helpers for qianxing/shapefit.
 *
 * Coordinate convention (see CONTRACT.md §1): model coordinates are continuous
 * image-edge coordinates, origin at the top-left corner, X right, Y down.
 * Pixel (x, y) covers [x, x+1) x [y, y+1); its center is (x + 0.5, y + 0.5).
 * A width x height image therefore spans [0, width] x [0, height] and its
 * center is (width / 2, height / 2).
 *
 * All images are { width, height, data } with data = RGBA8 bytes.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { decodePng, encodePng } from "./png.mjs";

function assertImage(image, label = "image") {
  if (
    !image ||
    !Number.isInteger(image.width) ||
    !Number.isInteger(image.height) ||
    image.width <= 0 ||
    image.height <= 0
  ) {
    throw new Error(`${label}: width and height must be positive integers`);
  }
  if (!image.data || typeof image.data.length !== "number" || image.data.length < image.width * image.height * 4) {
    throw new Error(`${label}: data must contain width*height*4 RGBA bytes`);
  }
  return image;
}

function copyImage(image) {
  return { width: image.width, height: image.height, data: Uint8ClampedArray.from(image.data.subarray(0, image.width * image.height * 4)) };
}

/** Load a PNG file from disk and decode it to RGBA8. */
export function loadPngFile(filePath) {
  if (typeof filePath !== "string" || filePath.length === 0) {
    throw new Error("loadPngFile: file path is required");
  }
  return decodePng(readFileSync(filePath));
}

/** Encode an image as PNG and write it to disk. */
export function savePngFile(filePath, image) {
  assertImage(image);
  writeFileSync(filePath, encodePng(image));
}

/**
 * Resize an image. Downscaling uses box/area averaging; upscaling uses
 * bilinear interpolation. Any mixed resize (one axis up, one axis down)
 * takes the bilinear path so no pixels are invented by the area filter.
 */
export function resizeImage(image, width, height) {
  assertImage(image);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error("resizeImage: target width and height must be positive integers");
  }
  if (width === image.width && height === image.height) return copyImage(image);

  const src = image.data;
  const srcW = image.width;
  const srcH = image.height;
  const out = new Uint8ClampedArray(width * height * 4);

  if (width <= srcW && height <= srcH) {
    // area average
    const sx = srcW / width;
    const sy = srcH / height;
    for (let dy = 0; dy < height; dy += 1) {
      const y0 = dy * sy;
      const y1 = (dy + 1) * sy;
      const iy0 = Math.floor(y0);
      const iy1 = Math.min(srcH, Math.ceil(y1));
      for (let dx = 0; dx < width; dx += 1) {
        const x0 = dx * sx;
        const x1 = (dx + 1) * sx;
        const ix0 = Math.floor(x0);
        const ix1 = Math.min(srcW, Math.ceil(x1));
        const sums = [0, 0, 0, 0];
        let totalWeight = 0;
        for (let y = iy0; y < iy1; y += 1) {
          const wy = Math.min(y1, y + 1) - Math.max(y0, y);
          if (wy <= 0) continue;
          for (let x = ix0; x < ix1; x += 1) {
            const wx = Math.min(x1, x + 1) - Math.max(x0, x);
            if (wx <= 0) continue;
            const weight = wx * wy;
            const offset = (y * srcW + x) * 4;
            sums[0] += src[offset] * weight;
            sums[1] += src[offset + 1] * weight;
            sums[2] += src[offset + 2] * weight;
            sums[3] += src[offset + 3] * weight;
            totalWeight += weight;
          }
        }
        const dst = (dy * width + dx) * 4;
        if (totalWeight > 0) {
          out[dst] = sums[0] / totalWeight;
          out[dst + 1] = sums[1] / totalWeight;
          out[dst + 2] = sums[2] / totalWeight;
          out[dst + 3] = sums[3] / totalWeight;
        }
      }
    }
    return { width, height, data: out };
  }

  // bilinear
  const sx = srcW / width;
  const sy = srcH / height;
  for (let dy = 0; dy < height; dy += 1) {
    const fy = Math.min(Math.max((dy + 0.5) * sy - 0.5, 0), srcH - 1);
    const y0 = Math.floor(fy);
    const y1 = Math.min(y0 + 1, srcH - 1);
    const ty = fy - y0;
    for (let dx = 0; dx < width; dx += 1) {
      const fx = Math.min(Math.max((dx + 0.5) * sx - 0.5, 0), srcW - 1);
      const x0 = Math.floor(fx);
      const x1 = Math.min(x0 + 1, srcW - 1);
      const tx = fx - x0;
      const top = (y0 * srcW + x0) * 4;
      const topRight = (y0 * srcW + x1) * 4;
      const bottom = (y1 * srcW + x0) * 4;
      const bottomRight = (y1 * srcW + x1) * 4;
      const dst = (dy * width + dx) * 4;
      for (let channel = 0; channel < 4; channel += 1) {
        const topValue = src[top + channel] * (1 - tx) + src[topRight + channel] * tx;
        const bottomValue = src[bottom + channel] * (1 - tx) + src[bottomRight + channel] * tx;
        out[dst + channel] = topValue * (1 - ty) + bottomValue * ty;
      }
    }
  }
  return { width, height, data: out };
}

/**
 * Flatten an RGBA image onto an opaque background color.
 * Transparent pixels take on the background color.
 */
export function compositeOnBackground(image, background) {
  assertImage(image);
  if (!Array.isArray(background) || background.length !== 3) {
    throw new Error("compositeOnBackground: background must be [r, g, b]");
  }
  const [br, bg, bb] = background.map((value) => {
    if (!Number.isFinite(value)) throw new Error("compositeOnBackground: background channels must be finite numbers");
    return Math.min(255, Math.max(0, Math.round(value)));
  });
  const { width, height, data } = image;
  const out = new Uint8ClampedArray(width * height * 4);
  for (let i = 0, o = 0; i < width * height * 4; i += 4, o += 4) {
    const alpha = data[i + 3] / 255;
    out[o] = data[i] * alpha + br * (1 - alpha);
    out[o + 1] = data[i + 1] * alpha + bg * (1 - alpha);
    out[o + 2] = data[i + 2] * alpha + bb * (1 - alpha);
    out[o + 3] = 255;
  }
  return { width, height, data: out };
}

/**
 * PSNR over RGB channels only (alpha is ignored, as per CONTRACT.md §3).
 * Identical images return Infinity.
 */
export function psnr(a, b) {
  assertImage(a, "psnr(a)");
  assertImage(b, "psnr(b)");
  if (a.width !== b.width || a.height !== b.height) {
    throw new Error(`psnr: image sizes differ (${a.width}x${a.height} vs ${b.width}x${b.height})`);
  }
  let squaredError = 0;
  const pixels = a.width * a.height;
  for (let i = 0; i < pixels; i += 1) {
    const offset = i * 4;
    const dr = a.data[offset] - b.data[offset];
    const dg = a.data[offset + 1] - b.data[offset + 1];
    const db = a.data[offset + 2] - b.data[offset + 2];
    squaredError += dr * dr + dg * dg + db * db;
  }
  const mse = squaredError / (pixels * 3);
  if (mse === 0) return Infinity;
  return 10 * Math.log10((255 * 255) / mse);
}

/** RMSE over RGB channels only. */
export function rmse(a, b) {
  assertImage(a, "rmse(a)");
  assertImage(b, "rmse(b)");
  if (a.width !== b.width || a.height !== b.height) {
    throw new Error(`rmse: image sizes differ (${a.width}x${a.height} vs ${b.width}x${b.height})`);
  }
  let squaredError = 0;
  const pixels = a.width * a.height;
  for (let i = 0; i < pixels; i += 1) {
    const offset = i * 4;
    const dr = a.data[offset] - b.data[offset];
    const dg = a.data[offset + 1] - b.data[offset + 1];
    const db = a.data[offset + 2] - b.data[offset + 2];
    squaredError += dr * dr + dg * dg + db * db;
  }
  return Math.sqrt(squaredError / (pixels * 3));
}

/**
 * Amplified absolute-difference image (RGB difference spread into all three
 * channels, alpha 255). Default amplification is 4x; pass { amplify } to tune.
 */
export function diffImage(a, b, { amplify = 4 } = {}) {
  assertImage(a, "diffImage(a)");
  assertImage(b, "diffImage(b)");
  if (a.width !== b.width || a.height !== b.height) {
    throw new Error(`diffImage: image sizes differ (${a.width}x${a.height} vs ${b.width}x${b.height})`);
  }
  if (!Number.isFinite(amplify) || amplify <= 0) throw new Error("diffImage: amplify must be a positive number");
  const { width, height } = a;
  const out = new Uint8ClampedArray(width * height * 4);
  for (let offset = 0; offset < width * height * 4; offset += 4) {
    const dr = Math.abs(a.data[offset] - b.data[offset]);
    const dg = Math.abs(a.data[offset + 1] - b.data[offset + 1]);
    const db = Math.abs(a.data[offset + 2] - b.data[offset + 2]);
    out[offset] = dr * amplify;
    out[offset + 1] = dg * amplify;
    out[offset + 2] = db * amplify;
    out[offset + 3] = 255;
  }
  return { width, height, data: out };
}
