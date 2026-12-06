/**
 * Fit metrics for qianxing/shapefit.
 *
 * evaluateFit() renders primitives over the requested background and compares
 * the render with the target image (PSNR / RMSE over RGB, see image.mjs).
 */

import { compositeOnBackground, psnr as imagePsnr, rmse as imageRmse } from "./image.mjs";
import { rasterizePrimitives } from "./raster.mjs";

function hasTransparency(image) {
  const { data } = image;
  for (let index = 3; index < data.length; index += 4) {
    if (data[index] < 255) return true;
  }
  return false;
}

function assertTarget(target) {
  if (
    !target ||
    !Number.isInteger(target.width) ||
    !Number.isInteger(target.height) ||
    target.width <= 0 ||
    target.height <= 0 ||
    !target.data ||
    target.data.length < target.width * target.height * 4
  ) {
    throw new Error("evaluateFit: target must be { width, height, data } RGBA with positive integer dimensions");
  }
}

/**
 * Evaluate how well a primitive list reproduces a target image.
 *
 * - The render uses the given background (null = transparent canvas).
 * - If the target has transparent pixels and a background is provided, the
 *   target is composited onto that background before comparison, so PSNR is
 *   meaningful.
 * - coverage = union area fraction of the figure primitives (mean rendered
 *   alpha on a transparent canvas), 0..1; background primitives
 *   (isBackground: true) are excluded so a parsed backdrop does not report
 *   coverage 1.
 *
 * @param {object[]} primitives canonical primitives, bottom first
 * @param {{width:number,height:number,data:Uint8ClampedArray|Uint8Array}} target RGBA image
 * @param {{background?: number[]|null}} [options]
 * @returns {{ psnr: number, rmse: number, coverage: number }}
 */
export function evaluateFit(primitives, target, { background = [255, 255, 255] } = {}) {
  assertTarget(target);
  const { width, height } = target;
  const reference = hasTransparency(target) && background ? compositeOnBackground(target, background) : target;

  const rendered = { width, height, data: rasterizePrimitives(primitives, { width, height, background }).data };
  const psnr = imagePsnr(rendered, reference);
  const rmse = imageRmse(rendered, reference);

  const foreground = primitives.filter((primitive) => !(primitive && primitive.isBackground === true));
  const transparent = rasterizePrimitives(foreground, { width, height, background: null });
  let alphaSum = 0;
  for (let index = 3; index < transparent.data.length; index += 4) alphaSum += transparent.data[index];
  const coverage = alphaSum / (255 * width * height);

  return { psnr, rmse, coverage };
}
