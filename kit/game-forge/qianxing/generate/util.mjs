// qianxing/generate/util.mjs — 产物生成器公共工具（零依赖、确定性输出）
// 所有生成器只通过本文件的 writer 落盘，文件名/内容保持跨运行稳定。
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const GENERATOR_VERSION = "0.1.0";
export const FENCE = String.fromCharCode(96).repeat(3);

export function ensureArray(value) {
  return Array.isArray(value) ? value : [];
}

export function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

export function asString(value, fallback = "") {
  return typeof value === "string" ? value : value === undefined || value === null ? fallback : String(value);
}

export function sanitizeId(value, fallback = "item") {
  const text = String(value === undefined || value === null ? "" : value)
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^-+/, "")
    .replace(/-+$/, "");
  return text || fallback;
}

export function luaIdent(value, fallback = "v") {
  const text = String(value === undefined || value === null ? "" : value)
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+/, "")
    .replace(/_+$/, "");
  const out = text || fallback;
  return /^[0-9]/.test(out) ? "_" + out : out;
}

export function toSnake(value) {
  return String(value === undefined || value === null ? "" : value)
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+/, "")
    .replace(/_+$/, "")
    .toLowerCase();
}

export function csvCell(value) {
  const raw = value === undefined || value === null
    ? ""
    : typeof value === "object"
      ? JSON.stringify(value)
      : String(value);
  if (/[",\n\r]/.test(raw)) return String.fromCharCode(34) + raw.replace(/"/g, '""') + '"';
  return raw;
}

export function csvTable(header, rows) {
  const lines = [ensureArray(header).map(csvCell).join(",")];
  for (const row of ensureArray(rows)) lines.push(ensureArray(row).map(csvCell).join(","));
  return lines.join("\n") + "\n";
}

export function mdCell(value) {
  const raw = value === undefined || value === null ? "" : String(value);
  return raw.replace(/\|/g, "\\|").replace(/\r?\n/g, " / ");
}

export function mdTable(header, rows) {
  const lines = [];
  lines.push("| " + ensureArray(header).map(mdCell).join(" | ") + " |");
  lines.push("| " + ensureArray(header).map(() => "---").join(" | ") + " |");
  for (const row of ensureArray(rows)) lines.push("| " + ensureArray(row).map(mdCell).join(" | ") + " |");
  return lines.join("\n");
}

export function serializeJson(value, space = 2) {
  return JSON.stringify(value, null, space) + "\n";
}

export function countBy(list, keyFn) {
  const out = {};
  for (const item of ensureArray(list)) {
    const key = String(keyFn(item));
    out[key] = (out[key] || 0) + 1;
  }
  const sorted = {};
  for (const key of Object.keys(out).sort()) sorted[key] = out[key];
  return sorted;
}

export function groupBy(list, keyFn) {
  const out = new Map();
  for (const item of ensureArray(list)) {
    const key = String(keyFn(item));
    if (!out.has(key)) out.set(key, []);
    out.get(key).push(item);
  }
  return out;
}

export function uniqueSorted(list) {
  return Array.from(new Set(ensureArray(list).map(String))).sort();
}

export function sortedObject(value) {
  if (Array.isArray(value)) return value.map(sortedObject);
  if (!value || typeof value !== "object") return value;
  const out = {};
  for (const key of Object.keys(value).sort()) out[key] = sortedObject(value[key]);
  return out;
}

export function clampNumber(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  if (num < min) return min;
  if (num > max) return max;
  return num;
}

export function joinNonEmpty(parts, sep = "-") {
  return ensureArray(parts).map((p) => String(p)).filter(Boolean).join(sep);
}

export function normalizeRelPath(relPath) {
  const raw = String(relPath === undefined || relPath === null ? "" : relPath).replace(/\\/g, "/");
  const parts = raw.split("/").filter((part) => part !== "" && part !== ".");
  const out = [];
  for (const part of parts) {
    if (part === "..") {
      if (out.length === 0) throw new Error("相对路径越界：" + raw);
      out.pop();
    } else out.push(part);
  }
  return out.join("/");
}

export function createWriter(outDir) {
  const files = [];
  function write(relPath, content) {
    const rel = normalizeRelPath(relPath);
    const abs = join(outDir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, String(content));
    files.push(rel);
    return rel;
  }
  function writeJson(relPath, value) {
    return write(relPath, serializeJson(value));
  }
  return { outDir, files, write, writeJson };
}

export function createContext(blueprint, outDir, options, knowledge, warnings) {
  const writer = createWriter(outDir);
  const ctx = {
    blueprint,
    outDir,
    options,
    knowledge,
    writer,
    warnings,
    models: {},
    warn(message) {
      const text = String(message);
      if (!warnings.includes(text)) warnings.push(text);
    },
    write(relPath, content) {
      return writer.write(relPath, content);
    },
    writeJson(relPath, value) {
      return writer.writeJson(relPath, value);
    },
  };
  return ctx;
}

export function jsonPreview(value, maxLength = 200) {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  if (text === undefined) return "";
  return text.length > maxLength ? text.slice(0, maxLength - 1) + "…" : text;
}
