/**
 * primitive backend for qianxing/shapefit.
 *
 * Wraps the fogleman/primitive CLI (MIT): locate the executable, run one fit,
 * and parse the produced SVG back into canonical Primitives (CONTRACT.md §1).
 *
 * Coordinate note (measured 2026-12-04 against primitive.exe, see tests):
 * - primitive resizes the input to the -r size (Go resize.Thumbnail, aspect
 *   preserved) and emits shapes in "work image" pixel coordinates.
 * - the SVG root width/height is the -s output size and the shapes live inside
 *   <g transform="scale(S) translate(0.5 0.5)">, i.e. a point p lands at
 *   S * (p + 0.5) in SVG output pixels.
 * - therefore: model coordinate = (S * (p + 0.5)) * (targetSize / svgSize),
 *   which is what parsePrimitiveSvg() computes. The 0.5 shift is the pixel
 *   center offset and must not be dropped.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

import { angleDeg, normalizePrimitive } from "./model.mjs";

const IS_WINDOWS = process.platform === "win32";
const BINARY_NAMES = IS_WINDOWS ? ["primitive.exe", "primitive"] : ["primitive", "primitive.exe"];

/**
 * CLI modes understood by shapefit: 1 triangle, 2 rect, 3 ellipse, 4 circle,
 * 5 rotated rect, 7 rotated ellipse. Mode 0 (combo) and 6 (beziers) mix in
 * shapes outside the client template model; mode 8 (polygon) is also rejected
 * because our triangle model only approximates arbitrary polygons.
 */
export const SUPPORTED_MODES = Object.freeze([1, 2, 3, 4, 5, 7]);

const INSTALL_HINT =
  "primitive backend not found. Install it with " +
  '"E:/tools/go/bin/go.exe install github.com/fogleman/primitive@latest" ' +
  "then make sure %USERPROFILE%/go/bin (or the Go bin directory) is on PATH, " +
  "or set GAMEFORGE_PRIMITIVE, or pass an explicit primitivePath.";

/** Human-readable installation guidance for backend-not-found errors. */
export function primitiveInstallHint() {
  return INSTALL_HINT;
}

function lookupEnv(env, name) {
  if (env && typeof env === "object") {
    const direct = env[name];
    if (direct !== undefined) return direct;
    const lower = name.toLowerCase();
    for (const key of Object.keys(env)) {
      if (key.toLowerCase() === lower) return env[key];
    }
  }
  // Fall back to the real process environment for anything not overridden
  // (callers pass env={} in tests; USERPROFILE/HOME must still resolve).
  if (process.env && process.env[name] !== undefined) return process.env[name];
  return undefined;
}

function isFile(candidate) {
  try {
    return statSync(candidate).isFile();
  } catch {
    return false;
  }
}

function resolveCandidate(candidate) {
  if (typeof candidate !== "string" || candidate.trim().length === 0) return null;
  const resolved = path.resolve(candidate);
  return isFile(resolved) ? resolved : null;
}

/**
 * Locate the primitive executable.
 * Order: GAMEFORGE_PRIMITIVE -> extraPaths -> PATH -> %USERPROFILE%/go/bin
 *        -> E:/tools/go/bin.
 *
 * @param {{ env?: object|null, extraPaths?: string[], includeDefaults?: boolean }} [options]
 * @returns {{ path: string, source: string } | null}
 */
export function findPrimitiveBinary({ env = process.env, extraPaths = [], includeDefaults = true } = {}) {
  const explicit = lookupEnv(env, "GAMEFORGE_PRIMITIVE");
  if (typeof explicit === "string" && explicit.trim().length > 0) {
    const resolved = resolveCandidate(explicit);
    if (!resolved) {
      throw new Error(
        'GAMEFORGE_PRIMITIVE is set to "' + explicit + '" but no executable file exists there. ' + INSTALL_HINT,
      );
    }
    return { path: resolved, source: "env" };
  }

  if (!Array.isArray(extraPaths)) throw new Error("findPrimitiveBinary: extraPaths must be an array of paths");
  for (const candidate of extraPaths) {
    const resolved = resolveCandidate(candidate);
    if (resolved) return { path: resolved, source: "extra" };
  }

  if (!includeDefaults) return null;

  const pathValue = lookupEnv(env, "PATH") ?? lookupEnv(env, "Path") ?? "";
  for (const directory of String(pathValue).split(path.delimiter)) {
    if (!directory) continue;
    for (const name of BINARY_NAMES) {
      const resolved = resolveCandidate(path.join(directory, name));
      if (resolved) return { path: resolved, source: "path" };
    }
  }

  const home = lookupEnv(env, "USERPROFILE") ?? lookupEnv(env, "HOME") ?? homedir();
  if (home) {
    for (const name of BINARY_NAMES) {
      const resolved = resolveCandidate(path.join(home, "go", "bin", name));
      if (resolved) return { path: resolved, source: "userprofile-go-bin" };
    }
  }

  const goToolsBin = "E:\\tools\\go\\bin";
  for (const name of BINARY_NAMES) {
    const resolved = resolveCandidate(path.join(goToolsBin, name));
    if (resolved) return { path: resolved, source: "go-tools-bin" };
  }

  return null;
}

/** Run \`primitive -h\` and report whether the executable looks usable. */
export function probePrimitive(binaryPath) {
  if (typeof binaryPath !== "string" || binaryPath.length === 0) {
    throw new Error("probePrimitive: binary path is required");
  }
  const result = spawnSync(binaryPath, ["-h"], { encoding: "utf8", timeout: 15000, windowsHide: true });
  const raw = ((result.stdout ?? "") + (result.stderr ?? "")).trim();
  const ok = !result.error && (/usage/i.test(raw) || (/1=triangle/i.test(raw) && /-i\s+string/i.test(raw)));
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const versionLine =
    lines.find((line) => /usage of /i.test(line)) ?? lines.find((line) => /1=triangle/i.test(line)) ?? lines[0] ?? "";
  return { ok, versionLine, raw };
}

function splitCounts(count, modeCount) {
  const counts = new Array(modeCount).fill(Math.floor(count / modeCount));
  for (let index = 0; index < count % modeCount; index += 1) counts[index] += 1;
  return counts;
}

/**
 * Run one primitive fit.
 *
 * \`command\` in the result is the full argv array (binary first). The optional
 * \`binaryPath\` key is a shapefit extension used by fitImage({ primitivePath }).
 *
 * @returns {{ svg: string, command: string[], elapsedMs: number }}
 */
export function runPrimitiveFit({
  inputPngPath,
  outputSvgPath,
  count = 200,
  modes = [3, 5],
  alpha = 160,
  workSize = 256,
  outputSize = null,
  timeoutMs = 600000,
  binaryPath = null,
} = {}) {
  if (typeof inputPngPath !== "string" || !inputPngPath) throw new Error("runPrimitiveFit: inputPngPath is required");
  if (typeof outputSvgPath !== "string" || !outputSvgPath) throw new Error("runPrimitiveFit: outputSvgPath is required");
  if (!isFile(path.resolve(inputPngPath))) throw new Error('runPrimitiveFit: input PNG not found at "' + inputPngPath + '"');
  if (!Number.isInteger(count) || count < 1) throw new Error("runPrimitiveFit: count must be a positive integer");
  if (!Array.isArray(modes) || modes.length === 0) throw new Error("runPrimitiveFit: modes must be a non-empty array");
  const normalizedModes = modes.map((mode) => {
    if (!Number.isInteger(mode) || !SUPPORTED_MODES.includes(mode)) {
      throw new Error(
        "runPrimitiveFit: unsupported mode " + String(mode) + " (supported: " + SUPPORTED_MODES.join(", ") + ")",
      );
    }
    return mode;
  });
  if (!Number.isInteger(alpha) || alpha < 0 || alpha > 255) throw new Error("runPrimitiveFit: alpha must be an integer 0..255");
  if (!Number.isInteger(workSize) || workSize < 1) throw new Error("runPrimitiveFit: workSize must be a positive integer");
  const size = outputSize === null || outputSize === undefined ? workSize : outputSize;
  if (!Number.isInteger(size) || size < 1) throw new Error("runPrimitiveFit: outputSize must be a positive integer");
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new Error("runPrimitiveFit: timeoutMs must be a positive number");

  const binary = typeof binaryPath === "string" && binaryPath.length > 0 ? binaryPath : findPrimitiveBinary();
  const binaryFile = typeof binary === "string" ? binary : binary ? binary.path : null;
  if (!binaryFile || !isFile(binaryFile)) {
    throw new Error(
      "runPrimitiveFit: primitive binary not found" +
        (binaryFile ? ' at "' + binaryFile + '"' : "") +
        ". " +
        INSTALL_HINT,
    );
  }

  const counts = splitCounts(count, normalizedModes.length);
  const args = [
    "-i",
    inputPngPath,
    "-o",
    outputSvgPath,
    "-a",
    String(alpha),
    "-r",
    String(workSize),
    "-s",
    String(size),
  ];
  normalizedModes.forEach((mode, index) => {
    if (counts[index] <= 0) return;
    args.push("-m", String(mode), "-n", String(counts[index]));
  });

  mkdirSync(path.dirname(path.resolve(outputSvgPath)), { recursive: true });
  const startedAt = Date.now();
  const result = spawnSync(binaryFile, args, {
    encoding: "utf8",
    timeout: timeoutMs,
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  const elapsedMs = Date.now() - startedAt;

  if (result.error) {
    if (result.error.code === "ETIMEDOUT") {
      throw new Error("runPrimitiveFit: primitive timed out after " + timeoutMs + "ms (command: " + args.join(" ") + ")");
    }
    throw new Error("runPrimitiveFit: failed to start primitive: " + result.error.message);
  }
  if (result.status !== 0) {
    const stderrTail = String(result.stderr ?? "").trim().split(/\r?\n/).slice(-4).join(" | ");
    const stdoutTail = String(result.stdout ?? "").trim().split(/\r?\n/).slice(-2).join(" | ");
    throw new Error(
      "runPrimitiveFit: primitive exited with code " +
        result.status +
        (stderrTail ? " (stderr: " + stderrTail + ")" : "") +
        (stdoutTail ? " (stdout: " + stdoutTail + ")" : ""),
    );
  }
  if (!isFile(path.resolve(outputSvgPath))) {
    throw new Error('runPrimitiveFit: primitive did not write the SVG to "' + outputSvgPath + '"');
  }
  const svg = readFileSync(path.resolve(outputSvgPath), "utf8");
  if (svg.trim().length === 0) throw new Error("runPrimitiveFit: primitive produced an empty SVG");
  return { svg, command: [binaryFile, ...args], elapsedMs };
}

// ── Minimal SVG reader ──────────────────────────────────────────────────────
// The primitive SVG output is small and machine generated; this tiny reader
// covers elements + attributes (no DTD, no entity expansion beyond the basics).

const IDENTITY = Object.freeze([1, 0, 0, 1, 0, 0]);

function decodeEntities(value) {
  return value.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, entity) => {
    switch (entity) {
      case "amp":
        return "&";
      case "lt":
        return "<";
      case "gt":
        return ">";
      case "quot":
        return '"';
      case "apos":
        return "'";
      default: {
        if (entity.startsWith("#x")) return String.fromCodePoint(Number.parseInt(entity.slice(2), 16));
        if (entity.startsWith("#")) return String.fromCodePoint(Number.parseInt(entity.slice(1), 10));
        return match;
      }
    }
  });
}

function parseXml(text) {
  const document = { name: "#document", attrs: {}, children: [] };
  const stack = [document];
  let index = 0;
  const length = text.length;
  while (index < length) {
    const char = text[index];
    if (char !== "<") {
      index += 1;
      continue;
    }
    if (text.startsWith("<!--", index)) {
      const end = text.indexOf("-->", index + 4);
      index = end < 0 ? length : end + 3;
      continue;
    }
    if (text.startsWith("<![CDATA[", index)) {
      const end = text.indexOf("]]>", index + 9);
      index = end < 0 ? length : end + 3;
      continue;
    }
    if (text.startsWith("<?", index) || text.startsWith("<!", index)) {
      const end = text.indexOf(">", index + 2);
      index = end < 0 ? length : end + 1;
      continue;
    }
    if (text[index + 1] === "/") {
      const end = text.indexOf(">", index + 2);
      if (end < 0) throw new Error("parsePrimitiveSvg: malformed closing tag");
      const closingName = text.slice(index + 2, end).trim();
      for (let depth = stack.length - 1; depth > 0; depth -= 1) {
        if (localName(stack[depth].name) === localName(closingName)) {
          stack.length = depth;
          break;
        }
      }
      index = end + 1;
      continue;
    }
    let end = index + 1;
    let quote = null;
    while (end < length) {
      const current = text[end];
      if (quote) {
        if (current === quote) quote = null;
      } else if (current === '"' || current === "'") {
        quote = current;
      } else if (current === ">") {
        break;
      }
      end += 1;
    }
    if (end >= length) throw new Error("parsePrimitiveSvg: unterminated tag");
    let body = text.slice(index + 1, end);
    index = end + 1;
    let selfClosing = false;
    if (body.endsWith("/")) {
      selfClosing = true;
      body = body.slice(0, -1);
    }
    const nameMatch = /^([^\s/>]+)/.exec(body);
    if (!nameMatch) continue;
    const name = nameMatch[1];
    const attrBody = body.slice(nameMatch[1].length);
    const attrs = {};
    const attributeRegex = /([A-Za-z_:][-A-Za-z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let attributeMatch;
    while ((attributeMatch = attributeRegex.exec(attrBody)) !== null) {
      attrs[attributeMatch[1]] = decodeEntities(attributeMatch[2] ?? attributeMatch[3] ?? "");
    }
    const node = { name, attrs, children: [] };
    stack[stack.length - 1].children.push(node);
    if (!selfClosing) stack.push(node);
  }
  return document;
}

function localName(name) {
  const colon = name.indexOf(":");
  return colon === -1 ? name : name.slice(colon + 1);
}

function multiplyMatrix(m1, m2) {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function transformMatrix(value) {
  let matrix = IDENTITY;
  const regex = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  let match;
  while ((match = regex.exec(value)) !== null) {
    const numbers = match[2]
      .split(/[\s,]+/)
      .filter((part) => part.length > 0)
      .map(Number);
    if (numbers.some((number) => !Number.isFinite(number))) {
      throw new Error('parsePrimitiveSvg: malformed transform "' + value + '"');
    }
    let operation;
    switch (match[1]) {
      case "matrix":
        if (numbers.length !== 6) throw new Error("parsePrimitiveSvg: matrix() needs 6 numbers");
        operation = numbers;
        break;
      case "translate":
        operation = [1, 0, 0, 1, numbers[0] ?? 0, numbers[1] ?? 0];
        break;
      case "scale": {
        const sx = numbers[0] ?? 1;
        const sy = numbers.length > 1 ? numbers[1] : sx;
        operation = [sx, 0, 0, sy, 0, 0];
        break;
      }
      case "rotate": {
        const degrees = numbers[0] ?? 0;
        const radians = (degrees * Math.PI) / 180;
        const cos = Math.cos(radians);
        const sin = Math.sin(radians);
        const rotation = [cos, sin, -sin, cos, 0, 0];
        if (numbers.length >= 3) {
          const [cx, cy] = [numbers[1], numbers[2]];
          operation = multiplyMatrix(
            multiplyMatrix([1, 0, 0, 1, cx, cy], rotation),
            [1, 0, 0, 1, -cx, -cy],
          );
        } else {
          operation = rotation;
        }
        break;
      }
      case "skewX":
        operation = [1, 0, Math.tan(((numbers[0] ?? 0) * Math.PI) / 180), 1, 0, 0];
        break;
      case "skewY":
        operation = [1, Math.tan(((numbers[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0];
        break;
      default:
        throw new Error("parsePrimitiveSvg: unsupported transform " + match[1]);
    }
    matrix = multiplyMatrix(matrix, operation);
  }
  return matrix;
}

function applyMatrix(matrix, x, y) {
  return {
    x: matrix[0] * x + matrix[2] * y + matrix[4],
    y: matrix[1] * x + matrix[3] * y + matrix[5],
  };
}

function parseLength(value) {
  if (typeof value !== "string") return null;
  const match = /^\s*([-+]?[0-9]*\.?[0-9]+(?:[eE][-+]?[0-9]+)?)\s*(px)?\s*$/.exec(value);
  if (!match) return null;
  const number = Number(match[1]);
  return Number.isFinite(number) ? number : null;
}

function finishColor(color, fillOpacity, opacity, warnings) {
  let alpha = Number.isFinite(fillOpacity) ? fillOpacity : 1;
  if (opacity !== undefined) {
    const extra = Number(opacity);
    alpha *= Number.isFinite(extra) ? extra : 1;
  }
  if (!Number.isFinite(alpha)) {
    warnings.push('unreadable fill-opacity "' + String(fillOpacity) + '" treated as 1');
    alpha = 1;
  }
  return { color, alpha: Math.min(1, Math.max(0, alpha)) };
}

function parseColorWithAlpha(attrs, warnings) {
  const fill = attrs.fill;
  const fillOpacity = attrs["fill-opacity"];
  const opacity = attrs.opacity;
  if (fill === undefined || fill === null) {
    warnings.push("shape without fill attribute treated as black");
    return { color: [0, 0, 0], alpha: 1 };
  }
  const value = String(fill).trim().toLowerCase();
  if (value === "none") return null;
  let color = null;
  if (value.startsWith("#")) {
    let hex = value.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      hex = hex
        .split("")
        .map((digit) => digit + digit)
        .join("");
    }
    if (hex.length === 6 || hex.length === 8) {
      color = [
        Number.parseInt(hex.slice(0, 2), 16),
        Number.parseInt(hex.slice(2, 4), 16),
        Number.parseInt(hex.slice(4, 6), 16),
      ];
      if (hex.length === 8) {
        const alphaByte = Number.parseInt(hex.slice(6, 8), 16) / 255;
        const effective = (fillOpacity === undefined ? 1 : Number(fillOpacity)) * alphaByte;
        return finishColor(color, effective, opacity, warnings);
      }
    }
  } else if (value.startsWith("rgb")) {
    const numbers = value
      .slice(value.indexOf("(") + 1, value.lastIndexOf(")"))
      .split(/[\s,]+/)
      .filter((part) => part.length > 0)
      .map(Number);
    if (numbers.length >= 3 && numbers.slice(0, 3).every(Number.isFinite)) {
      color = numbers.slice(0, 3).map((channel) => Math.min(255, Math.max(0, Math.round(channel))));
    }
  }
  if (!color) {
    warnings.push('unrecognized fill color "' + fill + '" treated as black');
    color = [0, 0, 0];
  }
  return finishColor(color, fillOpacity === undefined ? 1 : Number(fillOpacity), opacity, warnings);
}

function numberAttr(attrs, name, fallback = 0) {
  const raw = attrs[name];
  if (raw === undefined) return fallback;
  const number = parseLength(raw);
  if (number === null) throw new Error('parsePrimitiveSvg: invalid numeric attribute ' + name + '="' + raw + '"');
  return number;
}

function parsePoints(value) {
  const numbers = String(value ?? "").match(/[-+]?[0-9]*\.?[0-9]+(?:[eE][-+]?[0-9]+)?/g);
  if (!numbers) return [];
  const parsed = numbers.map(Number);
  const points = [];
  for (let index = 0; index + 1 < parsed.length; index += 2) {
    points.push({ x: parsed[index], y: parsed[index + 1] });
  }
  return points;
}

function rotateVector(x, y, degrees) {
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return { x: cos * x - sin * y, y: sin * x + cos * y };
}

/**
 * Derive the canonical box triangle (apex up inside a w x h box, rotated by
 * angle) from three polygon points. Tries each edge as the box base and keeps
 * the orientation with the smallest vertex error.
 */
function triangleFromPoints(points) {
  const [p0, p1, p2] = points;
  const area2 = Math.abs((p1.x - p0.x) * (p2.y - p0.y) - (p2.x - p0.x) * (p1.y - p0.y));
  if (area2 < 1e-6) return null;

  const edges = [
    [0, 1, 2],
    [1, 2, 0],
    [2, 0, 1],
  ];
  let best = null;

  for (const [ai, bi, ci] of edges) {
    const edgeStart = points[ai];
    const edgeEnd = points[bi];
    const apex = points[ci];
    let angle = (Math.atan2(edgeEnd.y - edgeStart.y, edgeEnd.x - edgeStart.x) * 180) / Math.PI;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const radians = (angle * Math.PI) / 180;
      const cos = Math.cos(radians);
      const sin = Math.sin(radians);
      // rotate by -angle around the origin
      const back = (point) => ({ x: cos * point.x + sin * point.y, y: -sin * point.x + cos * point.y });
      const a = back(edgeStart);
      const b = back(edgeEnd);
      const c = back(apex);
      const baseY = (a.y + b.y) / 2;
      if (c.y > baseY + 1e-9 && attempt === 0) {
        // apex came out below the base; flip the base direction
        angle += 180;
        continue;
      }
      const minX = Math.min(a.x, b.x, c.x);
      const maxX = Math.max(a.x, b.x, c.x);
      const minY = Math.min(a.y, b.y, c.y);
      const maxY = Math.max(a.y, b.y, c.y);
      const width = maxX - minX;
      const height = maxY - minY;
      if (width <= 1e-9 || height <= 1e-9) break;

      const centerRotated = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
      const baseLeft = a.x <= b.x ? a : b;
      const baseRight = a.x <= b.x ? b : a;
      const error = Math.max(
        Math.hypot(c.x - centerRotated.x, c.y - minY),
        Math.hypot(baseLeft.x - minX, baseLeft.y - maxY),
        Math.hypot(baseRight.x - maxX, baseRight.y - maxY),
      );
      const candidate = {
        angle: angleDeg(angle),
        width,
        height,
        centerRotated,
        error,
        cos,
        sin,
      };
      if (!best || candidate.error < best.error) best = candidate;
      break;
    }
  }

  if (!best) return null;
  const center = {
    x: best.cos * best.centerRotated.x - best.sin * best.centerRotated.y,
    y: best.sin * best.centerRotated.x + best.cos * best.centerRotated.y,
  };
  return {
    cx: center.x,
    cy: center.y,
    w: best.width,
    h: best.height,
    angle: best.angle,
    error: best.error,
  };
}

/**
 * Parse a primitive-generated SVG back into canonical Primitives.
 *
 * The full-canvas background rect that primitive paints first is returned as
 * primitives[0] (a full-canvas rect with isBackground: true) unless
 * skipBackground is set, so previews/metrics/exports all start from the same
 * background color. parsed.background always reports that color.
 *
 * @param {string} svgText
 * @param {{ targetWidth: number, targetHeight: number, skipBackground?: boolean }} options
 *        original image pixel size; primitives are mapped back into that
 *        coordinate space.
 * @returns {{
 *   primitives: Array<object>,
 *   background: number[]|null,   // [r,g,b] of the full-canvas rect, if present
 *   warnings: string[]
 * }}
 */
export function parsePrimitiveSvg(svgText, { targetWidth, targetHeight, skipBackground = false } = {}) {
  if (typeof svgText !== "string" || svgText.trim().length === 0) {
    throw new Error("parsePrimitiveSvg: empty SVG input");
  }
  if (!Number.isFinite(targetWidth) || targetWidth <= 0) throw new Error("parsePrimitiveSvg: targetWidth must be > 0");
  if (!Number.isFinite(targetHeight) || targetHeight <= 0) throw new Error("parsePrimitiveSvg: targetHeight must be > 0");

  const document = parseXml(svgText);
  const svgRoot = document.children.find((child) => localName(child.name) === "svg");
  if (!svgRoot) throw new Error("parsePrimitiveSvg: no <svg> root element");

  let svgWidth = parseLength(svgRoot.attrs.width);
  let svgHeight = parseLength(svgRoot.attrs.height);
  let viewBoxMinX = 0;
  let viewBoxMinY = 0;
  if (svgRoot.attrs.viewBox) {
    const numbers = svgRoot.attrs.viewBox
      .split(/[\s,]+/)
      .filter((part) => part.length > 0)
      .map(Number);
    if (numbers.length === 4 && numbers.every(Number.isFinite)) {
      viewBoxMinX = numbers[0];
      viewBoxMinY = numbers[1];
      if (svgWidth === null) svgWidth = numbers[2];
      if (svgHeight === null) svgHeight = numbers[3];
    }
  }
  if (!svgWidth || !svgHeight || svgWidth <= 0 || svgHeight <= 0) {
    throw new Error("parsePrimitiveSvg: <svg> is missing usable width/height attributes");
  }

  const scaleX = targetWidth / svgWidth;
  const scaleY = targetHeight / svgHeight;
  const warnings = [];
  if (Math.abs(scaleX - scaleY) / Math.max(scaleX, scaleY) > 0.001) {
    warnings.push(
      "target aspect ratio differs from the SVG aspect ratio; rotated shapes may be distorted (" +
        targetWidth +
        "x" +
        targetHeight +
        " target vs " +
        svgWidth +
        "x" +
        svgHeight +
        " svg)",
    );
  }

  const state = {
    primitives: [],
    background: null,
    warnings,
    scaleX,
    scaleY,
    viewBoxMinX,
    viewBoxMinY,
    triangleTotal: 0,
    triangleApproximated: 0,
    triangleErrors: [],
    backgroundPrimitive: null,
  };

  const toModel = (localX, localY, matrix) => {
    const point = applyMatrix(matrix, localX + viewBoxMinX, localY + viewBoxMinY);
    return { x: point.x * scaleX, y: point.y * scaleY };
  };

  const parseShape = (name, node, matrix) => {
    const fillInfo = parseColorWithAlpha(node.attrs, warnings);
    if (!fillInfo) {
      warnings.push('shape with fill="none" ignored');
      return;
    }
    const { color, alpha } = fillInfo;

    if (name === "ellipse" || name === "circle") {
      const cx = numberAttr(node.attrs, "cx");
      const cy = numberAttr(node.attrs, "cy");
      let rx;
      let ry;
      if (name === "circle") {
        const radius = numberAttr(node.attrs, "r");
        rx = radius;
        ry = radius;
      } else {
        rx = numberAttr(node.attrs, "rx");
        ry = numberAttr(node.attrs, "ry");
      }
      if (!(rx > 0) || !(ry > 0)) {
        warnings.push("<" + name + "> with non-positive radius ignored");
        return;
      }
      const center = toModel(cx, cy, matrix);
      const edgeX = toModel(cx + rx, cy, matrix);
      const edgeY = toModel(cx, cy + ry, matrix);
      const ux = edgeX.x - center.x;
      const uy = edgeX.y - center.y;
      const vx = edgeY.x - center.x;
      const vy = edgeY.y - center.y;
      const w = 2 * Math.hypot(ux, uy);
      const h = 2 * Math.hypot(vx, vy);
      if (!(w > 1e-6) || !(h > 1e-6)) {
        warnings.push("<" + name + "> with zero size ignored");
        return;
      }
      const cross = ux * vy - uy * vx;
      const angle = cross >= 0 ? Math.atan2(uy, ux) : Math.atan2(vy, vx) - Math.PI / 2;
      state.primitives.push(
        normalizePrimitive({
          type: "ellipse",
          cx: center.x,
          cy: center.y,
          w,
          h,
          angle: (angle * 180) / Math.PI,
          color,
          alpha,
        }),
      );
      return;
    }

    if (name === "rect") {
      const x = numberAttr(node.attrs, "x");
      const y = numberAttr(node.attrs, "y");
      const width = numberAttr(node.attrs, "width");
      const height = numberAttr(node.attrs, "height");
      if (!(width > 0) || !(height > 0)) {
        warnings.push("<rect> with non-positive size ignored");
        return;
      }
      if (node.attrs.rx !== undefined || node.attrs.ry !== undefined) {
        warnings.push("rounded <rect> corners are not representable; treated as a sharp rectangle");
      }
      const center = toModel(x + width / 2, y + height / 2, matrix);
      const edgeX = toModel(x + width, y + height / 2, matrix);
      const edgeY = toModel(x + width / 2, y + height, matrix);
      const ux = edgeX.x - center.x;
      const uy = edgeX.y - center.y;
      const vx = edgeY.x - center.x;
      const vy = edgeY.y - center.y;
      const w = 2 * Math.hypot(ux, uy);
      const h = 2 * Math.hypot(vx, vy);
      if (!(w > 1e-6) || !(h > 1e-6)) {
        warnings.push("<rect> with zero size ignored");
        return;
      }
      const cross = ux * vy - uy * vx;
      const angle = cross >= 0 ? Math.atan2(uy, ux) : Math.atan2(vy, vx) - Math.PI / 2;
      state.primitives.push(
        normalizePrimitive({
          type: "rect",
          cx: center.x,
          cy: center.y,
          w,
          h,
          angle: (angle * 180) / Math.PI,
          color,
          alpha,
        }),
      );
      return;
    }

    if (name === "polygon") {
      const points = parsePoints(node.attrs.points);
      if (points.length !== 3) {
        warnings.push("<polygon> with " + points.length + " points ignored (only triangles are supported)");
        return;
      }
      const modelPoints = points.map((point) => toModel(point.x, point.y, matrix));
      const triangle = triangleFromPoints(modelPoints);
      state.triangleTotal += 1;
      if (!triangle) {
        warnings.push("degenerate <polygon> triangle ignored");
        return;
      }
      state.triangleErrors.push(triangle.error);
      if (triangle.error > 0.75) state.triangleApproximated += 1;
      state.primitives.push(
        normalizePrimitive({
          type: "triangle",
          cx: triangle.cx,
          cy: triangle.cy,
          w: triangle.w,
          h: triangle.h,
          angle: triangle.angle,
          color,
          alpha,
        }),
      );
      return;
    }

    warnings.push("unsupported SVG element <" + name + "> ignored");
  };

  const walk = (node, parentMatrix) => {
    const name = localName(node.name);
    if (name === "defs" || name === "title" || name === "desc" || name === "metadata") return;
    const ownMatrix = node.attrs.transform ? transformMatrix(node.attrs.transform) : IDENTITY;
    const matrix = multiplyMatrix(parentMatrix, ownMatrix);
    if (name === "g" || name === "svg") {
      for (const child of node.children) walk(child, matrix);
      return;
    }
    if (name === "ellipse" || name === "circle" || name === "rect" || name === "polygon") {
      parseShape(name, node, matrix);
      return;
    }
    warnings.push("unsupported SVG element <" + name + "> ignored");
  };

  for (const child of svgRoot.children) {
    const name = localName(child.name);
    if (name === "title" || name === "desc" || name === "defs" || name === "metadata") continue;
    // Full-canvas rect at the root level is the primitive background.
    if (name === "rect" && state.background === null && child.attrs.transform === undefined) {
      const x = parseLength(child.attrs.x ?? "0");
      const y = parseLength(child.attrs.y ?? "0");
      const width = parseLength(child.attrs.width ?? "");
      const height = parseLength(child.attrs.height ?? "");
      const coversCanvas =
        x !== null &&
        y !== null &&
        width !== null &&
        height !== null &&
        Math.abs(x) < 0.5 &&
        Math.abs(y) < 0.5 &&
        width >= svgWidth - 0.5 &&
        height >= svgHeight - 0.5;
      if (coversCanvas) {
        const fillInfo = parseColorWithAlpha(child.attrs, warnings);
        state.background = fillInfo ? fillInfo.color : [0, 0, 0];
        if (!skipBackground) {
          state.backgroundPrimitive = normalizePrimitive({
            type: "rect",
            cx: targetWidth / 2,
            cy: targetHeight / 2,
            w: targetWidth,
            h: targetHeight,
            angle: 0,
            color: state.background,
            alpha: 1,
            isBackground: true,
          });
        }
        continue;
      }
    }
    walk(child, IDENTITY);
  }

  if (state.backgroundPrimitive) state.primitives.unshift(state.backgroundPrimitive);

  if (state.triangleTotal > 0 && state.triangleApproximated === 0) {
    warnings.push(
      "triangle: " +
        state.triangleTotal +
        " primitive(s) mapped to canonical box triangles (static-image 100003 approximation)",
    );
  }
  if (state.triangleTotal > 0 && state.triangleApproximated > 0) {
    const meanError = state.triangleErrors.reduce((sum, value) => sum + value, 0) / state.triangleErrors.length;
    const maxError = Math.max(...state.triangleErrors);
    warnings.push(
      "triangle approximation: " +
        state.triangleApproximated +
        " of " +
        state.triangleTotal +
        " polygon triangle(s) mapped to canonical box triangles (mean vertex error " +
        meanError.toFixed(2) +
        " px, max " +
        maxError.toFixed(2) +
        " px)",
    );
  }

  return {
    primitives: state.primitives,
    background: state.background,
    warnings,
  };
}
