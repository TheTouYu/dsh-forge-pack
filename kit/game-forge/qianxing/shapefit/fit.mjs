/**
 * Fit orchestration for qianxing/shapefit:
 *   prepare -> run primitive -> parse SVG -> refine colors/alphas
 *   -> metrics -> preview.
 *
 * Result (CONTRACT.md §3, plus documented extensions):
 * {
 *   width, height, primitives,
 *   backend: { path, command, elapsedMs, random, modes, alpha, workSize, background },
 *   metrics: { psnr, rmse, coverage, psnrByCount? },
 *   preview: { data, width, height } | null,
 *   warnings: string[],
 *   refine: { enabled, applied, iterations, psnrBefore, psnrAfter }   // shapefit extension
 * }
 *
 * primitives[0] is normally the full-canvas background rect parsed out of the
 * primitive SVG (isBackground: true). primitive paints that backdrop before
 * every figure, so keeping it in the list makes preview/PSNR/GIA/Lua/JSON
 * reproduce the same image. The color actually used for rendering and PSNR is
 * backend.background (= the parsed backdrop; the caller background is only
 * used to flatten alpha input before fitting).
 */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { encodePng } from "./png.mjs";
import { compositeOnBackground, loadPngFile, psnr as imagePsnr, resizeImage } from "./image.mjs";
import { normalizePrimitive } from "./model.mjs";
import { findPrimitiveBinary, parsePrimitiveSvg, primitiveInstallHint, runPrimitiveFit } from "./backend.mjs";
import { rasterizeCoverage, rasterizePrimitives } from "./raster.mjs";
import { evaluateFit } from "./metrics.mjs";

const DEFAULT_BACKGROUND = [255, 255, 255];
const PSNR_EPSILON = 1e-6;

function clamp(value, minimum, maximum) {
  return value < minimum ? minimum : value > maximum ? maximum : value;
}

function loadInput(input) {
  if (typeof input === "string") {
    try {
      return loadPngFile(input);
    } catch (error) {
      throw new Error('fitImage: unable to read input PNG "' + input + '": ' + error.message);
    }
  }
  if (
    input &&
    Number.isInteger(input.width) &&
    Number.isInteger(input.height) &&
    input.width > 0 &&
    input.height > 0 &&
    input.data &&
    typeof input.data.length === "number" &&
    input.data.length >= input.width * input.height * 4
  ) {
    return {
      width: input.width,
      height: input.height,
      data: Uint8ClampedArray.from(input.data.subarray(0, input.width * input.height * 4)),
    };
  }
  throw new Error("fitImage: input must be a PNG file path or a decoded { width, height, data } RGBA image");
}

function normalizeBackground(background) {
  if (!Array.isArray(background) || background.length !== 3) {
    throw new Error("fitImage: background must be [r, g, b]");
  }
  return background.map((value) => {
    if (!Number.isFinite(value)) throw new Error("fitImage: background channels must be finite numbers");
    return Math.round(clamp(value, 0, 255));
  });
}

function createCanvas(width, height, background) {
  const pixels = width * height;
  const canvas = new Float32Array(pixels * 4);
  for (let index = 0; index < pixels; index += 1) {
    const offset = index * 4;
    canvas[offset] = background[0];
    canvas[offset + 1] = background[1];
    canvas[offset + 2] = background[2];
    canvas[offset + 3] = 255;
  }
  return canvas;
}

function compositeIntoCanvas(canvas, primitive, coverageInfo, width) {
  const { bbox, coverage } = coverageInfo;
  if (bbox.width === 0 || bbox.height === 0 || primitive.alpha <= 0) return;
  const [red, green, blue] = primitive.color;
  let coverageOffset = 0;
  for (let y = bbox.y; y < bbox.y + bbox.height; y += 1) {
    for (let x = bbox.x; x < bbox.x + bbox.width; x += 1) {
      const cov = coverage[coverageOffset];
      coverageOffset += 1;
      if (cov <= 0) continue;
      const sourceAlpha = primitive.alpha * cov;
      if (sourceAlpha <= 0) continue;
      const offset = (y * width + x) * 4;
      const inverse = 1 - sourceAlpha;
      canvas[offset] = canvas[offset] * inverse + red * sourceAlpha;
      canvas[offset + 1] = canvas[offset + 1] * inverse + green * sourceAlpha;
      canvas[offset + 2] = canvas[offset + 2] * inverse + blue * sourceAlpha;
    }
  }
}

function canvasToImage(canvas, width, height) {
  const pixels = width * height;
  const data = new Uint8ClampedArray(pixels * 4);
  for (let index = 0; index < pixels; index += 1) {
    const offset = index * 4;
    data[offset] = canvas[offset];
    data[offset + 1] = canvas[offset + 1];
    data[offset + 2] = canvas[offset + 2];
    data[offset + 3] = 255;
  }
  return { width, height, data };
}

function canvasPsnr(canvas, target) {
  return imagePsnr(canvasToImage(canvas, target.width, target.height), target);
}

/**
 * Closed-form least-squares solve of one primitive's color + alpha against the
 * current canvas (canvas already contains every lower primitive):
 *   model = (1 - a*cov) * canvas + a*cov * color
 * Alternates the exact color solve and the exact alpha solve a few times.
 */
function solvePrimitiveColorAlpha(primitive, coverageInfo, canvas, target, width) {
  const { bbox, coverage } = coverageInfo;
  const targetData = target.data;
  let alpha = clamp(primitive.alpha > 0 ? primitive.alpha : 1, 0.01, 1);
  let color = primitive.color.slice();

  for (let iteration = 0; iteration < 4; iteration += 1) {
    // solve color for the current alpha
    const numerator = [0, 0, 0];
    let denominator = 0;
    let coverageOffset = 0;
    for (let y = bbox.y; y < bbox.y + bbox.height; y += 1) {
      for (let x = bbox.x; x < bbox.x + bbox.width; x += 1) {
        const cov = coverage[coverageOffset];
        coverageOffset += 1;
        if (cov <= 0) continue;
        const offset = (y * width + x) * 4;
        const sourceAlpha = alpha * cov;
        const inverse = 1 - sourceAlpha;
        numerator[0] += cov * (targetData[offset] - inverse * canvas[offset]);
        numerator[1] += cov * (targetData[offset + 1] - inverse * canvas[offset + 1]);
        numerator[2] += cov * (targetData[offset + 2] - inverse * canvas[offset + 2]);
        denominator += alpha * cov * cov;
      }
    }
    if (denominator > 1e-12) {
      color = numerator.map((value) => clamp(value / denominator, 0, 255));
    }

    // solve alpha for the current color
    let alphaNumerator = 0;
    let alphaDenominator = 0;
    coverageOffset = 0;
    for (let y = bbox.y; y < bbox.y + bbox.height; y += 1) {
      for (let x = bbox.x; x < bbox.x + bbox.width; x += 1) {
        const cov = coverage[coverageOffset];
        coverageOffset += 1;
        if (cov <= 0) continue;
        const offset = (y * width + x) * 4;
        const dr = color[0] - canvas[offset];
        const dg = color[1] - canvas[offset + 1];
        const db = color[2] - canvas[offset + 2];
        const tr = targetData[offset] - canvas[offset];
        const tg = targetData[offset + 1] - canvas[offset + 1];
        const tb = targetData[offset + 2] - canvas[offset + 2];
        alphaNumerator += cov * (dr * tr + dg * tg + db * tb);
        alphaDenominator += cov * cov * (dr * dr + dg * dg + db * db);
      }
    }
    if (alphaDenominator > 1e-12) {
      alpha = clamp(alphaNumerator / alphaDenominator, 0, 1);
    }
    if (alpha > 1e-6) continue;
    break;
  }

  return normalizePrimitive({
    type: primitive.type,
    cx: primitive.cx,
    cy: primitive.cy,
    w: primitive.w,
    h: primitive.h,
    angle: primitive.angle,
    color,
    alpha,
    isBackground: primitive.isBackground === true,
  });
}

/**
 * Refine every primitive's color/alpha bottom-to-top, 1..N exact passes.
 * A pass is only accepted when it strictly improves PSNR over the previous
 * best, so the returned PSNR is never lower than the input PSNR.
 *
 * Exported as a shapefit extension so tests/advanced callers can exercise the
 * refinement deterministically without spawning the primitive backend.
 */
export function refinePrimitives(primitives, target, { width, height, background, iterations = 2 }) {
  let best = primitives.map((primitive) => normalizePrimitive(primitive));
  const initialCanvas = createCanvas(width, height, background);
  for (const primitive of best) {
    compositeIntoCanvas(initialCanvas, primitive, rasterizeCoverage(primitive, { width, height }), width);
  }
  let bestPsnr = canvasPsnr(initialCanvas, target);
  let appliedIterations = 0;

  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const canvas = createCanvas(width, height, background);
    const refined = [];
    for (const primitive of best) {
      const coverageInfo = rasterizeCoverage(primitive, { width, height });
      // The parsed backdrop is the PSNR comparison basis; keep it exact and
      // only solve the figure colors/alphas on top of it.
      if (primitive.isBackground === true || coverageInfo.bbox.width === 0) {
        refined.push(primitive);
        compositeIntoCanvas(canvas, primitive, coverageInfo, width);
        continue;
      }
      const solved = solvePrimitiveColorAlpha(primitive, coverageInfo, canvas, target, width);
      refined.push(solved);
      compositeIntoCanvas(canvas, solved, coverageInfo, width);
    }
    const psnrValue = canvasPsnr(canvas, target);
    if (!(psnrValue > bestPsnr + PSNR_EPSILON)) break;
    best = refined;
    bestPsnr = psnrValue;
    appliedIterations += 1;
  }

  return { primitives: best, psnr: bestPsnr, appliedIterations };
}

function countCheckpoints(count) {
  const checkpoints = new Set();
  for (const value of [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000]) {
    if (value < count) checkpoints.add(value);
  }
  checkpoints.add(count);
  return [...checkpoints].sort((a, b) => a - b);
}

function buildPsnrByCount(primitives, target, { width, height, background }) {
  return countCheckpoints(primitives.length).map((count) => {
    const rendered = rasterizePrimitives(primitives.slice(0, count), { width, height, background });
    return { count, psnr: imagePsnr({ width, height, data: rendered.data }, target) };
  });
}

/**
 * Fit an image with the primitive backend and return the canonical primitives
 * plus quality metrics and a preview.
 *
 * @param {object} options
 * @param {string|{width:number,height:number,data:Uint8ClampedArray}} options.input
 * @param {number} [options.count=200] total primitive budget
 * @param {number[]} [options.modes=[3,5]] primitive modes (3=ellipse, 5=rotated rect, ...)
 * @param {number} [options.alpha=160] primitive -a starting alpha 0..255
 * @param {number} [options.workSize=256] max fitting resolution (never upscales)
 * @param {number|null} [options.outputSize=null] primitive -s output size, default = fit size
 * @param {number[]} [options.background=[255,255,255]] opaque fitting background
 * @param {boolean} [options.transparent=false] render the preview on a transparent canvas
 *        (the parsed background rect is skipped from primitives in this mode)
 * @param {string|null} [options.primitivePath=null] explicit primitive executable
 * @param {number} [options.timeoutMs=600000]
 * @param {boolean} [options.refine=true] least-squares color/alpha refinement
 * @param {boolean} [options.preview=true] render the preview image
 * @returns {Promise<object>} fit result (see file header)
 */
export async function fitImage({
  input,
  count = 200,
  modes = [3, 5],
  alpha = 160,
  workSize = 256,
  outputSize = null,
  background = DEFAULT_BACKGROUND,
  transparent = false,
  primitivePath = null,
  timeoutMs = 600000,
  refine = true,
  preview = true,
} = {}) {
  if (!Number.isInteger(count) || count < 1) throw new Error("fitImage: count must be a positive integer");
  if (!Number.isInteger(workSize) || workSize < 1) throw new Error("fitImage: workSize must be a positive integer");
  if (outputSize !== null && outputSize !== undefined && (!Number.isInteger(outputSize) || outputSize < 1)) {
    throw new Error("fitImage: outputSize must be null or a positive integer");
  }
  if (!Number.isInteger(alpha) || alpha < 0 || alpha > 255) throw new Error("fitImage: alpha must be an integer 0..255");
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new Error("fitImage: timeoutMs must be a positive number");

  const source = loadInput(input);
  const { width, height } = source;
  const bg = normalizeBackground(background);
  const targetOpaque = compositeOnBackground(source, bg);

  // Fit at most workSize pixels on the longest side; never upscale.
  const maxDimension = Math.max(width, height);
  const fitMax = Math.min(maxDimension, workSize);
  const fitScale = fitMax / maxDimension;
  const fitWidth = Math.max(1, Math.round(width * fitScale));
  const fitHeight = Math.max(1, Math.round(height * fitScale));
  const fitTarget =
    fitWidth === width && fitHeight === height ? targetOpaque : resizeImage(targetOpaque, fitWidth, fitHeight);

  const binary = primitivePath ? { path: path.resolve(primitivePath), source: "explicit" } : findPrimitiveBinary();
  if (!binary) throw new Error("fitImage: " + primitiveInstallHint());

  const tempDir = mkdtempSync(path.join(tmpdir(), "shapefit-"));
  try {
    const inputPngPath = path.join(tempDir, "input.png");
    const outputSvgPath = path.join(tempDir, "output.svg");
    writeFileSync(inputPngPath, encodePng(fitTarget));

    const svgSize = outputSize === null || outputSize === undefined ? fitMax : outputSize;
    const run = runPrimitiveFit({
      inputPngPath,
      outputSvgPath,
      count,
      modes,
      alpha,
      workSize: fitMax,
      outputSize: svgSize,
      timeoutMs,
      binaryPath: binary.path,
    });

    // Transparent mode keeps the figure-only list so the preview can show
    // real transparency; otherwise the parsed backdrop becomes primitives[0].
    const parsed = parsePrimitiveSvg(run.svg, {
      targetWidth: width,
      targetHeight: height,
      skipBackground: Boolean(transparent),
    });
    const warnings = [...parsed.warnings];
    const parsedBackground = Array.isArray(parsed.background) ? parsed.background : null;
    // The backend picks its own backdrop (average color of the fitting image);
    // metrics/preview must use that same color, otherwise a dark image is
    // scored against a white canvas and PSNR collapses.
    const referenceBackground = parsedBackground ?? bg;
    const targetForMetrics = compositeOnBackground(source, referenceBackground);
    if (!transparent && parsedBackground) {
      const differs =
        parsedBackground[0] !== bg[0] || parsedBackground[1] !== bg[1] || parsedBackground[2] !== bg[2];
      if (differs) {
        warnings.push(
          "effective background [" +
            parsedBackground.join(",") +
            "] taken from the primitive SVG; requested background [" +
            bg.join(",") +
            "] is only used to flatten alpha input before fitting",
        );
      }
    }
    if (fitWidth !== width || fitHeight !== height) {
      warnings.unshift(
        "fit input downscaled " +
          width +
          "x" +
          height +
          " -> " +
          fitWidth +
          "x" +
          fitHeight +
          " (workSize=" +
          workSize +
          "); primitives are scaled back to full resolution",
      );
    }
    if (parsed.primitives.length === 0) {
      throw new Error("fitImage: primitive produced no parseable primitives (see warnings)");
    }

    let primitives = parsed.primitives.map((primitive) => normalizePrimitive(primitive));
    const initial = evaluateFit(primitives, targetForMetrics, { background: referenceBackground });
    const refineReport = {
      enabled: Boolean(refine),
      applied: false,
      iterations: 0,
      psnrBefore: initial.psnr,
      psnrAfter: initial.psnr,
    };
    const figureCount = primitives.filter((primitive) => !(primitive && primitive.isBackground === true)).length;
    if (refine && figureCount > 1) {
      const refined = refinePrimitives(primitives, targetForMetrics, {
        width,
        height,
        background: referenceBackground,
        iterations: 2,
      });
      if (refined.psnr > initial.psnr + PSNR_EPSILON) {
        primitives = refined.primitives;
        refineReport.applied = true;
        refineReport.iterations = refined.appliedIterations;
      } else {
        warnings.push("refine: kept parsed colors/alphas (no PSNR improvement)");
      }
    }

    const metricsBase = evaluateFit(primitives, targetForMetrics, { background: referenceBackground });
    refineReport.psnrAfter = metricsBase.psnr;
    const psnrByCount =
      primitives.length >= 2
        ? buildPsnrByCount(primitives, targetForMetrics, { width, height, background: referenceBackground })
        : undefined;

    let previewResult = null;
    if (preview) {
      const rendered = rasterizePrimitives(primitives, {
        width,
        height,
        background: transparent ? null : referenceBackground,
      });
      previewResult = { width, height, data: rendered.data };
    }

    return {
      width,
      height,
      primitives,
      backend: {
        path: binary.path,
        command: run.command,
        elapsedMs: run.elapsedMs,
        random: true,
        modes: [...modes],
        alpha,
        workSize: fitMax,
        background: referenceBackground,
      },
      metrics: psnrByCount ? { ...metricsBase, psnrByCount } : metricsBase,
      preview: previewResult,
      warnings,
      refine: refineReport,
    };
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}
