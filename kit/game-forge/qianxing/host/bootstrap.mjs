// qianxing/host/bootstrap.mjs — 外部工程三件套（package.json / tsconfig.json / node_modules 链接）
//
// 背景（2026-12-04 实证）：gsts 编译外部工程时，
//   - 缺 package.json {"type":"module"} → tsx 按 CJS 加载，g.server 注册为 0，IR 为 []；
//   - 缺 tsconfig extends genshin-ts/tsconfig/base.json → 缺 ts-plugin/types，.gs.ts 语义不对；
//   - 缺 node_modules/genshin-ts → 解析不到 genshin-ts/runtime/core。
// 分工：生成期只写可提交的 package.json/tsconfig；node_modules 链接是**运行期**产物（apply 时建），不写进仓库。
import { lstatSync, mkdirSync, readFileSync, readlinkSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

const TSCONFIG = {
  extends: "genshin-ts/tsconfig/base.json",
  compilerOptions: { rootDir: ".", outDir: "dist" },
  include: ["src", "gsts.config.ts"],
};

function sameJson(file, value) {
  try {
    return JSON.stringify(JSON.parse(readFileSync(file, "utf8"))) === JSON.stringify(value);
  } catch {
    return false;
  }
}

function statOrNull(file) {
  try {
    return lstatSync(file);
  } catch (error) {
    return null;
  }
}

function isDirectory(dir) {
  try {
    return statSync(dir).isDirectory();
  } catch (error) {
    return false;
  }
}

function samePath(left, right) {
  const a = path.resolve(left).replace(/[\\/]+$/, "");
  const b = path.resolve(right).replace(/[\\/]+$/, "");
  return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/** 生成期：写 package.json + tsconfig.json（确定性、可提交）。 */
export function ensureProjectBootstrap(options = {}) {
  const written = [];
  const warnings = [];
  const outDir = options.outDir ? path.resolve(options.outDir) : null;
  if (!outDir) return { written, warnings: ["ensureProjectBootstrap 缺少 outDir"] };
  mkdirSync(outDir, { recursive: true });

  const pkg = { name: sanitize(options.gameId || "qianxing-project"), private: true, type: "module" };
  const pkgPath = path.join(outDir, "package.json");
  if (!sameJson(pkgPath, pkg)) {
    writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
    written.push("package.json");
  }

  const tsPath = path.join(outDir, "tsconfig.json");
  if (!sameJson(tsPath, TSCONFIG)) {
    writeFileSync(tsPath, JSON.stringify(TSCONFIG, null, 2) + "\n");
    written.push("tsconfig.json");
  }
  return { written, warnings };
}

/** 运行期：在产物根目录建 node_modules/genshin-ts 链接（apply 编译前调用，不进仓库）。 */
export function ensureHostLink(options = {}) {
  const warnings = [];
  const outDir = options.outDir ? path.resolve(options.outDir) : null;
  const hostRoot = options.hostRoot ? path.resolve(options.hostRoot) : null;
  if (!outDir) return { linked: false, warnings: ["ensureHostLink 缺少 outDir"] };
  if (!hostRoot) return { linked: false, warnings: ["缺少宿主根目录：跳过 node_modules/genshin-ts 链接"] };
  if (!isDirectory(hostRoot)) {
    return {
      linked: false,
      warnings: ["宿主根目录不存在或不是目录：" + hostRoot + "（跳过 node_modules/genshin-ts 链接；先安装/构建 xgenshin-ts 或用 --host 指定）"],
    };
  }
  const linkPath = path.join(outDir, "node_modules", "genshin-ts");
  const existing = statOrNull(linkPath);
  if (existing) {
    if (!existing.isSymbolicLink()) {
      return { linked: true, warnings: ["node_modules/genshin-ts 已存在且不是链接（保留现状）：" + linkPath] };
    }
    let current = null;
    try {
      current = readlinkSync(linkPath);
    } catch (error) {
      current = null;
    }
    const target = current ? path.resolve(path.dirname(linkPath), current) : null;
    if (target && samePath(target, hostRoot)) return { linked: true, warnings };
    try {
      unlinkSync(linkPath);
    } catch (error) {
      return {
        linked: false,
        warnings: ["清理旧 node_modules/genshin-ts 链接失败：" + (error && error.message ? error.message : String(error))],
      };
    }
  }
  try {
    mkdirSync(path.join(outDir, "node_modules"), { recursive: true });
    symlinkSync(hostRoot, linkPath, process.platform === "win32" ? "junction" : "dir");
    return { linked: true, warnings };
  } catch (error) {
    return { linked: false, warnings: ["建立 node_modules/genshin-ts 链接失败：" + (error && error.message ? error.message : String(error))] };
  }
}

function sanitize(value) {
  return String(value || "qianxing-project")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64) || "qianxing-project";
}
