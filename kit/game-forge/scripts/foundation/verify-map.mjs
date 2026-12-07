#!/usr/bin/env node
// scripts/foundation/verify-map.mjs — L1-F1 写入/回读底座（地图生命周期，会写游戏存档目录）
//
// 契约：docs/foundation/L0-CONTRACT.md（写域与纪律 §6）+ 任务卡 T-20261207-07 验收 1
//   「地图 create/init/resync 后回读 mapId + Save/Temp sha；编辑器可见证据槽」
//
// 口径（fail-closed）：
//   - 任何一步宿主命令 exit != 0、stdout 解析不出 mapId/name/sha、Save 或 Temp 文件缺失 → exit 1；
//   - 只操作本次 maps:create 出来的 GF-F1- 临时图；删除前二次确认 名字前缀 + mapId + 名字；
//   - --dry-run 不创建、不写盘、不跑宿主命令：只打印将执行的 argv 与解析结果；
//   - 证据默认写 qianxing/out/foundation-l1/<stamp>/map-evidence.json（gitignored）；
//     入库必须显式 --record <dir>（P0 教训：默认写 tracked 路径会覆盖证据）。
//
// 安全事实（2026-12-07 只读核实宿主仓库 resolveHostRoot()@93957ae5）：
//   - 编辑器地图列表读 Temp：tempDirOf(saveLevelDir) = path.join(saveLevelDir, "..", "Temp")
//     —— Temp 是 Save_Level 的兄弟目录，不是 <Save_Level>/Temp；
//   - maps:create / maps:init --write / maps:resync 都会 syncGilToTemp；maps:resync 是写后收口的唯一正确收尾；
//   - maps:init 读 cwd 相对的 resources/first-save-template.gil，必须以 cwd=宿主根 运行；
//   - --map-id 解析依赖项目配置里的 inject.playerId（本机有两个账号），本脚本生成最小配置。
//
// 用法：
//   node scripts/foundation/verify-map.mjs --dry-run
//   node scripts/foundation/verify-map.mjs                 # 建图→init→回读→resync→回读→删图
//   node scripts/foundation/verify-map.mjs --keep          # 保留临时图（编辑器核验槽 U-L1-01）
//   node scripts/foundation/verify-map.mjs --delete-map-id <id> --confirm-name <GF-F1-名字>
//   node scripts/foundation/verify-map.mjs --record experience/foundation/l1
//   选项：--host <dir> --save-level-dir <dir> --out <dir> --stamp <stamp> --json
// 退出码：0 全过（dry-run=计划可打印）/ 1 验证失败 / 2 环境或参数错误
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { HostToolError, looksLikeHostRoot, resolveHostRoot } from "../../qianxing/adapters/host-tools.mjs";

export const L1_SCHEMA_VERSION = 1;
export const MAP_EVIDENCE_KIND = "foundation-l1-map-evidence";
export const MAP_PLAN_KIND = "foundation-l1-map-plan";
export const TEMP_MAP_PREFIX = "GF-F1-";
export const FIRST_MAP_ID = 1073741825;
export const LEVEL_ENTITY_ID = 1094713345;
export const DEFAULT_OUT_ROOT = path.join("qianxing", "out", "foundation-l1");
export const COMMAND_TIMEOUT_MS = 180000;
export const STDOUT_SUMMARY_LIMIT = 600;
export const CLI_NAME = "verify-map.mjs";
/** L1 契约基线宿主 commit（docs/foundation/L1-CONTRACT.md §1）；证据记录实采 + 漂移标记。 */
export const HOST_BASELINE_COMMIT = "93957ae5";

/** L1 契约 v1 失败判据（docs/foundation/L1-CONTRACT.md §2）：10 个 code，每条必须有负例。 */
export const CHECK_CODES = {
  MAP_CREATE_FAILED: "E_MAP_CREATE_FAILED",
  MAP_READBACK_MISSING: "E_MAP_READBACK_MISSING",
  TEMP_SAVE_MISMATCH: "E_TEMP_SAVE_MISMATCH",
  STRUCT_READBACK_MISSING: "E_STRUCT_READBACK_MISSING",
  SIGNAL_DEFINITION_MISSING: "E_SIGNAL_DEFINITION_MISSING",
  SIGNAL_REGISTRY_MISSING: "E_SIGNAL_REGISTRY_MISSING",
  VARIABLE_READBACK_MISSING: "E_VARIABLE_READBACK_MISSING",
  WRITE_SHA_UNCHANGED: "E_WRITE_SHA_UNCHANGED",
  COMPILE_FAKE_GREEN: "E_COMPILE_FAKE_GREEN",
  CLEANUP_FAILED: "E_CLEANUP_FAILED",
};

// ============================ 纯函数：名字 / 路径 ============================

/** 证据与临时图共用时间戳：YYYYMMDD-HHMMSS（本地时区，便于人工对号）。 */
export function stampNow(date = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return (
    String(date.getFullYear()) +
    p(date.getMonth() + 1) +
    p(date.getDate()) +
    "-" +
    p(date.getHours()) +
    p(date.getMinutes()) +
    p(date.getSeconds())
  );
}

export function tempMapName(stamp) {
  return TEMP_MAP_PREFIX + String(stamp);
}

/** 临时图名前缀判据（删除/写盘前的第一道闸）。 */
export function isTempMapName(name) {
  return typeof name === "string" && name.startsWith(TEMP_MAP_PREFIX) && name.length > TEMP_MAP_PREFIX.length + 5;
}

export function assertTempMapName(name) {
  if (!isTempMapName(name)) {
    throw new Error("拒绝操作非 " + TEMP_MAP_PREFIX + " 临时图：" + JSON.stringify(name ?? null));
  }
  return true;
}

/**
 * 临时图相关路径候选。全部为「路径推导」，不查盘（查盘在 readMapShas）。
 * 任务卡写的 Temp(<Save_Level>/Temp/<id>.gil) 是宿主 quirk 路径；编辑器真正读的是
 * Save_Level 的兄弟目录 Temp（见文件头）。
 */
export function mapPathCandidates({ saveLevelDir, mapId }) {
  const absSaveLevel = path.resolve(String(saveLevelDir));
  const id = String(mapId);
  return {
    saveLevelDir: absSaveLevel,
    mapDir: path.join(absSaveLevel, id),
    saveNested: path.join(absSaveLevel, id, id + ".gil"),
    saveFlat: path.join(absSaveLevel, id + ".gil"),
    editorTemp: path.join(path.dirname(absSaveLevel), "Temp", id + ".gil"),
    saveLevelTempQuirk: path.join(absSaveLevel, "Temp", id + ".gil"),
  };
}

/** maps 列表 / 目录扫描 → 下一个 map id（与宿主 createMap 的 nextId 同口径）。 */
export function nextMapIdFromIds(ids) {
  const list = Array.isArray(ids) ? ids.filter((id) => Number.isSafeInteger(id)) : [];
  return list.length > 0 ? Math.max(...list) + 1 : FIRST_MAP_ID;
}

export function nextMapIdFrom(maps) {
  return nextMapIdFromIds((Array.isArray(maps) ? maps : []).map((map) => Number(map && map.mapId)));
}

// ============================ 纯函数：argv 构造 ============================
// 关键坑：assets:* / maps:* 子命令的 --config 必须放在子命令「前面」（宿主从 program.opts() 读全局
// --config 再自己 loadGstsConfig）；只有 assets:custom-variables 例外（它自己解析 --config，放在后面）。

export function buildCreateArgv({ name, configPath }) {
  assertTempMapName(name);
  return ["--config", String(configPath), "maps:create", "--name", String(name)];
}

export function buildInitArgv({ mapId, configPath }) {
  return ["--config", String(configPath), "maps:init", "--map-id", String(mapId), "--write"];
}

export function buildResyncArgv({ mapId, configPath }) {
  return ["--config", String(configPath), "maps:resync", "--map-id", String(mapId)];
}

export function buildListArgv({ configPath }) {
  return ["--config", String(configPath), "maps", "--format", "json", "--include-hash"];
}

// ============================ 纯函数：stdout 解析 ============================
// 逐字对宿主源码（gsts.ts runMapsCreate/runMapsInit/runMapsResync）核实过的帧格式。

export function parseMapsList(stdout) {
  const text = String(stdout ?? "").trim();
  if (!text) return { ok: false, error: "maps 输出为空", maps: [] };
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, error: "maps 输出不是 JSON", maps: [] };
  }
  if (!json || !Array.isArray(json.maps)) return { ok: false, error: "maps 输出缺少 maps 数组", maps: [] };
  const maps = [];
  for (const item of json.maps) {
    const mapId = Number(item && item.mapId);
    if (!Number.isSafeInteger(mapId)) return { ok: false, error: "maps 条目 mapId 非法", maps: [] };
    maps.push({
      mapId,
      name: typeof item.name === "string" ? item.name : null,
      size: Number.isFinite(Number(item.size)) ? Number(item.size) : null,
      sha256: typeof item.sha256 === "string" ? item.sha256 : null,
      modifiedAtMs: Number.isFinite(Number(item.modifiedAtMs)) ? Number(item.modifiedAtMs) : null,
    });
  }
  return { ok: true, maps };
}

export function findMapEntry(maps, mapId) {
  const id = Number(mapId);
  return (Array.isArray(maps) ? maps : []).find((map) => Number(map && map.mapId) === id) ?? null;
}

export function parseCreateOutput(stdout) {
  const text = String(stdout ?? "");
  const head = /created map (\d+):\s*(.*)/.exec(text);
  const written = /written=(.+?) size=(\d+) sha256=([0-9a-f]{64})/.exec(text);
  if (!head) return { ok: false, error: "maps:create 输出缺 created map 行" };
  if (!written) return { ok: false, error: "maps:create 输出缺 written=... sha256= 行" };
  return {
    ok: true,
    mapId: Number(head[1]),
    name: String(head[2] ?? "").trim(),
    gilPath: String(written[1] ?? "").trim(),
    size: Number(written[2]),
    sha256: written[3],
  };
}

export function parseInitOutput(stdout) {
  const text = String(stdout ?? "");
  const source = /sourceSha256=([0-9a-f]{64})/.exec(text);
  const candidate = /candidateSha256=([0-9a-f]{64})/.exec(text);
  const performed = /writePerformed=(true|false)/.exec(text);
  const replaced = /replacedRoots=([^\r\n]*)/.exec(text);
  const temp = /(?:^|\n)temp=(.+)/.exec(text);
  const present = /clientUiRoots present=(\d+)\/(\d+)/.exec(text);
  const added = /clientUiRoots added=\[([^\]]*)\]/.exec(text);
  if (!source) return { ok: false, error: "maps:init 输出缺 sourceSha256=" };
  if (!candidate) return { ok: false, error: "maps:init 输出缺 candidateSha256=" };
  if (!performed) return { ok: false, error: "maps:init 输出缺 writePerformed=" };
  return {
    ok: true,
    sourceSha256: source[1],
    candidateSha256: candidate[1],
    writePerformed: performed[1] === "true",
    replacedRoots: replaced && replaced[1] ? replaced[1].split(",").filter(Boolean).map(Number) : [],
    tempPath: temp ? String(temp[1]).trim() : null,
    clientUiRoots: present
      ? { present: true, rootId: Number(present[1]), prototypeRootId: Number(present[2]) }
      : added
        ? { present: false, added: added[1].split(",").filter(Boolean) }
        : null,
  };
}

export function parseResyncOutput(stdout) {
  const text = String(stdout ?? "");
  const head = /resynced map (\d+):\s*(.*)/.exec(text);
  const gil = /gil=(.+?) size=(\d+)/.exec(text);
  const temp = /(?:^|\n)temp=(.*)/.exec(text);
  if (!head) return { ok: false, error: "maps:resync 输出缺 resynced map 行" };
  if (!gil) return { ok: false, error: "maps:resync 输出缺 gil=... size= 行" };
  return {
    ok: true,
    mapId: Number(head[1]),
    name: String(head[2] ?? "").trim(),
    gilPath: String(gil[1] ?? "").trim(),
    size: Number(gil[2]),
    tempPath: temp && String(temp[1]).trim() !== "(no Temp dir)" ? String(temp[1]).trim() : null,
  };
}

// ============================ 纯函数：sha / 检查判定 ============================

export function sha256Of(input) {
  return createHash("sha256").update(input).digest("hex");
}

export function sha256OfFile(file) {
  try {
    return sha256Of(readFileSync(file));
  } catch {
    return null;
  }
}

/** fail-closed：任何非 pass/warn/skipped（含缺 status）都算失败；skipped 只用于契约允许的例外（如 --keep）。 */
export function evaluateChecks(checks) {
  const list = Array.isArray(checks) ? checks : [];
  const failures = list.filter(
    (check) => !check || (check.status !== "pass" && check.status !== "warn" && check.status !== "skipped"),
  );
  const warnings = list.filter((check) => check && check.status === "warn");
  const skipped = list.filter((check) => check && check.status === "skipped");
  return {
    ok: failures.length === 0,
    failures,
    warnings,
    skipped,
    counts: {
      pass: list.filter((check) => check && check.status === "pass").length,
      fail: failures.length,
      warn: warnings.length,
      skipped: skipped.length,
    },
  };
}

export function makeCheck(id, ok, detail, extra = {}) {
  return { id: String(id), status: ok ? "pass" : "fail", detail: String(detail ?? ""), ...extra };
}

export function makeWarn(id, detail, extra = {}) {
  return { id: String(id), status: "warn", detail: String(detail ?? ""), ...extra };
}

/** 契约允许的显式例外（例如 --keep 时 cleanup 标 skipped 而非红）。 */
export function makeSkip(id, detail, extra = {}) {
  return { id: String(id), status: "skipped", detail: String(detail ?? ""), ...extra };
}

/** --expect-unchanged 声明（幂等合法时 E_WRITE_SHA_UNCHANGED 不判红）。 */
export function isUnchangedExpected(list, step) {
  const items = Array.isArray(list) ? list : [];
  return items.includes("all") || items.includes(String(step));
}

/**
 * 编译契约 E_COMPILE_FAKE_GREEN 的纯 checker（F1c 修复的假绿判据复跑入口）：
 * 报告来自 `forge qianxing build --compile --json`；成功（exit 0）时 validated.gia 必须 ≥1。
 */
export function checkCompileContract(report) {
  const checks = [];
  const compile = report && report.compile;
  if (!compile) {
    checks.push(makeCheck("compile.present", false, "报告缺 compile 字段（无法复跑假绿判据）", { code: CHECK_CODES.COMPILE_FAKE_GREEN }));
  } else {
    const requested = compile.requested === true;
    const validated = compile.validated;
    const exitCode = report.exitCode;
    const gia = validated && Number.isFinite(Number(validated.gia)) ? Number(validated.gia) : null;
    if (!requested) {
      checks.push(makeSkip("compile.requested", "报告未请求 --compile（skip）"));
    } else if (exitCode !== 0) {
      checks.push(makeCheck("compile.exit", true, "build --compile exit=" + exitCode + "（失败即红，不假绿）"));
    } else {
      checks.push(makeCheck("compile.validated-present", Boolean(validated), validated ? "validated 字段存在" : "exit 0 但缺 validated 信号（不许绿）", { code: CHECK_CODES.COMPILE_FAKE_GREEN }));
      checks.push(makeCheck("compile.gia", gia !== null && gia >= 1, "exit 0 时 validated.gia=" + String(gia) + "（必须 ≥1）", { code: CHECK_CODES.COMPILE_FAKE_GREEN }));
    }
  }
  const gate = evaluateChecks(checks);
  return { ok: gate.ok, checks, failures: gate.failures };
}

export function summarizeText(text, limit = STDOUT_SUMMARY_LIMIT) {
  const value = String(text ?? "").replace(/\r\n/g, "\n").trim();
  if (value.length <= limit) return value;
  return value.slice(0, limit) + " …（截断 " + (value.length - limit) + " 字符）";
}

// ============================ 纯函数：计划 / 预期回读 ============================

export const MAP_EXPECTED_READBACKS = [
  {
    id: "maps.create",
    expect: "stdout 含 created map <mapId>: <GF-F1-name> 与 written=... sha256=<64hex>；maps 列表出现该 mapId 且 name 完全一致",
  },
  {
    id: "maps.init",
    expect: "exit 0 且 writePerformed=true；sourceSha256=创建时 sha；candidateSha256=写后 Save sha；Save 与编辑器 Temp 同 sha",
  },
  {
    id: "maps.resync",
    expect: "exit 0；name 不变；Save sha 不被 resync 改写；编辑器 Temp sha == Save sha（编辑器地图列表可见）",
  },
  {
    id: "cleanup",
    expect: "maps 列表不再含 mapId；Save_Level/<id>/ 递归删除；<playerId>/Temp/<id>.gil 与 <Save_Level>/Temp/<id>.gil 不存在",
  },
];

export function buildMapPlan({ name, predictedMapId, configPath, saveLevelDir }) {
  assertTempMapName(name);
  const paths = mapPathCandidates({ saveLevelDir, mapId: predictedMapId });
  const steps = [
    { id: "maps.create", kind: "write", argv: buildCreateArgv({ name, configPath }), purpose: "创建临时图（maps:create）" },
    { id: "maps.readback.create", kind: "read", argv: buildListArgv({ configPath }), purpose: "回读 mapId/name/sha（maps --format json --include-hash）" },
    { id: "maps.init", kind: "write", argv: buildInitArgv({ mapId: predictedMapId, configPath }), purpose: "补地图骨架（maps:init --write；cwd=宿主根）" },
    { id: "maps.readback.init", kind: "read", argv: buildListArgv({ configPath }), purpose: "回读 candidateSha 与 Save/Temp sha 对齐" },
    { id: "maps.resync", kind: "write", argv: buildResyncArgv({ mapId: predictedMapId, configPath }), purpose: "写后收口：.gip 注册 + Temp 同步（编辑器可见）" },
    { id: "maps.readback.resync", kind: "read", argv: buildListArgv({ configPath }), purpose: "回读 Save/Temp 同源 + name 不变" },
    { id: "cleanup.delete", kind: "fs", argv: null, purpose: "逐项 unlink + rmdir 删临时图（--keep 跳过）" },
  ];
  return {
    schemaVersion: L1_SCHEMA_VERSION,
    kind: MAP_PLAN_KIND,
    dryRun: true,
    writesPerformed: false,
    name,
    predictedMapId,
    paths,
    steps,
    expected: MAP_EXPECTED_READBACKS,
  };
}

// ============================ 环境解析（只读） ============================

/** 显式 --host 优先；否则走 host-tools 解析链（env → qianxing.config.json → sources.json 记录值）。 */
export function resolveHostForRun({ hostArg, env = process.env, projectRoot = process.cwd() } = {}) {
  if (hostArg) {
    const root = path.resolve(String(hostArg));
    if (!looksLikeHostRoot(root)) {
      throw new HostToolError("HOST_ROOT_MISSING", "显式 --host 指向 " + root + "，但缺少宿主标记（bin/gsts.mjs / src/cli/gsts.ts / tools/qax-diff.mjs）", {
        remedy: "用 --host <含 bin/gsts.mjs 的宿主根> 或设置 QIANXING_HOST_ROOT",
      });
    }
    return { root, source: "option" };
  }
  const resolved = resolveHostRoot({ env, projectRoot });
  return { root: resolved.root, source: resolved.source };
}

export function tryResolveHost(options = {}) {
  try {
    return { ok: true, ...resolveHostForRun(options) };
  } catch (error) {
    return { ok: false, code: error && error.code ? error.code : "HOST_ROOT_MISSING", message: String(error && error.message ? error.message : error) };
  }
}

/**
 * 证据用 host 段：{root, source, commit, baseline, drift, warning}。
 * Lead 裁决 2026-12-07：不钉基线、不改契约，记录实采 commit 并标 drift；命令面差异导致断言失败时停下上报。
 */
export function buildHostInfo({ root, source, commit }) {
  const actual = commit ?? null;
  const drift = Boolean(actual) && actual !== HOST_BASELINE_COMMIT;
  return {
    root,
    source,
    commit: actual,
    baseline: HOST_BASELINE_COMMIT,
    drift,
    warning: drift
      ? "宿主 HEAD " + actual + " ≠ L1 契约基线 " + HOST_BASELINE_COMMIT + "（记录实采；命令面/输出帧差异导致断言失败时停下报 Lead，禁止自行放宽断言）"
      : null,
  };
}

export function hostCommitOf(hostRoot) {
  const result = spawnSync("git", ["-C", String(hostRoot), "rev-parse", "--short", "HEAD"], {
    encoding: "utf8",
    timeout: 20000,
    windowsHide: true,
  });
  if (result.status !== 0 || !result.stdout) return null;
  const commit = String(result.stdout).trim();
  return /^[0-9a-f]{4,40}$/.test(commit) ? commit : null;
}

export function regionOfSaveLevelDir(saveLevelDir) {
  const normalized = String(saveLevelDir ?? "").replace(/\\/g, "/");
  if (/Genshin Impact/i.test(normalized)) return "Global";
  if (/原神/.test(normalized)) return "China";
  return null;
}

/** 存档目录解析：显式 --save-level-dir 优先；否则 LOCALAPPDATA 下按账号目录探测。 */
export function resolveSaveLocations({ saveLevelDirArg, playerIdArg, env = process.env } = {}) {
  let saveLevelDir;
  let playerId;
  if (saveLevelDirArg) {
    saveLevelDir = path.resolve(String(saveLevelDirArg));
    if (!existsSync(saveLevelDir) || !statSync(saveLevelDir).isDirectory()) {
      throw new Error("--save-level-dir 不存在或不是目录：" + saveLevelDir);
    }
    const parent = path.basename(path.dirname(saveLevelDir));
    playerId = /^\d+$/.test(parent) ? Number(parent) : null;
  } else {
    const localAppData = env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    // LocalLow 是 AppData/Local 的兄弟目录：dirname(LOCALAPPDATA) 是 AppData，还要再拼 LocalLow
    const localLow = path.join(path.dirname(localAppData), "LocalLow");
    const candidates = [];
    for (const [region, name] of [
      ["China", "原神"],
      ["Global", "Genshin Impact"],
    ]) {
      const beyond = path.join(localLow, "miHoYo", name, "BeyondLocal");
      if (!existsSync(beyond)) continue;
      for (const entry of readdirSync(beyond, { withFileTypes: true })) {
        if (!entry.isDirectory() || !/^\d+$/.test(entry.name)) continue;
        const dir = path.join(beyond, entry.name, "Beyond_Local_Save_Level");
        if (existsSync(dir)) candidates.push({ region, playerId: Number(entry.name), saveLevelDir: dir, beyondLocalRoot: beyond });
      }
    }
    const filtered = playerIdArg === undefined || playerIdArg === null ? candidates : candidates.filter((item) => item.playerId === Number(playerIdArg));
    if (filtered.length === 0) {
      throw new Error(
        "找不到 Beyond_Local_Save_Level（已查 LOCALAPPDATA=" + localAppData + "）；用 --save-level-dir <dir> 显式指定" +
          (candidates.length > 0 ? "；可用账号：" + candidates.map((item) => item.playerId).join(",") : ""),
      );
    }
    if (filtered.length > 1) {
      throw new Error("多个账号同时存在，需 --player-id 指定：" + filtered.map((item) => item.playerId).join(","));
    }
    saveLevelDir = filtered[0].saveLevelDir;
    playerId = filtered[0].playerId;
  }
  const region = regionOfSaveLevelDir(saveLevelDir);
  return {
    saveLevelDir,
    playerId,
    region,
    tempDir: path.join(path.dirname(saveLevelDir), "Temp"),
  };
}

/** 最小宿主项目配置：只给 inject.gameRegion/playerId（--map-id 解析用）；.mjs 免 tsx 依赖。 */
export function buildProjectConfigSource({ playerId, region }) {
  const inject = [];
  if (region) inject.push('gameRegion: "' + region + '"');
  if (Number.isSafeInteger(playerId)) inject.push("playerId: " + playerId);
  return "// 由 scripts/foundation/verify-map.mjs 生成（L1-F1 临时图写盘用；勿手工维护）\n" + "export default { inject: { " + inject.join(", ") + " } };\n";
}

export function writeProjectConfig({ outDir, playerId, region }) {
  mkdirSync(outDir, { recursive: true });
  const configPath = path.join(outDir, "gsts.l1.config.mjs");
  writeFileSync(configPath, buildProjectConfigSource({ playerId, region }));
  return configPath;
}

// ============================ 宿主命令执行 ============================

export function runGsts({ hostRoot, argv, cwd }) {
  const bin = path.join(hostRoot, "bin", "gsts.mjs");
  const started = Date.now();
  const result = spawnSync(process.execPath, [bin, ...argv], {
    cwd: cwd || hostRoot,
    encoding: "utf8",
    timeout: COMMAND_TIMEOUT_MS,
    maxBuffer: 32 * 1024 * 1024,
    windowsHide: true,
  });
  const durationMs = Date.now() - started;
  return {
    argv: ["gsts", ...argv],
    cwd: cwd || hostRoot,
    exitCode: typeof result.status === "number" ? result.status : null,
    ok: result.status === 0 && !result.error,
    stdout: String(result.stdout ?? ""),
    stderr: String(result.stderr ?? ""),
    durationMs,
    timedOut: Boolean(result.error && (result.error.code === "ETIMEDOUT" || result.signal === "SIGTERM")),
    error: result.error ? String(result.error.message ?? result.error) : null,
  };
}

export function summarizeRun(run) {
  return {
    argv: run.argv,
    cwd: run.cwd,
    exitCode: run.exitCode,
    ok: run.ok,
    durationMs: run.durationMs,
    timedOut: run.timedOut,
    error: run.error,
    stdout: summarizeText(run.stdout),
    stderr: summarizeText(run.stderr),
  };
}

// ============================ 文件回读 / 删除 ============================

export function readMapShas(candidates) {
  const read = (file) => {
    try {
      return { exists: true, path: file, bytes: statSync(file).size, sha256: sha256Of(readFileSync(file)) };
    } catch {
      return { exists: false, path: file, bytes: null, sha256: null };
    }
  };
  const savePath = [candidates.saveNested, candidates.saveFlat].find((file) => existsSync(file)) ?? null;
  return {
    save: savePath ? read(savePath) : { exists: false, path: candidates.saveNested, bytes: null, sha256: null },
    editorTemp: read(candidates.editorTemp),
    saveLevelTempQuirk: read(candidates.saveLevelTempQuirk),
  };
}

/** 目录扫描（只读）：预测下一个 mapId，dry-run 用。 */
export function scanMapIds(saveLevelDir) {
  const ids = [];
  try {
    for (const entry of readdirSync(saveLevelDir, { withFileTypes: true })) {
      if (entry.isDirectory() && /^\d+$/.test(entry.name)) {
        if (existsSync(path.join(saveLevelDir, entry.name, entry.name + ".gil"))) ids.push(Number(entry.name));
      } else if (entry.isFile() && /^\d+\.gil$/.test(entry.name)) {
        ids.push(Number(entry.name.replace(/\.gil$/i, "")));
      }
    }
  } catch {
    return null;
  }
  return ids.sort((a, b) => a - b);
}

/** 逐项 unlink + rmdir（本机 rmSync({recursive}) 会静默不删，见 scripts/qianxing-l1.mjs）。 */
export function removeTree(dir) {
  for (const entry of readdirSync(dir)) {
    const abs = path.join(dir, entry);
    const stat = statSync(abs);
    if (stat.isDirectory()) removeTree(abs);
    else unlinkSync(abs);
  }
  rmdirSync(dir);
}

/**
 * 删除临时图：Save_Level/<id>/ 递归、Temp/<id>.gil（编辑器真正读的兄弟目录）、
 * 平铺 Save_Level/<id>.gil 与 quirk <Save_Level>/Temp/<id>.gil。调用方必须先做名字确认。
 */
export function removeTempMap({ saveLevelDir, mapId, name }) {
  assertTempMapName(name);
  const candidates = mapPathCandidates({ saveLevelDir, mapId });
  const removed = [];
  if (existsSync(candidates.mapDir)) {
    removeTree(candidates.mapDir);
    removed.push(candidates.mapDir);
  }
  for (const file of [candidates.saveFlat, candidates.editorTemp, candidates.saveLevelTempQuirk]) {
    if (existsSync(file)) {
      unlinkSync(file);
      removed.push(file);
    }
  }
  return { status: removed.length > 0 ? "removed" : "absent", mapId, name, removed };
}

// ============================ 证据落盘 ============================

export function writeJsonFile(file, value) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
  return file;
}

export function relPath(from, to) {
  return path.relative(from, to).replace(/\\/g, "/");
}

/**
 * 入库证据脱敏：把机器绝对路径换成人可读占位（tracked 证据禁止机器绝对路径）。
 * BeyondLocal 根 → <BeyondLocal>；宿主根 → <hostRoot>；repo 根前缀去掉变仓库相对路径。
 * 只改字符串，不改任何读数（sha/id/checks 原样）。
 */
export function makePortableEvidence(value, { hostRoot, cwd, saveLevelDir } = {}) {
  const beyond = saveLevelDir ? path.dirname(path.dirname(path.resolve(saveLevelDir))) : null;
  const rules = [];
  if (beyond) rules.push([beyond, "<BeyondLocal>"]);
  if (hostRoot) rules.push([hostRoot, "<hostRoot>"]);
  if (cwd) rules.push([path.resolve(cwd) + path.sep, ""]);
  const walk = (item) => {
    if (Array.isArray(item)) return item.map(walk);
    if (item && typeof item === "object") {
      return Object.fromEntries(Object.entries(item).map(([key, inner]) => [key, walk(inner)]));
    }
    if (typeof item !== "string") return item;
    return rules.reduce((text, [from, to]) => text.split(from).join(to), item);
  };
  return walk(value);
}

// ============================ CLI ============================

const USAGE = [
  "L1-F1 地图写入/回读底座（真机写盘；默认建临时图并删除）",
  "",
  "用法：",
  "  node scripts/foundation/verify-map.mjs --dry-run",
  "  node scripts/foundation/verify-map.mjs [--keep] [--record <dir>]",
  "  node scripts/foundation/verify-map.mjs --delete-map-id <id> --confirm-name <GF-F1-名字>",
  "",
  "选项：--host <dir> --save-level-dir <dir> --player-id <n> --out <dir> --stamp <stamp> --json --help",
  "      --expect-unchanged <init|all>（幂等例外：显式声明后才允许 E_WRITE_SHA_UNCHANGED 不判红）",
  "      --compile-evidence <forge qianxing build --json 报告>（复跑 E_COMPILE_FAKE_GREEN 判据）",
  "退出码：0 通过（dry-run=计划可打印）/ 1 验证失败 / 2 环境或参数错误",
].join("\n");

export function parseMapArgs(argv = []) {
  const out = {
    dryRun: false,
    keep: false,
    json: false,
    help: false,
    host: undefined,
    saveLevelDir: undefined,
    playerId: undefined,
    out: undefined,
    record: undefined,
    stamp: undefined,
    deleteMapId: undefined,
    confirmName: undefined,
    expectUnchanged: [],
    compileEvidence: undefined,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      const value = argv[++i];
      if (value === undefined || String(value).startsWith("--")) throw Object.assign(new Error("参数缺值：" + arg), { code: "ARGS_INVALID" });
      return value;
    };
    if (arg === "--dry-run") out.dryRun = true;
    else if (arg === "--keep") out.keep = true;
    else if (arg === "--json") out.json = true;
    else if (arg === "--help" || arg === "-h") out.help = true;
    else if (arg === "--host") out.host = next();
    else if (arg === "--save-level-dir") out.saveLevelDir = next();
    else if (arg === "--player-id") out.playerId = Number(next());
    else if (arg === "--out") out.out = next();
    else if (arg === "--record") out.record = next();
    else if (arg === "--stamp") out.stamp = next();
    else if (arg === "--expect-unchanged") out.expectUnchanged = String(next()).split(",").map((item) => item.trim()).filter(Boolean);
    else if (arg === "--compile-evidence") out.compileEvidence = next();
    else if (arg === "--delete-map-id") out.deleteMapId = Number(next());
    else if (arg === "--confirm-name") out.confirmName = next();
    else throw Object.assign(new Error("未知参数：" + arg), { code: "ARGS_INVALID" });
  }
  if (out.deleteMapId !== undefined) {
    if (!Number.isSafeInteger(out.deleteMapId) || out.deleteMapId < 0) throw Object.assign(new Error("--delete-map-id 非法"), { code: "ARGS_INVALID" });
    if (!out.confirmName) throw Object.assign(new Error("--delete-map-id 必须配 --confirm-name <地图名>（防止误删）"), { code: "ARGS_INVALID" });
    assertTempMapName(out.confirmName);
  }
  return out;
}

async function runDeleteMap(args, ctx) {
  const { hostRoot, hostSource, locations, commit, outDir } = ctx;
  const checks = [];
  const evidence = {
    schemaVersion: L1_SCHEMA_VERSION,
    kind: MAP_EVIDENCE_KIND,
    generatedAt: new Date().toISOString(),
    mode: "delete",
    host: buildHostInfo({ root: hostRoot, source: hostSource, commit }),
    env: { node: process.version, platform: process.platform },
    tempMap: { name: args.confirmName, mapId: args.deleteMapId, keep: false },
    paths: {},
    steps: [],
    timeline: [],
    readback: {},
    checks,
    cleanup: null,
    ok: false,
  };
  const configPath = writeProjectConfig({ outDir, playerId: locations.playerId, region: locations.region });
  evidence.paths.config = configPath;
  const list = runGsts({ hostRoot, argv: buildListArgv({ configPath }), cwd: hostRoot });
  evidence.steps.push({ id: "maps.list.before-delete", ...summarizeRun(list) });
  const parsed = parseMapsList(list.stdout);
  const entry = parsed.ok ? findMapEntry(parsed.maps, args.deleteMapId) : null;
  checks.push(makeCheck("delete.step.exit", list.ok, list.ok ? "maps 列表可读" : "maps 列表 exit=" + list.exitCode, { code: "E_CLEANUP_FAILED" }));
  checks.push(makeCheck("delete.map.exists", Boolean(entry), entry ? "找到 mapId=" + args.deleteMapId : "maps 列表里没有 mapId=" + args.deleteMapId, { code: "E_CLEANUP_FAILED" }));
  checks.push(makeCheck("delete.name.confirmed", Boolean(entry) && entry.name === args.confirmName, entry ? "列表 name=" + entry.name + " vs 确认名=" + args.confirmName : "无法比对", { code: "E_CLEANUP_FAILED" }));
  checks.push(makeCheck("delete.name.prefix", Boolean(entry) && isTempMapName(entry.name), entry ? "名字前缀 " + TEMP_MAP_PREFIX + " ✓" : "无法比对", { code: "E_CLEANUP_FAILED" }));
  const gate = evaluateChecks(checks);
  if (!gate.ok) {
    evidence.ok = false;
    evidence.checks = checks;
    return { exitCode: 1, evidence, outDir };
  }
  evidence.timeline.push({ phase: "before-delete", ...readMapShas(mapPathCandidates({ saveLevelDir: locations.saveLevelDir, mapId: args.deleteMapId })) });
  let cleanup;
  try {
    cleanup = removeTempMap({ saveLevelDir: locations.saveLevelDir, mapId: args.deleteMapId, name: entry.name });
  } catch (error) {
    cleanup = { status: "failed", error: String(error && error.message ? error.message : error) };
  }
  evidence.cleanup = cleanup;
  const after = runGsts({ hostRoot, argv: buildListArgv({ configPath }), cwd: hostRoot });
  evidence.steps.push({ id: "maps.list.after-delete", ...summarizeRun(after) });
  const afterParsed = parseMapsList(after.stdout);
  const stillListed = afterParsed.ok ? Boolean(findMapEntry(afterParsed.maps, args.deleteMapId)) : true;
  checks.push(makeCheck("delete.removed", cleanup.status !== "failed", cleanup.status !== "failed" ? "删除动作完成：" + cleanup.status : "删除失败：" + cleanup.error, { code: "E_CLEANUP_FAILED" }));
  checks.push(makeCheck("delete.not-listed", !stillListed, stillListed ? "maps 列表仍含 mapId" : "maps 列表已不含 mapId", { code: "E_CLEANUP_FAILED" }));
  evidence.checks = checks;
  evidence.ok = evaluateChecks(checks).ok;
  return { exitCode: evidence.ok ? 0 : 1, evidence, outDir };
}

async function runCreateFlow(args, ctx) {
  const { hostRoot, hostSource, locations, commit, outDir, workDir } = ctx;
  const name = tempMapName(args.stamp ?? stampNow());
  const checks = [];
  const evidence = {
    schemaVersion: L1_SCHEMA_VERSION,
    kind: MAP_EVIDENCE_KIND,
    generatedAt: new Date().toISOString(),
    mode: "create",
    host: buildHostInfo({ root: hostRoot, source: hostSource, commit }),
    env: { node: process.version, platform: process.platform },
    tempMap: { name, mapId: null, keep: Boolean(args.keep) },
    paths: { saveLevelDir: locations.saveLevelDir, tempDir: locations.tempDir },
    steps: [],
    timeline: [],
    readback: {},
    checks,
    cleanup: null,
    ok: false,
  };
  const configPath = writeProjectConfig({ outDir, playerId: locations.playerId, region: locations.region });
  evidence.paths.config = configPath;

  // ---- 1. maps:create ----
  const create = runGsts({ hostRoot, argv: buildCreateArgv({ name, configPath }), cwd: workDir });
  evidence.steps.push({ id: "maps.create", ...summarizeRun(create) });
  checks.push(makeCheck("maps.create.exit", create.ok, create.ok ? "maps:create exit 0（" + create.durationMs + "ms）" : "maps:create exit=" + create.exitCode + " " + summarizeText(create.stderr, 300), { code: "E_MAP_CREATE_FAILED" }));
  const created = parseCreateOutput(create.stdout);
  checks.push(makeCheck("maps.create.parse", created.ok, created.ok ? "mapId=" + created.mapId + " name=" + created.name + " sha256=" + created.sha256.slice(0, 12) : created.error, { code: "E_MAP_CREATE_FAILED" }));
  if (!created.ok) {
    evidence.checks = checks;
    evidence.ok = false;
    return { exitCode: 1, evidence, outDir };
  }
  evidence.tempMap.mapId = created.mapId;
  evidence.paths.saveGil = created.gilPath;
  const candidates = mapPathCandidates({ saveLevelDir: locations.saveLevelDir, mapId: created.mapId });
  evidence.paths.editorTempGil = candidates.editorTemp;
  checks.push(makeCheck("maps.create.name", created.name === name, created.name === name ? "名字一致：" + name : "解析名字 " + created.name + " ≠ 期望 " + name, { code: "E_MAP_CREATE_FAILED" }));
  const beforeInit = readMapShas(candidates);
  evidence.timeline.push({ phase: "after-create", ...beforeInit });
  checks.push(makeCheck("maps.create.save-exists", beforeInit.save.exists, beforeInit.save.exists ? "Save gil 存在：" + beforeInit.save.bytes + "B" : "Save gil 缺失：" + beforeInit.save.path, { code: "E_MAP_CREATE_FAILED" }));
  checks.push(makeCheck("maps.create.save-sha", typeof beforeInit.save.sha256 === "string", beforeInit.save.sha256 ? "Save sha=" + beforeInit.save.sha256.slice(0, 12) : "Save sha 缺失", { code: "E_MAP_CREATE_FAILED" }));
  checks.push(makeCheck("maps.create.sha-matches", beforeInit.save.sha256 === created.sha256, beforeInit.save.sha256 === created.sha256 ? "maps:create 报的 sha 与落盘 sha 一致" : "落盘 sha " + String(beforeInit.save.sha256).slice(0, 12) + " ≠ create 报的 " + created.sha256.slice(0, 12), { code: "E_MAP_CREATE_FAILED" }));
  checks.push(makeCheck("maps.create.temp-exists", beforeInit.editorTemp.exists, beforeInit.editorTemp.exists ? "编辑器 Temp 已同步：" + beforeInit.editorTemp.bytes + "B" : "编辑器 Temp 缺失：" + beforeInit.editorTemp.path, { code: "E_MAP_CREATE_FAILED" }));
  const listAfterCreate = runGsts({ hostRoot, argv: buildListArgv({ configPath }), cwd: workDir });
  evidence.steps.push({ id: "maps.readback.create", ...summarizeRun(listAfterCreate) });
  const listCreateParsed = parseMapsList(listAfterCreate.stdout);
  const entryCreate = listCreateParsed.ok ? findMapEntry(listCreateParsed.maps, created.mapId) : null;
  evidence.readback.create = { listOk: listCreateParsed.ok, entry: entryCreate };
  checks.push(makeCheck("maps.create.listed", Boolean(entryCreate), entryCreate ? "maps 列表已出现 mapId=" + created.mapId + " name=" + entryCreate.name : "maps 列表缺 mapId=" + created.mapId, { code: "E_MAP_CREATE_FAILED" }));
  checks.push(makeCheck("maps.create.listed-name", Boolean(entryCreate) && entryCreate.name === name, entryCreate ? "列表 name=" + entryCreate.name : "无法比对", { code: "E_MAP_CREATE_FAILED" }));
  checks.push(makeCheck("maps.create.listed-sha", Boolean(entryCreate) && entryCreate.sha256 === beforeInit.save.sha256, entryCreate && entryCreate.sha256 === beforeInit.save.sha256 ? "列表 sha256 == 落盘 sha256" : "列表 sha256 与落盘 sha256 不一致", { code: "E_MAP_CREATE_FAILED" }));

  // ---- 2. maps:init --write（cwd=宿主根：它读 resources/first-save-template.gil） ----
  const init = runGsts({ hostRoot, argv: buildInitArgv({ mapId: created.mapId, configPath }), cwd: hostRoot });
  evidence.steps.push({ id: "maps.init", ...summarizeRun(init) });
  checks.push(makeCheck("maps.init.exit", init.ok, init.ok ? "maps:init exit 0（" + init.durationMs + "ms）" : "maps:init exit=" + init.exitCode + " " + summarizeText(init.stderr, 300), { code: "E_MAP_READBACK_MISSING" }));
  const initParsed = parseInitOutput(init.stdout);
  checks.push(makeCheck("maps.init.parse", initParsed.ok, initParsed.ok ? "replacedRoots=" + initParsed.replacedRoots.length + " writePerformed=" + initParsed.writePerformed : initParsed.error, { code: "E_MAP_READBACK_MISSING" }));
  if (initParsed.ok) {
    checks.push(makeCheck("maps.init.write-performed", initParsed.writePerformed, initParsed.writePerformed ? "writePerformed=true" : "writePerformed=false（未写盘）", { code: "E_MAP_READBACK_MISSING" }));
    checks.push(makeCheck("maps.init.source-sha", initParsed.sourceSha256 === beforeInit.save.sha256, initParsed.sourceSha256 === beforeInit.save.sha256 ? "sourceSha==创建时 sha" : "sourceSha 与创建时 sha 不一致", { code: "E_MAP_READBACK_MISSING" }));
    const initShaChanged = initParsed.candidateSha256 !== initParsed.sourceSha256;
    const initUnchangedExpected = isUnchangedExpected(args.expectUnchanged, "init");
    checks.push(makeCheck("maps.init.sha-changed", initShaChanged || initUnchangedExpected, initShaChanged ? "maps:init 改写 GIL（sourceSha → candidateSha）" : initUnchangedExpected ? "GIL sha 未变：显式声明 --expect-unchanged init（幂等例外）" : "声称 --write 但 GIL sha 未变；若幂等合法请显式 --expect-unchanged init", { code: "E_WRITE_SHA_UNCHANGED" }));
  }
  const afterInit = readMapShas(candidates);
  evidence.timeline.push({ phase: "after-init", ...afterInit });
  checks.push(makeCheck("maps.init.save-exists", afterInit.save.exists, afterInit.save.exists ? "Save gil 存在：" + afterInit.save.bytes + "B" : "Save gil 缺失", { code: "E_MAP_READBACK_MISSING" }));
  checks.push(makeCheck("maps.init.temp-exists", afterInit.editorTemp.exists, afterInit.editorTemp.exists ? "编辑器 Temp 存在：" + afterInit.editorTemp.bytes + "B" : "编辑器 Temp 缺失：" + afterInit.editorTemp.path, { code: "E_MAP_READBACK_MISSING" }));
  if (initParsed.ok) {
    checks.push(makeCheck("maps.init.candidate-sha", afterInit.save.sha256 === initParsed.candidateSha256, afterInit.save.sha256 === initParsed.candidateSha256 ? "candidateSha==写后 Save sha" : "写后 Save sha " + String(afterInit.save.sha256).slice(0, 12) + " ≠ candidateSha " + initParsed.candidateSha256.slice(0, 12), { code: "E_MAP_READBACK_MISSING" }));
  }
  // 契约 §1：写命令 Temp 自同步有三处缺口，写后立即比 Temp 会假红 ⇒ 只在 resync 后硬断言同源。
  checks.push(makeWarn("maps.init.temp-matches-save", afterInit.editorTemp.sha256 === afterInit.save.sha256 ? "写后 Temp sha == Save sha" : "写后 Temp sha ≠ Save sha（自同步缺口；以 maps:resync 后断言为准）"));
  if (afterInit.saveLevelTempQuirk.exists) {
    checks.push(makeWarn("maps.quirk-temp", "detected <Save_Level>/Temp/" + created.mapId + ".gil（assets:structs 的 dirname(gil) quirk 路径）；不在本次断言范围"));
  }
  const listAfterInit = runGsts({ hostRoot, argv: buildListArgv({ configPath }), cwd: workDir });
  evidence.steps.push({ id: "maps.readback.init", ...summarizeRun(listAfterInit) });
  const listInitParsed = parseMapsList(listAfterInit.stdout);
  const entryInit = listInitParsed.ok ? findMapEntry(listInitParsed.maps, created.mapId) : null;
  evidence.readback.init = { listOk: listInitParsed.ok, entry: entryInit };
  checks.push(makeCheck("maps.init.listed-name", Boolean(entryInit) && entryInit.name === name, entryInit ? "列表 name=" + entryInit.name : "列表缺该图", { code: "E_MAP_READBACK_MISSING" }));

  // ---- 3. maps:resync（写后收口） ----
  const resync = runGsts({ hostRoot, argv: buildResyncArgv({ mapId: created.mapId, configPath }), cwd: workDir });
  evidence.steps.push({ id: "maps.resync", ...summarizeRun(resync) });
  checks.push(makeCheck("maps.resync.exit", resync.ok, resync.ok ? "maps:resync exit 0（" + resync.durationMs + "ms）" : "maps:resync exit=" + resync.exitCode + " " + summarizeText(resync.stderr, 300), { code: "E_MAP_READBACK_MISSING" }));
  const resyncParsed = parseResyncOutput(resync.stdout);
  checks.push(makeCheck("maps.resync.parse", resyncParsed.ok, resyncParsed.ok ? "name=" + resyncParsed.name + " size=" + resyncParsed.size : resyncParsed.error, { code: "E_MAP_READBACK_MISSING" }));
  const afterResync = readMapShas(candidates);
  evidence.timeline.push({ phase: "after-resync", ...afterResync });
  if (resyncParsed.ok) {
    checks.push(makeCheck("maps.resync.name", resyncParsed.name === name, resyncParsed.name === name ? "resync name 不变：" + name : "resync name " + resyncParsed.name + " ≠ " + name, { code: "E_MAP_READBACK_MISSING" }));
  }
  checks.push(makeCheck("maps.resync.save-unchanged", Boolean(afterInit.save.sha256) && afterResync.save.sha256 === afterInit.save.sha256, afterResync.save.sha256 === afterInit.save.sha256 ? "resync 不改写 Save（sha 不变）" : "resync 改写了 Save sha（不应发生）", { code: "E_MAP_READBACK_MISSING" }));
  checks.push(makeCheck("maps.resync.temp-exists", afterResync.editorTemp.exists, afterResync.editorTemp.exists ? "编辑器 Temp 存在：" + afterResync.editorTemp.bytes + "B" : "编辑器 Temp 缺失：" + afterResync.editorTemp.path, { code: "E_MAP_READBACK_MISSING" }));
  checks.push(makeCheck("maps.resync.temp-matches-save", Boolean(afterResync.save.sha256) && afterResync.editorTemp.sha256 === afterResync.save.sha256, afterResync.editorTemp.sha256 === afterResync.save.sha256 ? "resync 后 Save/Temp 同源 sha=" + afterResync.save.sha256.slice(0, 12) : "resync 后 Save/Temp sha 仍不同（编辑器会看到旧图）：Temp=" + String(afterResync.editorTemp.sha256).slice(0, 12) + " Save=" + String(afterResync.save.sha256).slice(0, 12) + " ——先 maps:resync 收口再断言", { code: "E_TEMP_SAVE_MISMATCH" }));
  const listAfterResync = runGsts({ hostRoot, argv: buildListArgv({ configPath }), cwd: workDir });
  evidence.steps.push({ id: "maps.readback.resync", ...summarizeRun(listAfterResync) });
  const listResyncParsed = parseMapsList(listAfterResync.stdout);
  const entryResync = listResyncParsed.ok ? findMapEntry(listResyncParsed.maps, created.mapId) : null;
  evidence.readback.resync = { listOk: listResyncParsed.ok, entry: entryResync };
  checks.push(makeCheck("maps.resync.listed", Boolean(entryResync), entryResync ? "maps 列表仍含 mapId 且 name=" + entryResync.name : "maps 列表缺该图", { code: "E_MAP_READBACK_MISSING" }));
  checks.push(makeCheck("maps.resync.listed-sha", Boolean(entryResync) && entryResync.sha256 === afterResync.save.sha256, entryResync && entryResync.sha256 === afterResync.save.sha256 ? "列表 sha256 == 回读 Save sha256" : "列表 sha256 与回读不一致", { code: "E_MAP_READBACK_MISSING" }));

  // ---- 4. cleanup / keep ----
  if (args.keep) {
    evidence.cleanup = {
      status: "kept",
      mapId: created.mapId,
      name,
      note: "临时图保留给编辑器核验（U-L1-01）；核验后跑 verify-map.mjs --delete-map-id " + created.mapId + " --confirm-name " + name,
      editorCheck: {
        step: "打开千星编辑器 → 地图列表应出现「" + name + "」→ 打开后 UI 根/地形骨架已就绪（maps:init）",
        expect: "列表可见 + 名字一致 + 打开不报错；Save 与 Temp sha 见 evidence",
        failIf: "列表看不到（先查 Temp/<id>.gil 是否存在）、名字不符、打开报错/空图",
      },
    };
    checks.push(makeSkip("cleanup.kept", "按 --keep 保留临时图 " + created.mapId + "（契约 §2：--keep 时 cleanup 标 skipped 而非红）"));
  } else {
    let cleanup;
    try {
      cleanup = removeTempMap({ saveLevelDir: locations.saveLevelDir, mapId: created.mapId, name });
    } catch (error) {
      cleanup = { status: "failed", error: String(error && error.message ? error.message : error) };
    }
    evidence.cleanup = cleanup;
    checks.push(makeCheck("cleanup.removed", cleanup.status !== "failed", cleanup.status !== "failed" ? "删除动作完成：" + cleanup.status + "（" + cleanup.removed.length + " 项）" : "删除失败：" + cleanup.error, { code: "E_CLEANUP_FAILED" }));
    const listAfterCleanup = runGsts({ hostRoot, argv: buildListArgv({ configPath }), cwd: workDir });
    evidence.steps.push({ id: "maps.readback.cleanup", ...summarizeRun(listAfterCleanup) });
    const listCleanupParsed = parseMapsList(listAfterCleanup.stdout);
    const entryCleanup = listCleanupParsed.ok ? findMapEntry(listCleanupParsed.maps, created.mapId) : null;
    evidence.readback.cleanup = { listOk: listCleanupParsed.ok, lingering: Boolean(entryCleanup) };
    checks.push(makeCheck("cleanup.not-listed", listCleanupParsed.ok && !entryCleanup, entryCleanup ? "maps 列表仍含已删 mapId" : "maps 列表已不含已删 mapId", { code: "E_CLEANUP_FAILED" }));
    evidence.timeline.push({ phase: "after-cleanup", ...readMapShas(candidates) });
  }

  evidence.checks = checks;
  evidence.ok = evaluateChecks(checks).ok;
  return { exitCode: evidence.ok ? 0 : 1, evidence, outDir };
}

function printPlan(plan, args, ctx) {
  const lines = [];
  const where = ctx.host ? "宿主=" + ctx.host.root + "（source=" + ctx.host.source + (ctx.host.commit ? ", commit=" + ctx.host.commit : "") + "）" : "宿主=未解析（" + (ctx.hostError || "未知") + "）";
  lines.push("L1-F1 地图写入/回读底座（--dry-run：不创建、不写盘、不跑宿主命令）");
  lines.push("  " + where);
  lines.push("  存档目录=" + (ctx.locations ? ctx.locations.saveLevelDir : "未解析（" + (ctx.locationsError || "未知") + "）"));
  lines.push("  Temp 目录=" + (ctx.locations ? ctx.locations.tempDir : "？") + "（Save_Level 的兄弟目录；编辑器列表读这里）");
  lines.push("  临时图名=" + plan.name + "（前缀 " + TEMP_MAP_PREFIX + "，删除前二次确认）");
  lines.push("  预测 mapId=" + plan.predictedMapId + "（" + (ctx.locations ? "目录扫描 Save_Level 后 max+1" : "存档目录未解析时按起点 " + FIRST_MAP_ID) + "）");
  lines.push("  将生成配置=" + (ctx.outDir ? path.join(ctx.outDir, "gsts.l1.config.mjs") : "<out>/gsts.l1.config.mjs") + "（inject.playerId=" + (ctx.locations ? ctx.locations.playerId : "?") + "）");
  for (const step of plan.steps) {
    if (step.argv) lines.push("  · " + step.id + "：" + step.argv.join(" ") + "   # " + step.purpose);
    else lines.push("  · " + step.id + "：" + step.purpose);
  }
  lines.push("  预期回读：");
  for (const item of plan.expected) lines.push("    - " + item.id + "：" + item.expect);
  return lines;
}

function printRun(result, args) {
  const { evidence } = result;
  const gate = evaluateChecks(evidence.checks);
  const lines = [];
  lines.push("L1-F1 地图写入/回读底座：" + (evidence.ok ? "通过" : "失败") + "（pass " + gate.counts.pass + " / fail " + gate.counts.fail + " / warn " + gate.counts.warn + " / skipped " + gate.counts.skipped + "）");
  lines.push("  宿主=" + evidence.host.root + "（source=" + evidence.host.source + ", commit=" + (evidence.host.commit || "未知") + "）");
  if (evidence.host.drift) lines.push("  WARN 宿主漂移：" + evidence.host.warning);
  // 摘要取「最后一个有 sha 的时间线」（cleanup 后 Save/Temp 已删，不能当读数）
  const final = [...evidence.timeline].reverse().find((item) => item && item.save && item.save.sha256) || evidence.timeline[evidence.timeline.length - 1] || {};
  const mapId = evidence.tempMap.mapId;
  lines.push("  临时图=" + (mapId ?? "?") + " " + evidence.tempMap.name + "（" + (evidence.cleanup ? evidence.cleanup.status : "?") + "）");
  if (final.save) lines.push("  Save sha=" + (final.save.sha256 || "缺失") + "（" + (final.save.bytes ?? "?") + "B）");
  if (final.editorTemp) lines.push("  编辑器Temp sha=" + (final.editorTemp.sha256 || "缺失") + "（" + (final.editorTemp.bytes ?? "?") + "B）");
  for (const failure of gate.failures) lines.push("  FAIL " + failure.id + "：" + failure.detail);
  for (const warning of gate.warnings) lines.push("  WARN " + warning.id + "：" + warning.detail);
  for (const skip of gate.skipped) lines.push("  SKIP " + skip.id + "：" + skip.detail);
  if (evidence.cleanup && evidence.cleanup.status === "kept") lines.push("  编辑器核验槽 U-L1-01：" + evidence.cleanup.note);
  return lines;
}

export async function runVerifyMap({ argv = [], env = process.env, cwd = process.cwd(), outDirArg, quiet = false } = {}) {
  let args;
  try {
    args = parseMapArgs(argv);
  } catch (error) {
    const lines = ["参数错误：" + (error && error.message ? error.message : String(error))];
    if (!quiet) console.error(lines[0]);
    return { exitCode: 2, lines, evidence: null };
  }
  if (args.help) {
    if (!quiet) console.log(USAGE);
    return { exitCode: 0, lines: [USAGE], evidence: null };
  }
  let compileReport = null;
  if (args.compileEvidence) {
    try {
      compileReport = JSON.parse(readFileSync(path.resolve(args.compileEvidence), "utf8"));
    } catch (error) {
      const lines = ["环境错误：--compile-evidence 读取失败：" + (error && error.message ? error.message : String(error))];
      if (!quiet) console.error(lines[0]);
      return { exitCode: 2, lines, evidence: null };
    }
  }
  const stamp = args.stamp ?? stampNow();
  const outDir = path.resolve(outDirArg || args.out || path.join(DEFAULT_OUT_ROOT, stamp));
  const hostTry = tryResolveHost({ hostArg: args.host, env, projectRoot: cwd });
  let locations = null;
  let locationsError = null;
  try {
    locations = resolveSaveLocations({ saveLevelDirArg: args.saveLevelDir, playerIdArg: args.playerId, env });
  } catch (error) {
    locationsError = String(error && error.message ? error.message : error);
  }
  const ctx = {
    host: hostTry.ok ? { root: hostTry.root, source: hostTry.source, commit: hostCommitOf(hostTry.root) } : null,
    hostError: hostTry.ok ? null : hostTry.message,
    locations,
    locationsError,
    outDir,
  };

  if (args.dryRun) {
    const predicted = locations ? nextMapIdFromIds(scanMapIds(locations.saveLevelDir) || []) : FIRST_MAP_ID;
    const name = tempMapName(stamp);
    const plan = buildMapPlan({
      name,
      predictedMapId: predicted,
      configPath: path.join(outDir, "gsts.l1.config.mjs"),
      saveLevelDir: locations ? locations.saveLevelDir : path.join(cwd, "Beyond_Local_Save_Level"),
    });
    if (!quiet) {
      if (args.json) {
        console.log(
          JSON.stringify(
            {
              ...plan,
              host: ctx.host,
              hostError: ctx.hostError,
              saveLevelDir: locations ? locations.saveLevelDir : null,
              tempDir: locations ? locations.tempDir : null,
              playerId: locations ? locations.playerId : null,
              locationsError,
            },
            null,
            2,
          ),
        );
      } else {
        console.log(printPlan(plan, args, ctx).join("\n"));
      }
    }
    return { exitCode: 0, plan, evidence: null };
  }

  if (!hostTry.ok) {
    const lines = ["环境错误：宿主未解析。" + hostTry.message];
    if (!quiet) console.error(lines[0]);
    return { exitCode: 2, lines, evidence: null };
  }
  if (!locations) {
    const lines = ["环境错误：" + locationsError];
    if (!quiet) console.error(lines[0]);
    return { exitCode: 2, lines, evidence: null };
  }
  const hostRoot = hostTry.root;
  const workDir = path.join(outDir, "work");
  mkdirSync(workDir, { recursive: true });
  const baseCtx = { hostRoot, hostSource: hostTry.source, locations, commit: hostCommitOf(hostRoot), outDir, workDir };
  const result = args.deleteMapId !== undefined ? await runDeleteMap(args, baseCtx) : await runCreateFlow(args, baseCtx);
  const evidenceFile = writeJsonFile(path.join(outDir, result.evidence.mode === "delete" ? "map-delete-evidence.json" : "map-evidence.json"), result.evidence);
  result.evidence.evidencePath = relPath(cwd, evidenceFile);
  if (args.record) {
    const recordDir = path.resolve(args.record);
    const recordFile = path.join(recordDir, result.evidence.mode === "delete" ? "L1-MAP-DELETE-EVIDENCE.json" : "L1-MAP-EVIDENCE.json");
    result.evidence.recordPath = relPath(cwd, recordFile);
    const portable = makePortableEvidence(result.evidence, { hostRoot, cwd, saveLevelDir: locations.saveLevelDir });
    writeJsonFile(recordFile, portable);
  }
  if (compileReport) {
    const compileCheck = checkCompileContract(compileReport);
    result.evidence.checks.push(...compileCheck.checks);
    result.evidence.compile = {
      source: relPath(cwd, path.resolve(args.compileEvidence)),
      requested: Boolean(compileReport.compile && compileReport.compile.requested === true),
      exitCode: Number.isInteger(compileReport.exitCode) ? compileReport.exitCode : null,
      validated: compileReport.compile && compileReport.compile.validated ? compileReport.compile.validated : null,
      ok: compileCheck.ok,
    };
  } else {
    result.evidence.compile = {
      requested: false,
      skipped: true,
      reason: "E_COMPILE_FAKE_GREEN 由 F1c（build --compile exit 1）覆盖；可传 --compile-evidence <build-report.json> 复跑判据",
    };
  }
  result.evidence.ok = evaluateChecks(result.evidence.checks).ok;
  result.exitCode = result.evidence.ok ? 0 : 1;
  const lines = printRun(result, args);
  lines.push("  证据=" + relPath(cwd, evidenceFile) + (args.record ? "；入库=" + relPath(cwd, path.resolve(args.record)) : ""));
  if (!quiet) {
    if (args.json) console.log(JSON.stringify(result.evidence, null, 2));
    else console.log(lines.join("\n"));
  }
  return { exitCode: result.exitCode, evidence: result.evidence, lines };
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  runVerifyMap({ argv: process.argv.slice(2) }).then(
    (result) => process.exit(result.exitCode),
    (error) => {
      const message = error && error.message ? error.message : String(error);
      process.stderr.write("verify-map: " + message + "\n");
      process.exit(error instanceof HostToolError ? 2 : 1);
    },
  );
}
