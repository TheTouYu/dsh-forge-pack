#!/usr/bin/env node
// tools/snapshot-check.mjs — 快照确定性门禁模板（零依赖、无网络、无运行时依赖）。
// 契约：读 project/snapshots.json，跑「all 两遍 + 每个场景单跑」，sha256 比对：
//   1) all 两遍之间：逐场景字节一致 + 非 ignore 产物集合/内容一致（抓非确定性）；
//   2) 单场景单跑 == all：抓前序场景的存档/时序污染（单跑≠all 是真实出现过的 P1）。
// 增量缓存（v0.7.1）：构建指纹 = 配置内容 + inputs 文件内容 + 工具自身版本 + 运行环境；
//   指纹一致且缓存产物 sha256 全部匹配时跳过全部命令（cached:true），缓存写
//   outDir/.snapshot-check/cache.json。缓存损坏/版本不符/产物被篡改/指纹变化 → 回退全量，
//   --force 强制全量；全量失败会清掉旧缓存，避免下一轮用旧缓存假绿。
// 配置（project/snapshots.json）：
//   { schemaVersion, cmd（含 {scenario} 与 {outDir}）, allCmd（含 {outDir}）, outDir,
//     scenarios[], fileTemplate（默认 {scenario}.png）, ignore[],
//     inputs[]（可选，参与构建指纹的文件 glob） }
// 用法:
//   node tools/snapshot-check.mjs [--config project/snapshots.json] [--json] [--dry-run] [--force] [--help]
// 退出码: 0 通过；1 配置/命令/一致性失败（中文可定位错误）。
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const HELP = [
  'snapshot-check — 快照确定性门禁模板（零依赖、无网络、增量缓存）',
  '',
  '用法: node tools/snapshot-check.mjs [选项]',
  '',
  '选项:',
  '  --config <path>  快照配置（默认 project/snapshots.json）',
  '  --json           输出稳定 JSON 结构（便于 CI / 测试）',
  '  --dry-run        只校验配置并打印将要执行的命令，不真正跑快照（会读缓存提示预计命中）',
  '  --force          忽略构建指纹缓存，强制全量运行并刷新缓存',
  '  --help           显示本帮助',
  '',
  '检查内容:',
  '  1) all 命令跑两遍，逐场景 sha256 必须一致（快照必须确定性）；',
  '  2) all 两遍的产物文件集合与非 ignore 文件内容必须一致；',
  '  3) 每个场景单跑一次，产物 sha256 必须等于 all 里的同名产物（防存档/时序污染）。',
  '',
  '增量缓存:',
  '  构建指纹 = 配置内容 + inputs 文件内容 + 工具自身版本 + Node/平台；指纹一致且缓存产物',
  '  sha256 全部匹配时跳过全部命令（--json 输出 cached:true / commandCount:0）。',
  '  缓存写 outDir/.snapshot-check/cache.json；损坏/版本不符/产物被篡改/指纹变化自动回退全量。',
  '  删掉缓存文件或加 --force 即可强制全量；缓存只跳过重复渲染，不降低确定性门禁强度。',
  '',
  '配置字段:',
  '  schemaVersion  必须为 1',
  '  cmd            单场景命令模板，必须含 {scenario} 与 {outDir}',
  '  allCmd         全量命令模板，必须含 {outDir}（跑两遍）',
  '  outDir         快照输出目录（相对项目根）；本工具在其下用 .snapshot-check 隔离运行',
  '  scenarios[]    参加检查的场景名（也是 fileTemplate 里的 {scenario} 值）',
  '  fileTemplate   场景产物文件名模板（默认 {scenario}.png）',
  '  ignore[]       两遍 all 产物集合/内容比对时忽略的文件模式（如 meta.json / contact.png）',
  '  inputs[]       可选；参与构建指纹的文件 glob（默认 src/**、tools/**、public/**、assets/**、project/assets/**、package.json）',
  '',
  '示例: node tools/snapshot-check.mjs --config project/snapshots.json --json',
  '退出码: 0 通过；1 失败（中文说明失败场景与证据目录）。',
].join('\n');

const COMMAND_TIMEOUT_MS = 180 * 1000;
const MAX_BUFFER = 32 * 1024 * 1024;
const TAIL_LINES = 20;
const TAIL_CHARS = 4000;
const SCENARIO_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const DEFAULT_CONFIG = 'project/snapshots.json';
const CACHE_VERSION = 1;
const CACHE_FILE = 'cache.json';
const CACHE_TOOL = 'snapshot-check';
const DEFAULT_INPUTS = ['src/**', 'tools/**', 'public/**', 'assets/**', 'project/assets/**', 'package.json'];
const SKIP_DIRS = new Set(['.git', 'node_modules']);
const TOOL_FILE = fileURLToPath(import.meta.url);

class CliError extends Error {}

function fail(message) {
  throw new CliError(message);
}

function parseArgs(argv) {
  const out = { config: DEFAULT_CONFIG, json: false, dryRun: false, force: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') { out.help = true; continue; }
    if (arg === '--json') { out.json = true; continue; }
    if (arg === '--dry-run') { out.dryRun = true; continue; }
    if (arg === '--force') { out.force = true; continue; }
    if (arg === '--config') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) fail('--config 需要一个配置文件路径（默认 ' + DEFAULT_CONFIG + '）');
      out.config = value;
      i += 1;
      continue;
    }
    if (arg.startsWith('-')) fail('未知选项：' + arg + '（用 --help 查看用法）');
    fail('多余的参数：' + arg + '（snapshot-check 不需要位置参数）');
  }
  return out;
}

function quoteArg(value) {
  if (/^[A-Za-z0-9_./:@%+,=-]+$/.test(value)) return value;
  return '"' + value.replace(/([\\"$`])/g, '\\$1') + '"';
}

function tailText(text) {
  const raw = typeof text === 'string' ? text : '';
  if (!raw.trim()) return '(无输出)';
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const tail = lines.slice(-TAIL_LINES).join('\n').trim();
  return tail.length > TAIL_CHARS ? '…' + tail.slice(-TAIL_CHARS) : tail;
}

function runCommand(command, label) {
  const started = Date.now();
  const result = spawnSync(command, {
    shell: true,
    cwd: process.cwd(),
    encoding: 'utf8',
    timeout: COMMAND_TIMEOUT_MS,
    maxBuffer: MAX_BUFFER,
    env: process.env,
  });
  const record = {
    label,
    command,
    ms: Date.now() - started,
    ok: false,
    exitCode: null,
    timeout: false,
    stdoutTail: tailText(result.stdout),
    stderrTail: tailText(result.stderr),
  };
  if (result.error) {
    record.timeout = result.error.code === 'ETIMEDOUT';
    record.error = record.timeout
      ? '命令超时（' + COMMAND_TIMEOUT_MS + 'ms）'
      : '命令启动失败：' + (result.error.message || String(result.error));
    return record;
  }
  record.exitCode = result.status;
  record.ok = result.status === 0;
  if (!record.ok) record.error = '命令退出码 ' + String(result.status);
  return record;
}

function globToRegExp(pattern) {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  const withDoubleStar = escaped.replace(/\*\*/g, '\u0000');
  const expanded = withDoubleStar
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .split('\u0000').join('.*');
  return new RegExp('^' + expanded + '$');
}

function safeScenarioList(raw) {
  if (!Array.isArray(raw) || raw.length === 0) {
    fail('project/snapshots.json 的 scenarios 必须是非空数组（如 ["menu","levels","game-start"]）');
  }
  const scenarios = [];
  for (const value of raw) {
    if (typeof value !== 'string' || !SCENARIO_PATTERN.test(value)) {
      fail('scenarios 里有非法场景名：' + JSON.stringify(value) + '（只允许字母/数字/._-，且不以符号开头）');
    }
    if (value === 'all') fail('scenarios 不能包含 "all"（all 是 allCmd 保留名；请列出具体场景）');
    if (scenarios.includes(value)) fail('scenarios 里有重复场景：' + value);
    scenarios.push(value);
  }
  return scenarios;
}

function loadConfig(configPath) {
  const file = resolve(configPath);
  if (!existsSync(file)) {
    fail('缺少快照配置：' + configPath + '\n提示：从 game-forge 的 templates/game/project/snapshots.json 复制一份，再改 cmd / allCmd / scenarios。');
  }
  let raw;
  try {
    raw = readFileSync(file, 'utf8');
  } catch (error) {
    fail('读取快照配置失败：' + configPath + '（' + (error && error.message ? error.message : error) + '）');
  }
  let data;
  try {
    data = JSON.parse(raw);
  } catch (error) {
    fail('快照配置不是合法 JSON：' + configPath + '（' + (error && error.message ? error.message : error) + '）');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    fail('快照配置顶层必须是 JSON 对象：' + configPath);
  }
  if (data.schemaVersion !== 1) {
    fail('快照配置 schemaVersion 必须为 1（当前：' + JSON.stringify(data.schemaVersion) + '）：' + configPath);
  }
  if (typeof data.cmd !== 'string' || !data.cmd.trim()) {
    fail('快照配置缺少 cmd（单场景命令模板）：' + configPath);
  }
  if (!data.cmd.includes('{scenario}')) {
    fail('快照配置 cmd 必须包含 {scenario} 占位符（如 "node tools/snapshot.mjs --scenario {scenario} --out {outDir}"）：' + configPath);
  }
  if (!data.cmd.includes('{outDir}')) {
    fail('快照配置 cmd 必须包含 {outDir} 占位符，用于隔离每次运行输出：' + configPath);
  }
  if (typeof data.allCmd !== 'string' || !data.allCmd.trim()) {
    fail('快照配置缺少 allCmd（全量命令模板）：' + configPath);
  }
  if (!data.allCmd.includes('{outDir}')) {
    fail('快照配置 allCmd 必须包含 {outDir} 占位符，用于隔离两遍 all 的输出：' + configPath);
  }
  if (typeof data.outDir !== 'string' || !data.outDir.trim()) {
    fail('快照配置缺少 outDir（快照输出目录，如 "shots"）：' + configPath);
  }
  const scenarios = safeScenarioList(data.scenarios);
  const fileTemplate = data.fileTemplate === undefined ? '{scenario}.png' : data.fileTemplate;
  if (typeof fileTemplate !== 'string' || !fileTemplate.trim() || !fileTemplate.includes('{scenario}')) {
    fail('快照配置 fileTemplate 必须是包含 {scenario} 的字符串（默认 {scenario}.png）：' + configPath);
  }
  const templateSample = fileTemplate.replaceAll('{scenario}', scenarios[0]);
  if (isAbsolute(templateSample) || templateSample.split(/[\\/]/).includes('..')) {
    fail('快照配置 fileTemplate 只能写运行目录内的相对路径（当前：' + fileTemplate + '）：' + configPath);
  }
  const ignore = data.ignore === undefined ? [] : data.ignore;
  if (!Array.isArray(ignore) || ignore.some((item) => typeof item !== 'string' || !item.trim())) {
    fail('快照配置 ignore 必须是字符串数组（如 ["meta.json","contact.png"]）：' + configPath);
  }
  for (const pattern of ignore) {
    if (isAbsolute(pattern) || pattern.split(/[\\/]/).includes('..')) {
      fail('快照配置 ignore 只允许相对运行目录的模式（当前：' + pattern + '）：' + configPath);
    }
  }
  const inputs = data.inputs === undefined ? DEFAULT_INPUTS.slice() : data.inputs;
  if (!Array.isArray(inputs) || inputs.length === 0 || inputs.some((item) => typeof item !== 'string' || !item.trim())) {
    fail('快照配置 inputs 必须是非空字符串数组（参与构建指纹的文件 glob，如 ["src/**","tools/**","package.json"]）：' + configPath);
  }
  for (const pattern of inputs) {
    if (isAbsolute(pattern) || pattern.split(/[\\/]/).includes('..')) {
      fail('快照配置 inputs 只允许项目内的相对 glob（当前：' + pattern + '）：' + configPath);
    }
  }
  return {
    file,
    displayPath: configPath,
    schemaVersion: 1,
    cmd: data.cmd.trim(),
    allCmd: data.allCmd.trim(),
    outDir: data.outDir.trim(),
    scenarios,
    fileTemplate,
    ignore,
    ignoreRegs: ignore.map(globToRegExp),
    inputs: inputs.map((pattern) => pattern.trim()),
    rawHash: createHash('sha256').update(raw).digest('hex'),
  };
}

function expandCommand(template, scenario, outDirAbs) {
  let command = template.replaceAll('{outDir}', quoteArg(outDirAbs));
  if (scenario !== null) command = command.replaceAll('{scenario}', scenario);
  return command;
}

function listFiles(baseDir) {
  const files = [];
  function walk(dir, prefix) {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      return;
    }
    for (const entry of entries) {
      const rel = prefix ? prefix + '/' + entry.name : entry.name;
      if (entry.isDirectory()) walk(join(dir, entry.name), rel);
      else if (entry.isFile()) files.push(rel);
    }
  }
  walk(baseDir, '');
  return files.sort();
}

function sha256File(file) {
  const hash = createHash('sha256');
  hash.update(readFileSync(file));
  return hash.digest('hex');
}

function shortHash(hash) {
  return typeof hash === 'string' ? hash.slice(0, 12) : '-';
}

function hashText(text) {
  return createHash('sha256').update(text).digest('hex');
}

// inputs 文件收集：按 glob 匹配项目根下的文件（跳过 .git/node_modules 与输出目录），返回 rel → abs。
function listInputFiles(patterns, rootDir, pruneDirs) {
  const regs = patterns.map(globToRegExp);
  const pruned = new Set(pruneDirs.map((dir) => resolve(dir)));
  const matched = new Map();
  function walk(dir, prefix) {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      return;
    }
    for (const entry of entries) {
      const abs = join(dir, entry.name);
      const rel = prefix ? prefix + '/' + entry.name : entry.name;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        if (pruned.has(resolve(abs))) continue;
        walk(abs, rel);
        continue;
      }
      if (!entry.isFile()) continue;
      if (!regs.some((reg) => reg.test(rel))) continue;
      matched.set(rel, abs);
    }
  }
  walk(rootDir, '');
  return matched;
}

// 构建指纹：配置内容 + inputs 文件内容 + 工具自身 + 运行环境；缓存不掩盖 config/inputs 变更。
function computeFingerprint(config, rootDir, workDir) {
  const rootAbs = resolve(rootDir);
  const outDirAbs = resolve(rootAbs, config.outDir);
  const pruneDirs = [];
  if (outDirAbs !== rootAbs) pruneDirs.push(outDirAbs);
  if (!pruneDirs.includes(resolve(workDir))) pruneDirs.push(resolve(workDir));
  const files = listInputFiles(config.inputs, rootAbs, pruneDirs);
  const entries = [];
  for (const [rel, abs] of files) entries.push([rel, sha256File(abs)]);
  entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const payload = {
    cacheVersion: CACHE_VERSION,
    tool: CACHE_TOOL,
    toolSha256: sha256File(TOOL_FILE),
    node: process.version,
    platform: process.platform + '/' + process.arch,
    config: config.rawHash,
    inputs: entries,
  };
  return { fingerprint: hashText(JSON.stringify(payload)), fileCount: entries.length, patterns: config.inputs };
}

function cacheFilePath(workDir) {
  return join(workDir, CACHE_FILE);
}

function invalidCache(reason, file) {
  return { hit: false, state: 'invalid', reason, file, data: null, scenarioHashes: new Map() };
}

// 判断缓存是否可安全命中：版本/指纹/场景哈希/证据产物 sha256 全部一致才算命中。
function inspectCache(config, workDir, fingerprint) {
  const file = cacheFilePath(workDir);
  if (!existsSync(file)) {
    return { hit: false, state: 'miss', reason: '无缓存（首次运行）', file, data: null, scenarioHashes: new Map() };
  }
  let data;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    return invalidCache('缓存损坏（不是合法 JSON）', file);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return invalidCache('缓存损坏（顶层不是对象）', file);
  if (data.cacheVersion !== CACHE_VERSION) {
    return invalidCache('缓存版本不符（' + JSON.stringify(data.cacheVersion) + ' ≠ v' + CACHE_VERSION + '）', file);
  }
  if (data.tool !== CACHE_TOOL) return invalidCache('缓存工具标识不符', file);
  if (typeof data.fingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(data.fingerprint)) {
    return invalidCache('缓存缺少合法指纹', file);
  }
  if (data.fingerprint !== fingerprint) {
    return { hit: false, state: 'stale', reason: '构建指纹变化（config 或 inputs 有更新）', file, data, scenarioHashes: new Map() };
  }
  if (!Array.isArray(data.scenarios) || data.scenarios.length !== config.scenarios.length) {
    return invalidCache('缓存场景表缺失或数量不符', file);
  }
  const hashes = new Map();
  for (const row of data.scenarios) {
    if (!row || typeof row.name !== 'string' || typeof row.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(row.sha256)) {
      return invalidCache('缓存场景哈希损坏', file);
    }
    hashes.set(row.name, row.sha256);
  }
  for (const scenario of config.scenarios) {
    if (!hashes.has(scenario)) return invalidCache('缓存缺少场景：' + scenario, file);
    const rel = config.fileTemplate.replaceAll('{scenario}', scenario);
    const expected = hashes.get(scenario);
    for (const runId of ['all-1', 'all-2', 'single-' + scenario]) {
      const artifact = join(workDir, runId, rel);
      if (!existsSync(artifact)) return invalidCache('缓存产物缺失（' + runId + '/' + rel + '）', file);
      if (sha256File(artifact) !== expected) return invalidCache('缓存产物被篡改或损坏（' + runId + '/' + rel + '）', file);
    }
  }
  return { hit: true, state: 'hit', reason: '构建指纹一致且产物 sha256 全部匹配', file, data, scenarioHashes: hashes };
}

function scenarioRowsFromCache(config, cache) {
  return config.scenarios.map((name) => {
    const hash = cache.scenarioHashes.get(name);
    return {
      name,
      all1Hash: hash,
      all2Hash: hash,
      singleHash: hash,
      allStable: true,
      singleMatchesAll: true,
      detail: '缓存命中（未重跑）',
    };
  });
}

function writeCache(config, workDir, fingerprint, fingerprintInfo, evaluation, durationMs) {
  if (!evaluation.rows.every((row) => typeof row.all1Hash === 'string')) return null;
  mkdirSync(workDir, { recursive: true });
  const data = {
    cacheVersion: CACHE_VERSION,
    tool: CACHE_TOOL,
    fingerprint,
    generatedAt: new Date().toISOString(),
    commandCount: config.scenarios.length + 2,
    coldDurationMs: durationMs,
    inputs: { patterns: fingerprintInfo.patterns, files: fingerprintInfo.fileCount },
    config: { file: config.displayPath },
    scenarios: evaluation.rows.map((row) => ({ name: row.name, sha256: row.all1Hash })),
  };
  const file = cacheFilePath(workDir);
  writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
  return { file, data };
}

function expectedArtifact(runDir, config, scenario) {
  const rel = config.fileTemplate.replaceAll('{scenario}', scenario);
  const abs = resolve(runDir, rel);
  if (abs !== runDir && !abs.startsWith(runDir + sep)) {
    fail('fileTemplate 解析后越出运行目录：' + rel + '（运行目录：' + runDir + '）');
  }
  return { rel, abs };
}

function evaluate(plan, config) {
  const failures = [];
  const failuresFromRun = [];
  for (const item of plan) {
    if (item.run && !item.run.ok) {
      failuresFromRun.push({
        kind: 'command',
        scenario: item.scenario,
        message: '命令失败：' + item.label + '（' + (item.run.error || '退出码 ' + String(item.run.exitCode)) + '）',
        command: item.command,
        stdoutTail: item.run.stdoutTail,
        stderrTail: item.run.stderrTail,
      });
    }
  }
  failures.push(...failuresFromRun);

  const all1 = plan.find((item) => item.id === 'all-1');
  const all2 = plan.find((item) => item.id === 'all-2');
  const rows = config.scenarios.map((name) => ({
    name,
    all1Hash: null,
    all2Hash: null,
    singleHash: null,
    allStable: null,
    singleMatchesAll: null,
    detail: '',
  }));
  const rowOf = (name) => rows.find((row) => row.name === name);
  const okAll = all1.run && all1.run.ok && all2.run && all2.run.ok;

  if (okAll) {
    // 1) 两次 all 的产物集合与非 ignore 文件内容必须一致（抓非确定性产物，如带时间戳的 meta.json）
    const isIgnored = (rel) => config.ignoreRegs.some((re) => re.test(rel));
    const list1 = listFiles(all1.dir).filter((rel) => !isIgnored(rel));
    const list2 = listFiles(all2.dir).filter((rel) => !isIgnored(rel));
    const set1 = new Set(list1);
    const set2 = new Set(list2);
    const onlyFirst = list1.filter((rel) => !set2.has(rel));
    const onlySecond = list2.filter((rel) => !set1.has(rel));
    if (onlyFirst.length || onlySecond.length) {
      const parts = [];
      if (onlyFirst.length) parts.push('仅第 1 遍有：' + onlyFirst.slice(0, 8).join('、') + (onlyFirst.length > 8 ? ' …等 ' + onlyFirst.length + ' 个' : ''));
      if (onlySecond.length) parts.push('仅第 2 遍有：' + onlySecond.slice(0, 8).join('、') + (onlySecond.length > 8 ? ' …等 ' + onlySecond.length + ' 个' : ''));
      failures.push({
        kind: 'artifact-set',
        scenario: null,
        message: '两次 all 的产物文件集合不一致（可用 ignore 排除时间戳类产物）。' + parts.join('；'),
        command: all2.command,
        stdoutTail: all2.run.stdoutTail,
        stderrTail: all2.run.stderrTail,
      });
    }
    const contentMismatch = [];
    for (const rel of list1) {
      if (!set2.has(rel)) continue;
      const first = sha256File(join(all1.dir, rel));
      const second = sha256File(join(all2.dir, rel));
      if (first !== second) contentMismatch.push(rel + '（' + shortHash(first) + ' ≠ ' + shortHash(second) + '）');
    }
    if (contentMismatch.length) {
      failures.push({
        kind: 'nondeterministic-artifact',
        scenario: null,
        message: '两次 all 的文件内容不一致（' + contentMismatch.length + ' 个；可用 ignore 排除时间戳类产物）：'
          + contentMismatch.slice(0, 8).join('、') + (contentMismatch.length > 8 ? ' …等' : ''),
        command: all2.command,
        stdoutTail: all2.run.stdoutTail,
        stderrTail: all2.run.stderrTail,
      });
    }

    // 2) 逐场景：all 两遍一致 + 单跑 == all
    for (const scenario of config.scenarios) {
      const row = rowOf(scenario);
      const a1 = expectedArtifact(all1.dir, config, scenario);
      const a2 = expectedArtifact(all2.dir, config, scenario);
      const missing = [];
      if (!existsSync(a1.abs)) missing.push('all 第 1 遍');
      if (!existsSync(a2.abs)) missing.push('all 第 2 遍');
      if (missing.length) {
        row.detail = '缺少产物：' + a1.rel;
        failures.push({
          kind: 'missing-artifact',
          scenario,
          message: '缺少场景产物：' + scenario + ' → ' + a1.rel + '（' + missing.join('、') + '缺少）。'
            + '检查 allCmd 是否真的输出 fileTemplate 指定的文件。',
          command: all1.command,
          stdoutTail: all1.run.stdoutTail,
          stderrTail: all1.run.stderrTail,
        });
        continue;
      }
      row.all1Hash = sha256File(a1.abs);
      row.all2Hash = sha256File(a2.abs);
      row.allStable = row.all1Hash === row.all2Hash;
      if (!row.allStable) {
        row.detail = 'all 两遍不一致';
        failures.push({
          kind: 'nondeterministic',
          scenario,
          message: '非确定性：' + scenario + ' 的 all 两遍 sha256 不一致（' + shortHash(row.all1Hash) + ' ≠ ' + shortHash(row.all2Hash) + '）。'
            + '固定 seed / deviceId / 时间来源后重跑。',
          command: all2.command,
          stdoutTail: all2.run.stdoutTail,
          stderrTail: all2.run.stderrTail,
        });
      }
      const single = plan.find((item) => item.id === 'single-' + scenario);
      if (!single || !single.run || !single.run.ok) {
        row.singleMatchesAll = null;
        if (!row.detail) row.detail = '单跑未执行（命令失败）';
        continue;
      }
      const singleArtifact = expectedArtifact(single.dir, config, scenario);
      if (!existsSync(singleArtifact.abs)) {
        row.singleMatchesAll = false;
        row.detail = '单跑缺少产物';
        failures.push({
          kind: 'missing-artifact',
          scenario,
          message: '单跑缺少场景产物：' + scenario + ' → ' + singleArtifact.rel + '（命令退出码 0 但没有产物）。',
          command: single.command,
          stdoutTail: single.run.stdoutTail,
          stderrTail: single.run.stderrTail,
        });
        continue;
      }
      row.singleHash = sha256File(singleArtifact.abs);
      row.singleMatchesAll = row.singleHash === row.all1Hash;
      if (!row.singleMatchesAll) {
        row.detail = '单跑 ≠ all';
        failures.push({
          kind: 'polluted',
          scenario,
          message: '单场景被污染：' + scenario + ' 单跑 ≠ all（单跑 ' + shortHash(row.singleHash) + ' vs all ' + shortHash(row.all1Hash) + '）。'
            + '疑似前序场景的存档/时序污染：每个场景必须先重置存档再截图（见 docs/ITERATION.md 快照确定性三规则）。',
          command: single.command,
          stdoutTail: single.run.stdoutTail,
          stderrTail: single.run.stderrTail,
        });
      }
    }
  } else {
    for (const row of rows) {
      if (!all1.run || !all1.run.ok) row.detail = 'all 第 1 遍失败，未比对';
      else if (!all2.run || !all2.run.ok) row.detail = 'all 第 2 遍失败，未比对';
    }
  }

  return { failures, rows };
}

function cacheStateText(meta) {
  if (meta.cached) return '缓存命中';
  const cache = meta.cache || {};
  if (cache.state === 'forced') return '--force 强制全量';
  if (cache.state === 'miss') return '未命中（首次运行）';
  if (cache.state === 'stale') return '未命中（构建指纹变化，自动全量）';
  if (cache.state === 'invalid') return '未命中（' + (cache.reason || '缓存不可用') + '，自动全量）';
  if (cache.state === 'disabled') return '不可用（' + (cache.reason || '指纹计算失败') + '）';
  return '未命中';
}

function printReport(config, plan, evaluation, workDir, options, meta) {
  const lines = [];
  lines.push('快照确定性检查 · ' + config.displayPath);
  lines.push('  场景 ' + config.scenarios.length + ' 个：' + config.scenarios.join('、'));
  lines.push('  outDir：' + resolve(config.outDir) + ' · 证据目录：' + workDir);
  if (meta.fingerprint) {
    lines.push('  构建指纹：' + shortHash(meta.fingerprint) + '（inputs ' + meta.inputFiles + ' 个文件）· ' + cacheStateText(meta));
  } else {
    lines.push('  构建指纹：不可用 · 本次全量运行且不写缓存');
  }
  if (options.dryRun) {
    lines.push('');
    lines.push('--dry-run：只校验配置，以下命令未执行：');
    for (const item of plan) lines.push('  [' + item.id + '] ' + item.command);
    lines.push('');
    lines.push('配置校验通过（' + plan.length + ' 次执行：all ×2 + 单跑 ×' + config.scenarios.length + '）。');
    if (meta.cache.hit && !options.force) {
      lines.push('增量缓存：指纹一致且产物 sha256 全部匹配，正式运行将跳过全部命令（--force 可强制全量）。');
    }
    return lines.join('\n');
  }
  if (meta.warnings.length > 0) {
    lines.push('');
    for (const warning of meta.warnings) lines.push('  警告：' + warning);
  }
  lines.push('');
  if (meta.cached) {
    const data = meta.cache.data || {};
    const coldMs = typeof meta.cache.coldDurationMs === 'number' ? meta.cache.coldDurationMs : null;
    const coldCmd = typeof data.commandCount === 'number' ? data.commandCount : plan.length;
    lines.push('  [缓存命中] 指纹 ' + shortHash(meta.fingerprint) + ' · 缓存生成于 ' + (meta.cache.generatedAt || data.generatedAt || '未知')
      + (coldMs === null ? '' : ' · 上次冷跑 ' + coldMs + 'ms/' + coldCmd + ' 条命令')
      + ' · 本次跳过 ' + plan.length + ' 条命令（--force 可强制全量）');
    lines.push('  跳过命令（未执行）：');
    for (const item of plan) lines.push('    [' + item.id + '] ' + item.command);
  } else {
    for (const item of plan) {
      const run = item.run;
      const state = !run ? '未执行' : run.ok ? '通过（' + run.ms + 'ms）' : '失败（' + (run.error || '退出码 ' + String(run.exitCode)) + '）';
      lines.push('  [' + item.label + '] ' + state);
    }
  }
  lines.push('');
  lines.push('场景            all 两遍    单跑==all   说明');
  for (const row of evaluation.rows) {
    const stable = row.allStable === null ? '—' : row.allStable ? '一致' : '不一致';
    const single = row.singleMatchesAll === null ? '—' : row.singleMatchesAll ? '一致' : '不一致';
    lines.push('  ' + row.name.padEnd(14) + stable.padEnd(10) + single.padEnd(10) + (row.detail || ''));
  }
  lines.push('');
  if (evaluation.failures.length > 0) {
    lines.push('失败（' + evaluation.failures.length + ' 项）：');
    evaluation.failures.forEach((failure, index) => {
      lines.push('  ' + (index + 1) + '. [' + failure.kind + '] ' + failure.message);
      if (failure.command) lines.push('     命令：' + failure.command);
      if (failure.stdoutTail && failure.stdoutTail !== '(无输出)') lines.push('     stdout 尾部：\n' + indent(failure.stdoutTail, 7));
      if (failure.stderrTail && failure.stderrTail !== '(无输出)') lines.push('     stderr 尾部：\n' + indent(failure.stderrTail, 7));
    });
    lines.push('');
    lines.push('快照确定性检查失败：' + evaluation.failures.length + ' 项（证据目录：' + workDir + '）');
  } else {
    lines.push('快照确定性检查通过：' + config.scenarios.length + ' 场景 ×（all 两遍 + 单跑）sha256 全部一致。');
    if (meta.cached) {
      lines.push('  缓存命中：本次未执行任何渲染命令 · 本次耗时 ' + meta.durationMs + 'ms。');
    } else if (meta.cache.written) {
      lines.push('  缓存已写入：' + meta.cache.writtenFile + '（下次同指纹将跳过 ' + plan.length + ' 条命令；--force 可强制全量）');
    }
  }
  return lines.join('\n');
}

function indent(text, spaces) {
  const pad = ' '.repeat(spaces);
  return text.split('\n').map((line) => pad + line).join('\n');
}

function main(argv) {
  const wantsJson = argv.includes('--json');
  const startedAt = Date.now();
  try {
    const options = parseArgs(argv);
    if (options.help) {
      console.log(HELP);
      return 0;
    }
    const config = loadConfig(options.config);
    const outDirAbs = resolve(config.outDir);
    const workDir = join(outDirAbs, '.snapshot-check');
    const cacheFile = cacheFilePath(workDir);
    const plan = [];
    plan.push({
      id: 'all-1',
      kind: 'all',
      scenario: null,
      label: 'all 第 1 遍',
      dir: join(workDir, 'all-1'),
      command: expandCommand(config.allCmd, null, join(workDir, 'all-1')),
    });
    plan.push({
      id: 'all-2',
      kind: 'all',
      scenario: null,
      label: 'all 第 2 遍',
      dir: join(workDir, 'all-2'),
      command: expandCommand(config.allCmd, null, join(workDir, 'all-2')),
    });
    for (const scenario of config.scenarios) {
      plan.push({
        id: 'single-' + scenario,
        kind: 'single',
        scenario,
        label: '单跑 ' + scenario,
        dir: join(workDir, 'single-' + scenario),
        command: expandCommand(config.cmd, scenario, join(workDir, 'single-' + scenario)),
      });
    }

    const warnings = [];
    let fingerprintInfo = null;
    try {
      fingerprintInfo = computeFingerprint(config, process.cwd(), workDir);
    } catch (error) {
      const reason = (error && error.message) || String(error);
      warnings.push('无法计算构建指纹：' + reason + '（本次全量运行且不写缓存）');
    }
    if (fingerprintInfo && fingerprintInfo.fileCount === 0) {
      warnings.push('构建指纹未匹配到任何 inputs 文件（patterns：' + config.inputs.join('、')
        + '）；请确认 inputs 是否写对，否则源码变更可能不会让缓存失效');
    }
    const fingerprint = fingerprintInfo ? fingerprintInfo.fingerprint : null;
    let cacheInfo = {
      hit: false,
      state: fingerprint ? 'miss' : 'disabled',
      reason: fingerprint ? '无缓存（首次运行）' : '构建指纹不可用',
      file: cacheFile,
      data: null,
      scenarioHashes: new Map(),
    };
    if (fingerprint) {
      try {
        cacheInfo = inspectCache(config, workDir, fingerprint);
      } catch (error) {
        cacheInfo = {
          hit: false,
          state: 'invalid',
          reason: '读取缓存失败：' + ((error && error.message) || error),
          file: cacheFile,
          data: null,
          scenarioHashes: new Map(),
        };
      }
    }
    const cacheHit = !options.force && !options.dryRun && cacheInfo.hit;
    if (!options.dryRun && !options.force && cacheInfo.state === 'invalid') {
      warnings.push('缓存不可用：' + cacheInfo.reason + '；已回退全量运行（不会假绿）');
    }
    if (!options.dryRun && options.force) {
      warnings.push('--force：强制全量运行' + (cacheInfo.hit ? '（忽略已命中的缓存）' : ''));
    }

    let evaluation;
    let durationMs = 0;
    if (options.dryRun) {
      evaluation = { failures: [], rows: [] };
      durationMs = Date.now() - startedAt;
    } else if (cacheHit) {
      evaluation = { failures: [], rows: scenarioRowsFromCache(config, cacheInfo) };
      durationMs = Date.now() - startedAt;
    } else {
      try {
        rmSync(workDir, { recursive: true, force: true });
        mkdirSync(workDir, { recursive: true });
      } catch (error) {
        fail('准备证据目录失败：' + workDir + '（' + (error && error.message ? error.message : error) + '）');
      }
      for (const item of plan) {
        mkdirSync(item.dir, { recursive: true });
        item.run = runCommand(item.command, item.label);
      }
      evaluation = evaluate(plan, config);
      durationMs = Date.now() - startedAt;
      if (evaluation.failures.length === 0 && fingerprintInfo) {
        try {
          const written = writeCache(config, workDir, fingerprint, fingerprintInfo, evaluation, durationMs);
          if (written) {
            cacheInfo = { ...cacheInfo, written: true, writtenFile: written.file, generatedAt: written.data.generatedAt, coldDurationMs: durationMs };
          } else {
            warnings.push('缓存未写入：场景哈希不完整（不影响本次校验结果）');
          }
        } catch (error) {
          warnings.push('缓存写入失败：' + ((error && error.message) || error) + '（不影响本次校验结果）');
        }
      }
      if (options.force) cacheInfo = { ...cacheInfo, state: 'forced' };
    }
    if (cacheHit && cacheInfo.data) {
      cacheInfo = { ...cacheInfo, generatedAt: cacheInfo.data.generatedAt, coldDurationMs: cacheInfo.data.coldDurationMs };
    }
    const commandCount = options.dryRun || cacheHit ? 0 : plan.length;
    if (options.json) {
      const payload = {
        ok: evaluation.failures.length === 0,
        tool: 'snapshot-check',
        dryRun: !!options.dryRun,
        cached: cacheHit,
        fingerprint,
        commandCount,
        plannedCount: plan.length,
        durationMs,
        cache: {
          path: cacheFile,
          state: cacheInfo.state,
          reason: cacheInfo.reason,
          hit: cacheInfo.hit,
          wouldHit: options.dryRun ? (!options.force && cacheInfo.hit) : null,
          written: !!cacheInfo.written,
          generatedAt: cacheInfo.generatedAt || null,
          coldDurationMs: typeof cacheInfo.coldDurationMs === 'number' ? cacheInfo.coldDurationMs : null,
          inputFiles: fingerprintInfo ? fingerprintInfo.fileCount : null,
        },
        warnings,
        config: {
          file: config.displayPath,
          schemaVersion: config.schemaVersion,
          outDir: config.outDir,
          scenarios: config.scenarios,
          fileTemplate: config.fileTemplate,
          ignore: config.ignore,
          inputs: config.inputs,
        },
        workDir,
        planned: plan.map((item) => ({ id: item.id, kind: item.kind, scenario: item.scenario, dir: item.dir, command: item.command })),
        runs: plan.filter((item) => item.run).map((item) => ({
          id: item.id,
          kind: item.kind,
          scenario: item.scenario,
          ok: item.run.ok,
          exitCode: item.run.exitCode,
          ms: item.run.ms,
          timeout: item.run.timeout,
          error: item.run.error || null,
          command: item.command,
        })),
        scenarios: evaluation.rows.map((row) => ({
          name: row.name,
          allStable: row.allStable,
          singleMatchesAll: row.singleMatchesAll,
          all1Hash: row.all1Hash,
          all2Hash: row.all2Hash,
          singleHash: row.singleHash,
          detail: row.detail || null,
        })),
        failures: evaluation.failures,
      };
      console.log(JSON.stringify(payload, null, 2));
    } else {
      console.log(printReport(config, plan, evaluation, workDir, options, {
        cached: cacheHit,
        fingerprint,
        inputFiles: fingerprintInfo ? fingerprintInfo.fileCount : null,
        cache: cacheInfo,
        commandCount,
        durationMs,
        warnings,
      }));
    }
    if (options.dryRun) return 0;
    if (evaluation.failures.length > 0) return 1;
    return 0;
  } catch (error) {
    const message = error instanceof CliError ? error.message : ((error && error.message) || String(error));
    console.error('[snapshot-check] 错误：' + message);
    if (wantsJson) console.log(JSON.stringify({ ok: false, tool: 'snapshot-check', error: message }, null, 2));
    return 1;
  }
}

process.exit(main(process.argv.slice(2)));
