// qianxing/shapefit/cli.mjs — shapefit CLI：doctor / fit / gia / lua / validate
//
// 零依赖（只用 node: 内置）。模块按需动态 import：core（png/image/model/backend/raster/metrics/fit）
// 与 export（gia/lua/scene）由并行队友落地，未就绪时给出「模块未就绪」的明确报错（退出码 3），
// 不会抛出难懂的 ERR_MODULE_NOT_FOUND。
//
// 测试注入：main(argv, io) 的 io.deps 是「相对本目录的模块文件名 -> 模块命名空间」映射，
// 例如 { "fit.mjs": { fitImage }, "backend.mjs": { findPrimitiveBinary } }；
// 命中时跳过动态 import。仅供测试用假后端绕过真实二进制，生产路径不传 deps。
//
// 退出码（CONTRACT.md §5）：0 成功 · 1 拟合/校验失败 · 2 用法错误 · 3 依赖未就绪（后端缺失/模块未落地）。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const SHAPEFIT_VERSION = "0.1.0";

export const SHAPEFIT_USAGE = [
  "shapefit — 图元拟合 -> 千星客户端图片控件模板（容器节点 + 图片子控件）",
  "",
  "用法：node qianxing/shapefit/cli.mjs <子命令> [选项]",
  "（已接入 forge：forge qianxing shapefit <子命令> [选项]）",
  "",
  "子命令：",
  "  doctor [--json]",
  "      探测环境：Node、模块就绪度、primitive 后端定位（GAMEFORGE_PRIMITIVE -> PATH ->",
  "      %USERPROFILE%\\go\\bin -> E:\\tools\\go\\bin），缺失时打印安装指引。退出码 0/3。",
  "  fit --input <png> [--out <dir>] [--count 200] [--modes 3,5] [--alpha 160]",
  "      [--work-size 256] [--size 1024] [--background white|#rrggbb|transparent]",
  "      [--name <slug>] [--primitive <path>] [--no-refine]",
  "      拟合一张 PNG，产物目录默认 <cwd>/out/shapefit/<name>/：",
  "      <name>.primitives.json · <name>.container-node.gia · <name>.lua ·",
  "      <name>.preview.png · <name>.compare.png · report.json。退出码 0/1/2/3。",
  "  gia --primitives <json> --out <dir> [--name <slug>] [--width <px> --height <px>]",
  "      从已有 primitives JSON 重新导出容器节点 GIA（不重跑拟合，确定性），并做结构校验。",
  "  lua --primitives <json> --out <dir> [--name <slug>] [--prefab-id 0] [--json]",
  "      从已有 primitives JSON 导出客户端 Lua 绘制脚本（IMAGE_PREFAB_ID 需在编辑器里改）。",
  "  validate --gia <file> [--json]",
  "      结构级校验容器节点 GIA（不依赖编辑器/游戏）。",
  "",
  "",
  "容器节点 GIA 可选：--file-path <path> 指定 Root.filePath；--no-file-path 不写",
  "  （默认 114514-<unix秒>-1073741829-\\<name>.gia；含时间戳 => 两次导出字节不同）",
  "",
  "通用：-h/--help 帮助 · --json 机器可读输出",
  "退出码：0 成功 · 1 拟合/校验失败 · 2 用法错误 · 3 后端缺失或模块未就绪",
].join("\n");

const EXIT = Object.freeze({ OK: 0, FAIL: 1, USAGE: 2, DEPENDENCY: 3 });

// 相对本文件目录的模块文件名（测试注入时也用这些键）
const MODULE_FILES = Object.freeze({
  png: "png.mjs",
  image: "image.mjs",
  model: "model.mjs",
  backend: "backend.mjs",
  raster: "raster.mjs",
  metrics: "metrics.mjs",
  fit: "fit.mjs",
  gia: "export/gia.mjs",
  giaRead: "export/gia-read.mjs",
  lua: "export/lua.mjs",
  scene: "export/scene.mjs",
  svg: "export/svg.mjs",
});

// 全部合法选项（防拼写错误被静默忽略；子命令各自只消费其中一部分）
const KNOWN_OPTIONS = new Set([
  "input",
  "out",
  "count",
  "modes",
  "alpha",
  "work-size",
  "size",
  "background",
  "name",
  "primitive",
  "file-path",
  "primitives",
  "width",
  "height",
  "prefab-id",
  "gia",
]);

// fit 需要的最小模块集（导出/预览/后处理）
const FIT_MODULES = ["png", "image", "raster", "backend", "fit", "gia", "lua", "scene"];
// 允许的拟合模式（其余模式产出 bezier/polygon，不在本模块模型内）
const ALLOWED_MODES = new Map([
  [1, "triangle"],
  [2, "rect"],
  [3, "ellipse"],
  [4, "ellipse(circle)"],
  [5, "rect(rotated)"],
  [7, "ellipse(rotated)"],
]);

const INSTALL_HINT = [
  "安装拟合后端（fogleman/primitive，MIT）：",
  "  1) 确认 Go：\"E:\\tools\\go\\bin\\go.exe\" version    # 期望 go1.27.4 windows/amd64",
  "  2) go install github.com/fogleman/primitive@latest  # 产出 %USERPROFILE%\\go\\bin\\primitive.exe",
  "     （若 PATH 里没有 go，用全路径：\"E:\\tools\\go\\bin\\go.exe\" install github.com/fogleman/primitive@latest）",
  "  3) 验证：\"%USERPROFILE%\\go\\bin\\primitive.exe\" -h  # 应打印 Usage；该工具没有 -version 旗标",
  "  4) 若二进制在非标准位置：set GAMEFORGE_PRIMITIVE=<绝对路径>（或 setx 持久化）",
  "  5) 再次运行：node qianxing/shapefit/cli.mjs doctor --json",
].join("\n");

function moduleNotReady(name, file) {
  const error = new Error(
    "shapefit 模块未就绪：qianxing/shapefit/" +
      file +
      " 不存在（" +
      name +
      "）。core/export 正在并行落地时请等待后重试；也可用 doctor 查看模块就绪度。",
  );
  error.code = "SHAPEFIT_MODULE_NOT_READY";
  error.exitCode = EXIT.DEPENDENCY;
  error.module = file;
  return error;
}

function usageError(message) {
  const error = new Error(message);
  error.exitCode = EXIT.USAGE;
  return error;
}

function fail(message, exitCode = EXIT.FAIL) {
  const error = new Error(message);
  error.exitCode = exitCode;
  return error;
}

function here(file) {
  return fileURLToPath(new URL(file, import.meta.url));
}

async function loadModule(name, io) {
  const file = MODULE_FILES[name];
  if (!file) throw new Error("未知模块：" + name);
  const injected = io?.deps?.[file];
  if (injected) return injected;
  if (!existsSync(here(file))) throw moduleNotReady(name, file);
  return import(new URL(file, import.meta.url).href);
}

function withNewline(write) {
  return (text) => write(String(text).endsWith("\n") ? String(text) : String(text) + "\n");
}

function makeIo(io = {}) {
  return {
    cwd: io.cwd ?? process.cwd(),
    env: io.env ?? process.env,
    deps: io.deps ?? null,
    json: Boolean(io.json),
    out: io.out ? withNewline(io.out) : (text) => process.stdout.write(withNewline((t) => t)(text) + ""),
    jsonOut: io.jsonOut ?? ((value) => process.stdout.write(JSON.stringify(value) + "\n")),
    writeErr: io.writeErr ? withNewline(io.writeErr) : (text) => process.stderr.write(withNewline((t) => t)(text) + ""),
  };
}

function parseArgs(argv) {
  const parsed = { _: [], json: false, help: false, refine: true };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "-h" || token === "--help") parsed.help = true;
    else if (token === "--json") parsed.json = true;
    else if (token === "--no-refine") parsed.refine = false;
    else if (token === "--no-file-path") parsed.filePathOmit = true;
    else if (token.startsWith("--")) {
      const eq = token.indexOf("=");
      const key = eq >= 0 ? token.slice(2, eq) : token.slice(2);
      if (key.length === 0) throw usageError("非法选项：" + token);
      let value;
      if (eq >= 0) value = token.slice(eq + 1);
      else {
        const next = argv[i + 1];
        if (next === undefined) throw usageError("--" + key + " 需要一个参数值");
        value = next;
        i += 1;
      }
      if (value.startsWith("--")) throw usageError("--" + key + " 需要一个参数值（当前：" + value + "）");
      parsed[key] = value;
    } else parsed._.push(token);
  }
  return parsed;
}

function intOption(value, fallback, label, min, max) {
  if (value === undefined) return fallback;
  const number = Number(value);
  if (!Number.isInteger(number)) throw usageError("--" + label + " 需要整数（当前：" + value + "）");
  if (number < min || number > max) throw usageError("--" + label + " 超出范围 " + min + ".." + max + "（当前：" + value + "）");
  return number;
}

function parseModes(value) {
  const raw = String(value ?? "3,5")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (raw.length === 0) throw usageError("--modes 不能为空（例：3,5）");
  const modes = raw.map((part) => {
    const mode = Number(part);
    if (!Number.isInteger(mode)) throw usageError("--modes 只接受整数列表（当前：" + value + "）");
    if (!ALLOWED_MODES.has(mode)) {
      throw usageError(
        "--modes 不支持模式 " +
          mode +
          "；可用：" +
          [...ALLOWED_MODES.entries()].map(([id, label]) => id + "=" + label).join(" / ") +
          "（6=bezier、8=polygon 不在本模块图元模型内）",
      );
    }
    return mode;
  });
  return [...new Set(modes)];
}

function parseBackground(value) {
  const raw = String(value ?? "white").trim().toLowerCase();
  if (raw === "white") return { background: [255, 255, 255], transparent: false, label: "white" };
  if (raw === "black") return { background: [0, 0, 0], transparent: false, label: "black" };
  if (raw === "transparent") return { background: [255, 255, 255], transparent: true, label: "transparent" };
  const hex = raw.startsWith("#") ? raw.slice(1) : raw.startsWith("0x") ? raw.slice(2) : raw;
  if (/^[0-9a-f]{6}$/.test(hex)) {
    const background = [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
    return { background, transparent: false, label: "#" + hex };
  }
  throw usageError("--background 只接受 white | black | transparent | #rrggbb（当前：" + value + "）");
}

/** 容器节点 GIA 的 containerOptions（显式 --file-path / --no-file-path）。 */
function assertGiaFilePath(value) {
  const text = String(value);
  const match = /^(\d+)-(\d+)-(\d+)-(.+)$/.exec(text);
  const fileName = match ? match[4] : "";
  // 官方格式：UID-TIME-ID-\\文件名.gia（文件名紧跟在第 4 段的字面反斜杠后，不得再含路径分隔符）
  if (!match || !fileName.startsWith("\\") || fileName.length <= 1 || /[\\/]/.test(fileName.slice(1))) {
    throw usageError(
      "--file-path 需为 GIA 官方格式 UID-TIME-ID-\\<文件名>.gia（例：114514-1796385310-1073741829-\\custom.gia）；" +
        "该字段是官方模板列表字段，格式非法会把模板打成不可加载。当前值：" + text,
    );
  }
  return text;
}

function containerOptionsOf(parsed) {
  const options = {};
  if (parsed.filePathOmit) options.filePathOmit = true;
  else if (parsed["file-path"]) options.filePath = assertGiaFilePath(parsed["file-path"]);
  return Object.keys(options).length > 0 ? options : undefined;
}

function slugify(value) {
  const text = String(value ?? "")
    .trim()
    .normalize("NFKC")
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");
  return text.length > 0 ? text : "shapefit";
}

/** doctor 用：列出后端的全部候选路径与是否存在（不 spawn）。 */
function describeCandidates(env) {
  const windows = process.platform === "win32";
  const exe = windows ? "primitive.exe" : "primitive";
  const candidates = [];
  if (env?.GAMEFORGE_PRIMITIVE) {
    candidates.push({ source: "env", path: env.GAMEFORGE_PRIMITIVE, exists: existsSync(env.GAMEFORGE_PRIMITIVE) });
  }
  const pathDirs = String(env?.PATH ?? "")
    .split(windows ? ";" : ":")
    .map((part) => part.trim())
    .filter(Boolean);
  for (const dir of pathDirs.slice(0, 24)) {
    const candidate = join(dir, exe);
    candidates.push({ source: "path", path: candidate, exists: existsSync(candidate) });
  }
  const home = env?.USERPROFILE ?? env?.HOME;
  if (home) {
    const candidate = join(home, "go", "bin", exe);
    candidates.push({ source: "userprofile", path: candidate, exists: existsSync(candidate) });
  }
  const goBin = windows ? "E:\\tools\\go\\bin\\" + exe : "/usr/local/go/bin/" + exe;
  candidates.push({ source: "go-bin", path: goBin, exists: existsSync(goBin) });
  return candidates;
}

function moduleReadiness() {
  return Object.entries(MODULE_FILES).map(([name, file]) => ({ name, file, ready: existsSync(here(file)) }));
}

function writeBinary(path, bytes) {
  writeFileSync(path, bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
}

function writeJson(path, value) {
  writeFileSync(path, JSON.stringify(value, null, 2) + "\n");
}

/** 原图 | 拟合 | 差异 三联（PNG），任一步失败返回 null 并由调用方降级为告警。 */
function buildCompareImage({ original, preview, width, height, image }) {
  const displayOriginal = image.compositeOnBackground(original, [255, 255, 255]);
  const previewScaled =
    preview.width === width && preview.height === height ? preview : image.resizeImage(preview, width, height);
  const displayPreview = image.compositeOnBackground(previewScaled, [255, 255, 255]);
  const diff = image.diffImage(displayOriginal, displayPreview);
  const gap = 4;
  const totalWidth = width * 3 + gap * 2;
  const data = new Uint8ClampedArray(totalWidth * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < totalWidth; x += 1) {
      const offset = (y * totalWidth + x) * 4;
      const inGap = (x >= width && x < width + gap) || (x >= width * 2 + gap && x < width * 2 + gap * 2);
      if (inGap) {
        data[offset] = 20;
        data[offset + 1] = 20;
        data[offset + 2] = 20;
        data[offset + 3] = 255;
        continue;
      }
      const panel = x < width ? 0 : x < width * 2 + gap ? 1 : 2;
      const px = panel === 0 ? x : panel === 1 ? x - width - gap : x - width * 2 - gap * 2;
      const source = panel === 0 ? displayOriginal : panel === 1 ? displayPreview : diff;
      const sourceOffset = (y * source.width + px) * 4;
      data[offset] = source.data[sourceOffset];
      data[offset + 1] = source.data[sourceOffset + 1];
      data[offset + 2] = source.data[sourceOffset + 2];
      data[offset + 3] = source.data[sourceOffset + 3];
    }
  }
  return { width: totalWidth, height, data };
}

/** 读取 primitives JSON：兼容 buildPrimitivesJson 文档与裸 Primitive[]。 */
function loadPrimitivesDocument(path) {
  let raw;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw usageError("无法读取 primitives JSON：" + path + "（" + error.message + "）");
  }
  const document = Array.isArray(raw) ? { primitives: raw } : raw;
  const primitives = document?.primitives ?? document?.shapes;
  if (!Array.isArray(primitives) || primitives.length === 0) {
    throw usageError("primitives JSON 缺少非空 primitives 数组：" + path);
  }
  const image = document?.image ?? {};
  return {
    document,
    primitives,
    width: document?.width ?? image.width ?? document?.canvas?.width ?? null,
    height: document?.height ?? image.height ?? document?.canvas?.height ?? null,
    name: slugify(document?.name ?? image.name ?? basename(path, extname(path))),
    origin: document?.origin ?? null,
  };
}

function originFor(width, height, origin) {
  if (origin && Number.isFinite(origin.x) && Number.isFinite(origin.y)) return origin;
  return { x: width / 2, y: height / 2 };
}

function writeDoctorReport(io, report, exitCode) {
  if (io.json) io.jsonOut(report);
  else {
    const lines = ["shapefit doctor · v" + SHAPEFIT_VERSION];
    lines.push("  Node：" + report.node + "（" + report.platform + "/" + report.arch + "）");
    lines.push("  模块：" + report.modules.filter((m) => m.ready).length + "/" + report.modules.length + " 就绪");
    for (const module of report.modules.filter((m) => !m.ready)) lines.push("    x " + module.file);
    if (report.backend?.ok) {
      lines.push("  后端：" + report.backend.path + "（source=" + report.backend.source + "）");
      if (report.backend.versionLine) lines.push("         " + report.backend.versionLine);
    } else {
      lines.push("  后端：未就绪" + (report.reason ? "（" + report.reason + "）" : ""));
    }
    const found = report.candidates.filter((c) => c.exists);
    if (found.length > 0) lines.push("  已存在的候选：" + found.map((c) => c.path).join("、"));
    lines.push("  GAMEFORGE_PRIMITIVE：" + (report.env.GAMEFORGE_PRIMITIVE ?? "（未设置）"));
    if (exitCode !== EXIT.OK) lines.push("", INSTALL_HINT);
    io.out(lines.join("\n"));
  }
  return exitCode;
}

async function commandDoctor(parsed, io) {
  const report = {
    tool: "qianxing-shapefit",
    version: SHAPEFIT_VERSION,
    ok: false,
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    env: {
      GAMEFORGE_PRIMITIVE: io.env.GAMEFORGE_PRIMITIVE ?? null,
      USERPROFILE: io.env.USERPROFILE ?? io.env.HOME ?? null,
    },
    modules: moduleReadiness(),
    candidates: describeCandidates(io.env),
    backend: null,
    reason: null,
    installHint: INSTALL_HINT,
    checkedAt: new Date().toISOString(),
  };
  try {
    const backend = await loadModule("backend", io);
    const found = backend.findPrimitiveBinary({ env: io.env });
    if (found?.path) {
      const probe = backend.probePrimitive(found.path);
      report.backend = {
        path: found.path,
        source: found.source ?? "unknown",
        ok: Boolean(probe?.ok),
        versionLine: probe?.versionLine ?? null,
      };
      if (!report.backend.ok) report.reason = "后端存在但探测失败（-h 非零退出）";
    } else {
      report.reason = "未找到 primitive 可执行文件";
    }
  } catch (error) {
    if (error?.code === "SHAPEFIT_MODULE_NOT_READY") report.reason = error.message;
    else throw error;
  }
  report.modulesReady = report.modules.every((m) => m.ready);
  report.ok = Boolean(report.backend?.ok) && report.modulesReady;
  const exitCode = report.ok ? EXIT.OK : EXIT.DEPENDENCY;
  return writeDoctorReport(io, report, exitCode);
}

function printFitResult(io, report) {
  if (io.json) {
    io.jsonOut(report);
    return;
  }
  const metrics = report.metrics ?? {};
  const lines = ["形状拟合完成：" + report.outputDir];
  lines.push("  图元：" + report.parse.primitives + " 个（容器 1 + 图片 " + report.parse.primitives + "）");
  if (metrics.psnr !== undefined) {
    lines.push(
      "  指标：PSNR " +
        (Number.isFinite(metrics.psnr) ? metrics.psnr.toFixed(2) + " dB" : "inf") +
        " · RMSE " +
        (Number.isFinite(metrics.rmse) ? metrics.rmse.toFixed(2) : "-") +
        " · 覆盖 " +
        (Number.isFinite(metrics.coverage) ? (metrics.coverage * 100).toFixed(1) + "%" : "-"),
    );
  }
  if (report.backend?.path) lines.push("  后端：" + report.backend.path + "（" + (report.backend.elapsedMs ?? "-") + " ms）");
  lines.push("  产物：");
  for (const file of report.files) lines.push("   - " + file.path);
  for (const warning of report.warnings) lines.push("   ! " + warning);
  io.out(lines.join("\n"));
}

async function commandFit(parsed, io) {
  const inputArg = parsed.input;
  if (!inputArg) throw usageError("fit 需要 --input <png>");
  const input = resolve(io.cwd, inputArg);
  if (!existsSync(input)) throw usageError("输入图片不存在：" + input);
  if (extname(input).toLowerCase() !== ".png") throw usageError("fit 只支持 PNG 输入（拿到的是 " + extname(input) + "）");
  const name = slugify(parsed.name ?? basename(input, extname(input)));
  const outDir = resolve(io.cwd, parsed.out ?? join("out", "shapefit", name));
  const count = intOption(parsed.count, 200, "count", 1, 100000);
  const modes = parseModes(parsed.modes);
  const alpha = intOption(parsed.alpha, 160, "alpha", 0, 255);
  const workSize = intOption(parsed["work-size"], 256, "work-size", 16, 8192);
  const outputSize = intOption(parsed.size, null, "size", 16, 16384);
  const { background, transparent } = parseBackground(parsed.background);
  const primitivePath = parsed.primitive ? resolve(io.cwd, parsed.primitive) : null;
  if (primitivePath && !existsSync(primitivePath)) throw usageError("--primitive 指向的文件不存在：" + primitivePath);
  const refine = parsed.refine !== false;

  const modules = {};
  for (const moduleName of FIT_MODULES) modules[moduleName] = await loadModule(moduleName, io);

  if (!primitivePath) {
    const found = modules.backend.findPrimitiveBinary({ env: io.env });
    if (!found?.path) {
      io.writeErr("未找到 primitive 后端。\n" + INSTALL_HINT);
      return EXIT.DEPENDENCY;
    }
  }

  const startedAt = Date.now();
  let result;
  try {
    result = await modules.fit.fitImage({
      input,
      count,
      modes,
      alpha,
      workSize,
      outputSize,
      background,
      transparent,
      primitivePath,
      refine,
      preview: true,
    });
  } catch (error) {
    throw fail("拟合失败：" + (error?.message ?? error));
  }
  const durationMs = Date.now() - startedAt;
  if (!result || !Array.isArray(result.primitives) || result.primitives.length === 0) {
    throw fail("拟合失败：后端未返回任何图元（检查输入图是否有效）");
  }
  const decodedInput = modules.png.decodePng(readFileSync(input));
  const width = result.width ?? decodedInput.width;
  const height = result.height ?? decodedInput.height;
  const primitives = result.primitives;

  mkdirSync(outDir, { recursive: true });
  const warnings = [...(result.warnings ?? [])];
  if (primitives.length > 256) {
    warnings.push("图元数 " + primitives.length + " > 256：生产环境客户端控件数量上限未验证，请先在小图元数下验证模板导入。");
  }
  const files = [];
  const pushFile = (file, bytes) => {
    files.push({ name: basename(file), path: file, bytes });
  };

  // 1) primitives JSON（一次拟合的完整结果，确定性导出的输入）
  const primitivesPath = join(outDir, name + ".primitives.json");
  let primitivesDocument;
  try {
    primitivesDocument = modules.scene.buildPrimitivesJson({ ...result, width, height, input, name });
  } catch (error) {
    throw fail("primitives JSON 生成失败：" + (error?.message ?? error));
  }
  writeJson(primitivesPath, primitivesDocument);
  pushFile(primitivesPath, readFileSync(primitivesPath).length);

  // 2) 容器节点 GIA
  const giaPath = join(outDir, name + ".container-node.gia");
  let giaBytes;
  try {
    giaBytes = modules.gia.buildContainerNodeGia({
      name,
      width,
      height,
      primitives,
      origin: originFor(width, height, result.origin),
      containerOptions: containerOptionsOf(parsed),
    });
  } catch (error) {
    throw fail("容器节点 GIA 生成失败：" + (error?.message ?? error));
  }
  writeBinary(giaPath, giaBytes);
  pushFile(giaPath, giaBytes.length);
  const validation = modules.gia.validateContainerNodeGia(giaBytes);

  // 3) 客户端 Lua 脚本
  const luaPath = join(outDir, name + ".lua");
  const luaScript = modules.lua.buildLuaScript({ name, width, height, primitives, imagePrefabId: 0 });
  writeFileSync(luaPath, luaScript.endsWith("\n") ? luaScript : luaScript + "\n");
  pushFile(luaPath, readFileSync(luaPath).length);

  // 4) preview.png（后端未给预览时用光栅化兜底）
  const previewPath = join(outDir, name + ".preview.png");
  let preview = result.preview ?? null;
  if (!preview) {
    warnings.push("后端未返回 preview，已用 raster 重新光栅化作为预览。");
    try {
      const rasterized = modules.raster.rasterizePrimitives(primitives, {
        width,
        height,
        background: transparent ? null : background,
      });
      preview = { width, height, data: rasterized.data };
    } catch (error) {
      warnings.push("预览光栅化失败：" + (error?.message ?? error));
    }
  } else {
    preview = { width: preview.width ?? width, height: preview.height ?? height, data: preview.data };
  }
  if (preview) {
    writeBinary(previewPath, modules.png.encodePng({ width: preview.width, height: preview.height, data: preview.data }));
    pushFile(previewPath, readFileSync(previewPath).length);
  }

  // 5) compare.png（原图 | 拟合 | 差异 三联；失败只告警，不阻断）
  const comparePath = join(outDir, name + ".compare.png");
  try {
    const original = modules.image.loadPngFile(input);
    const compare = buildCompareImage({ original, preview, width, height, image: modules.image });
    if (compare) {
      writeBinary(comparePath, modules.png.encodePng(compare));
      pushFile(comparePath, readFileSync(comparePath).length);
    }
  } catch (error) {
    warnings.push("compare.png 生成失败：" + (error?.message ?? error));
  }

  const reportPath = join(outDir, "report.json");
  files.push({ name: "report.json", path: reportPath });
  const report = {
    tool: "qianxing-shapefit",
    version: SHAPEFIT_VERSION,
    ok: Boolean(validation?.ok),
    name,
    input,
    outputDir: outDir,
    width,
    height,
    parse: { primitives: primitives.length },
    backend: result.backend ?? null,
    metrics: result.metrics ?? null,
    options: { count, modes, alpha, workSize, outputSize, background, transparent, refine },
    validation,
    warnings,
    files,
    durationMs,
    generatedAt: new Date().toISOString(),
  };
  if (!validation?.ok) {
    warnings.push("导出的 GIA 未通过结构校验：" + (validation?.errors ?? []).join("; "));
    report.ok = false;
  }
  writeJson(reportPath, report);

  printFitResult(io, report);
  return report.ok ? EXIT.OK : EXIT.FAIL;
}

async function commandGia(parsed, io) {
  const primitivesPath = parsed.primitives;
  if (!primitivesPath) throw usageError("gia 需要 --primitives <json>");
  const document = loadPrimitivesDocument(resolve(io.cwd, primitivesPath));
  const width = intOption(parsed.width, document.width, "width", 1, 16384);
  const height = intOption(parsed.height, document.height, "height", 1, 16384);
  if (document.width === null && parsed.width === undefined) throw usageError("primitives JSON 缺少 width，请用 --width <px> 指定");
  if (document.height === null && parsed.height === undefined) throw usageError("primitives JSON 缺少 height，请用 --height <px> 指定");
  const name = slugify(parsed.name ?? document.name);
  const outDir = resolve(io.cwd, parsed.out ?? join("out", "shapefit", name));
  const gia = await loadModule("gia", io);
  let bytes;
  try {
    bytes = gia.buildContainerNodeGia({
      name,
      width,
      height,
      primitives: document.primitives,
      origin: originFor(width, height, document.origin),
      containerOptions: containerOptionsOf(parsed),
    });
  } catch (error) {
    throw fail("容器节点 GIA 生成失败：" + (error?.message ?? error));
  }
  mkdirSync(outDir, { recursive: true });
  const giaPath = join(outDir, name + ".container-node.gia");
  writeBinary(giaPath, bytes);
  const validation = gia.validateContainerNodeGia(bytes);
  const summary = {
    tool: "qianxing-shapefit",
    ok: Boolean(validation?.ok),
    name,
    width,
    height,
    primitives: document.primitives.length,
    files: [{ name: basename(giaPath), path: giaPath, bytes: bytes.length }],
    validation,
  };
  if (io.json) io.jsonOut(summary);
  else {
    io.out(
      "容器节点 GIA 已导出：" + giaPath + "\n" +
        "  尺寸：" + width + "×" + height + " · 图元：" + document.primitives.length + "\n" +
        "  校验：" + (validation?.ok ? "通过" : "失败：" + (validation?.errors ?? []).join("; ")),
    );
  }
  return validation?.ok ? EXIT.OK : EXIT.FAIL;
}

async function commandLua(parsed, io) {
  const primitivesPath = parsed.primitives;
  if (!primitivesPath) throw usageError("lua 需要 --primitives <json>");
  const document = loadPrimitivesDocument(resolve(io.cwd, primitivesPath));
  const width = intOption(parsed.width, document.width, "width", 1, 16384);
  const height = intOption(parsed.height, document.height, "height", 1, 16384);
  if (document.width === null && parsed.width === undefined) throw usageError("primitives JSON 缺少 width，请用 --width <px> 指定");
  if (document.height === null && parsed.height === undefined) throw usageError("primitives JSON 缺少 height，请用 --height <px> 指定");
  const imagePrefabId = intOption(parsed["prefab-id"], 0, "prefab-id", 0, Number.MAX_SAFE_INTEGER);
  const name = slugify(parsed.name ?? document.name);
  const outDir = resolve(io.cwd, parsed.out ?? join("out", "shapefit", name));
  const lua = await loadModule("lua", io);
  let script;
  try {
    script = lua.buildLuaScript({ name, width, height, primitives: document.primitives, imagePrefabId, baseScale: 1 });
  } catch (error) {
    throw fail("Lua 脚本生成失败：" + (error?.message ?? error));
  }
  mkdirSync(outDir, { recursive: true });
  const luaPath = join(outDir, name + ".lua");
  writeFileSync(luaPath, script.endsWith("\n") ? script : script + "\n");
  const warnings = imagePrefabId === 0 ? ["IMAGE_PREFAB_ID 仍为 0：导入编辑器前把占位改为图片控件模板索引 ID。"] : [];
  const summary = {
    tool: "qianxing-shapefit",
    ok: true,
    name,
    width,
    height,
    imagePrefabId,
    primitives: document.primitives.length,
    files: [{ name: basename(luaPath), path: luaPath, bytes: readFileSync(luaPath).length }],
    warnings,
  };
  if (io.json) io.jsonOut(summary);
  else {
    io.out("客户端 Lua 已导出：" + luaPath + "\n  图元：" + document.primitives.length);
    for (const warning of warnings) io.out("  ! " + warning);
  }
  return EXIT.OK;
}

async function commandValidate(parsed, io) {
  const giaPath = parsed.gia;
  if (!giaPath) throw usageError("validate 需要 --gia <file>");
  const file = resolve(io.cwd, giaPath);
  if (!existsSync(file)) throw usageError("GIA 文件不存在：" + file);
  const gia = await loadModule("gia", io);
  const bytes = readFileSync(file);
  let validation;
  try {
    validation = gia.validateContainerNodeGia(bytes);
  } catch (error) {
    throw fail("GIA 校验异常：" + (error?.message ?? error));
  }
  if (io.json) {
    io.jsonOut({
      tool: "qianxing-shapefit",
      file,
      ok: Boolean(validation?.ok),
      errors: validation?.errors ?? [],
      summary: validation?.summary ?? null,
    });
  } else {
    const lines = ["GIA 校验：" + (validation?.ok ? "通过" : "失败") + "（" + file + "）"];
    for (const error of validation?.errors ?? []) lines.push("  x " + error);
    if (validation?.summary) lines.push("  摘要：" + JSON.stringify(validation.summary));
    io.out(lines.join("\n"));
  }
  return validation?.ok ? EXIT.OK : EXIT.FAIL;
}

const COMMANDS = new Map([
  ["doctor", { handler: commandDoctor, usage: "doctor [--json]" }],
  ["fit", { handler: commandFit, usage: "fit --input <png> [...]" }],
  ["gia", { handler: commandGia, usage: "gia --primitives <json> --out <dir>" }],
  ["lua", { handler: commandLua, usage: "lua --primitives <json> --out <dir>" }],
  ["validate", { handler: commandValidate, usage: "validate --gia <file>" }],
]);

export async function main(argv = [], rawIo = {}) {
  const io = makeIo(rawIo);
  let parsed;
  try {
    parsed = parseArgs(argv);
    if (parsed.json) io.json = true;
  } catch (error) {
    io.writeErr(error.message);
    return error.exitCode ?? EXIT.USAGE;
  }

  if (parsed.help || parsed._.length === 0) {
    io.out(SHAPEFIT_USAGE);
    return parsed.help ? EXIT.OK : EXIT.USAGE;
  }

  const internalOptions = new Set(["_", "json", "help", "refine", "filePathOmit"]);
  for (const key of Object.keys(parsed)) {
    if (!KNOWN_OPTIONS.has(key) && !internalOptions.has(key)) {
      io.writeErr("shapefit: 未知选项：--" + key + "（--help 查看用法）");
      return EXIT.USAGE;
    }
  }

  const [subcommand, ...rest] = parsed._;
  const command = COMMANDS.get(subcommand);
  if (!command) {
    io.writeErr("shapefit: 未知子命令：" + subcommand + "（--help 查看用法）");
    return EXIT.USAGE;
  }
  if (rest.length > 0) {
    io.writeErr("shapefit " + subcommand + ": 多余的参数：" + rest.join(" ") + "（选项请用 --name 形式）");
    return EXIT.USAGE;
  }

  try {
    return await command.handler(parsed, io);
  } catch (error) {
    const exitCode = error?.exitCode ?? EXIT.FAIL;
    if (io.json) io.jsonOut({ tool: "qianxing-shapefit", ok: false, error: error?.message ?? String(error), exitCode });
    else io.writeErr("shapefit: " + (error?.message ?? error));
    return exitCode;
  }
}

// 直接执行（node qianxing/shapefit/cli.mjs ...）时运行 main；被 import 时只暴露函数。
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const code = await main(process.argv.slice(2));
  process.exitCode = code;
}
