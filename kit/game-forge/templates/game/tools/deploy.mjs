#!/usr/bin/env node
// tools/deploy.mjs — 原子发布模板：构建到 .releases/v-<ts>-<short>/，原子切换 dist 符号链接，
// 清理旧版本，起 lan-server 校验 /__health，失败自动回滚。
//
// 用法:
//   node tools/deploy.mjs                 # 构建 + 原子切换 + 健康检查
//   node tools/deploy.mjs --dry-run       # 只构建预检，不切换
//   node tools/deploy.mjs --keep 3        # 保留最近 3 个版本（默认 2）
//   node tools/deploy.mjs --check         # 只检查当前发布状态
//   node tools/deploy.mjs --rollback --prev
//   node tools/deploy.mjs --rollback v-20261203-090612123-local
//
// 退出码: 0 成功；1 构建/切换/健康检查/回滚失败（中文说明）。
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync, unlinkSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SELF_DIR = dirname(fileURLToPath(import.meta.url));
const BUILD_TOOL = join(SELF_DIR, 'build.mjs');
const LAN_TOOL = join(SELF_DIR, 'lan-server.mjs');

const HELP = [
  'deploy — 原子发布模板（构建 → 原子 symlink 切换 → 清理旧版本 → 健康检查 → 失败回滚）',
  '',
  '用法: node tools/deploy.mjs [选项]',
  '',
  '选项:',
  '  --config <path>      部署配置（默认 tools/deploy.config.json）',
  '  --keep <n>           保留最近 n 个版本（默认读配置 keep，最少 1）',
  '  --dry-run            只跑构建预检，不切换 dist',
  '  --check              只检查当前发布状态（dist 符号链接/入口/版本数），不改动',
  '  --rollback <name>    切回指定版本目录名（可用前缀匹配）',
  '  --rollback --prev    切回上一版（当前 dist 之前的一个版本）',
  '  --prev               等价于 --rollback --prev',
  '  --no-health          跳过健康检查（不推荐；仅离线环境/调试）',
  '  --json               输出稳定 JSON 结构',
  '  --help               显示本帮助',
  '',
  '流程: 构建到 .releases/ → 用“临时 symlink + rename”原子切换 dist → 清理超出 keep 的旧版本',
  '      → 起 lan-server 校验 /__health → 失败自动切回上一版；保留版本可随时回滚。',
].join('\n');

class CliError extends Error {}

function fail(message) { throw new CliError(message); }

function requireNumber(raw, flag, options) {
  const settings = options || {};
  const value = Number(raw);
  if (raw === undefined || raw === null || raw === '' || !Number.isFinite(value)) {
    fail(flag + ' 需要一个数字（收到：' + JSON.stringify(raw === undefined ? null : raw) + '）');
  }
  if (settings.integer && !Number.isInteger(value)) fail(flag + ' 需要整数（收到：' + raw + '）');
  if (settings.min !== undefined && value < settings.min) fail(flag + ' 不能小于 ' + settings.min + '（收到：' + raw + '）');
  return value;
}

function parseArgs(argv) {
  const options = {
    config: 'tools/deploy.config.json',
    keep: null,
    dryRun: false,
    check: false,
    rollback: null,
    noHealth: false,
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') { options.help = true; continue; }
    if (arg === '--json') { options.json = true; continue; }
    if (arg === '--dry-run') { options.dryRun = true; continue; }
    if (arg === '--check') { options.check = true; continue; }
    if (arg === '--no-health') { options.noHealth = true; continue; }
    if (arg === '--prev') { options.rollback = '--prev'; continue; }
    if (arg === '--config') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) fail('--config 需要一个路径');
      options.config = value;
      i += 1;
      continue;
    }
    if (arg === '--keep') { options.keep = requireNumber(argv[i + 1], '--keep', { integer: true, min: 1 }); i += 1; continue; }
    if (arg === '--rollback') {
      const value = argv[i + 1];
      if (!value) fail('--rollback 需要一个版本名，或用 --rollback --prev 回滚上一版');
      options.rollback = value;
      i += 1;
      continue;
    }
    if (arg.startsWith('-')) fail('未知选项：' + arg + '（用 --help 查看用法）');
    fail('多余的参数：' + arg + '（deploy 不需要位置参数）');
  }
  if (options.check && options.rollback) fail('--check 与 --rollback 不能同时使用');
  if (options.dryRun && options.rollback) fail('--dry-run 与 --rollback 不能同时使用');
  return options;
}

function loadConfig(configPath) {
  const absolute = resolve(configPath);
  if (!existsSync(absolute)) {
    fail('找不到部署配置：' + absolute + '（默认 tools/deploy.config.json；可从模板复制）');
  }
  let config;
  try {
    config = JSON.parse(readFileSync(absolute, 'utf8'));
  } catch (error) {
    fail('部署配置不是合法 JSON：' + absolute + '（' + ((error && error.message) || error) + '）');
  }
  if (!config || typeof config !== 'object' || Array.isArray(config)) fail('部署配置顶层必须是 JSON 对象：' + absolute);
  const root = resolve(dirname(absolute), '..');
  return {
    config: Object.assign({
      dist: 'dist',
      releases: '.releases',
      keep: 2,
      entry: 'index.html',
      health: { enabled: true, path: '/__health', timeoutMs: 5000 },
    }, config, {
      dist: config.dist || 'dist',
      releases: config.releases || '.releases',
      keep: Number.isInteger(config.keep) && config.keep > 0 ? config.keep : 2,
      entry: config.entry || 'index.html',
      health: Object.assign({ enabled: true, path: '/__health', timeoutMs: 5000 }, config.health || {}),
    }),
    root,
    configPath: absolute,
  };
}

function distState(distPath) {
  try {
    const info = lstatSync(distPath);
    if (info.isSymbolicLink()) {
      const link = readlinkSync(distPath);
      return { type: 'symlink', target: resolve(dirname(distPath), link) };
    }
    if (info.isDirectory()) return { type: 'dir' };
    return { type: 'other' };
  } catch (error) {
    return { type: 'missing' };
  }
}

function listReleases(root, config) {
  const releasesDir = resolve(root, config.releases);
  let names = [];
  try {
    names = readdirSync(releasesDir).filter((name) => name.startsWith('v-') || name.startsWith('legacy-'));
  } catch (error) {
    return { releasesDir, names: [] };
  }
  names.sort();
  return { releasesDir, names };
}

function stampNow() {
  return new Date().toISOString().replace(/[:.]/g, '').replace('T', '-').slice(0, 19);
}

function atomicSwitch(root, distPath, targetDir) {
  const state = distState(distPath);
  const linkValue = relative(root, targetDir) || targetDir;
  if (state.type === 'dir') {
    // 首次迁移：真实目录挪进 releases 保留，再挂 symlink（毫秒级窗口）
    const releasesDir = join(root, '.releases');
    mkdirSync(releasesDir, { recursive: true });
    const legacy = join(releasesDir, 'legacy-' + stampNow());
    renameSync(distPath, legacy);
    try { symlinkSync(linkValue, distPath); } catch (error) { fail('首次迁移挂载符号链接失败：' + ((error && error.message) || error)); }
    return { legacy };
  }
  if (state.type === 'other') fail('dist 既不是目录也不是符号链接：' + distPath + '（请手动清理）');
  const tmpLink = join(root, '.dist.tmp-' + process.pid + '-' + Date.now());
  try { unlinkSync(tmpLink); } catch (error) { /* 不存在则忽略 */ }
  try { symlinkSync(linkValue, tmpLink); } catch (error) { fail('创建临时符号链接失败：' + ((error && error.message) || error)); }
  try { renameSync(tmpLink, distPath); } catch (error) {
    if (process.platform !== 'win32') {
      try { unlinkSync(tmpLink); } catch (cleanupError) { /* 忽略 */ }
      fail('原子切换 dist 失败：' + ((error && error.message) || error));
    }
    // Windows 的 MoveFileEx 不能把链接覆盖到已存在的目录链接上（EPERM）：
    // 退化为“删旧链接 → 改名”，代价是毫秒级空窗。
    try { unlinkSync(distPath); renameSync(tmpLink, distPath); } catch (retryError) {
      try { unlinkSync(tmpLink); } catch (cleanupError) { /* 忽略 */ }
      fail('原子切换 dist 失败：' + ((retryError && retryError.message) || retryError));
    }
  }
  return { legacy: null };
}

function pruneReleases(root, config, keep, protectedTargets) {
  const { releasesDir, names } = listReleases(root, config);
  const keepSet = new Set(protectedTargets.filter(Boolean).map((target) => resolve(target)));
  const keepCount = Math.max(1, keep);
  for (const name of names.slice(-keepCount)) keepSet.add(resolve(releasesDir, name));
  const removed = [];
  for (const name of names) {
    const absolute = resolve(releasesDir, name);
    if (keepSet.has(absolute)) continue;
    try { rmSync(absolute, { recursive: true, force: true }); removed.push(name); } catch (error) { /* 清理失败不阻塞发布 */ }
  }
  return { removed, kept: [...keepSet].map((target) => relative(root, target)) };
}

function runBuild(root, configPath, dryRun) {
  const args = [BUILD_TOOL, '--config', configPath, '--json'];
  if (dryRun) args.push('--dry-run');
  const result = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8' });
  if (result.error) fail('调用 build.mjs 失败：' + result.error.message);
  if (result.status !== 0) {
    fail('构建失败（exit ' + result.status + '）：' + (result.stderr.trim() || result.stdout.trim() || '无输出'));
  }
  let report;
  try { report = JSON.parse(result.stdout); } catch (error) { fail('build.mjs 输出不是合法 JSON：' + String(result.stdout).slice(0, 200)); }
  if (!report || report.ok !== true) fail('构建失败：' + ((report && report.error) || '未知错误'));
  return report;
}

function checkHealth(root, config, health) {
  return new Promise((resolvePromise) => {
    const distPath = resolve(root, config.dist);
    const timeoutMs = Number(health.timeoutMs) > 0 ? Number(health.timeoutMs) : 5000;
    const child = spawn(process.execPath, [LAN_TOOL, '--root', distPath, '--host', '127.0.0.1', '--port', '0', '--json'], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let settled = false;
    let buffer = '';
    let timer = null;
    function finish(result) {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try { child.kill('SIGTERM'); } catch (error) { /* 已退出 */ }
      resolvePromise(result);
    }
    timer = setTimeout(() => finish({ ok: false, error: '启动 lan-server 超时（' + timeoutMs + 'ms）' }), timeoutMs + 2000);
    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      let index = buffer.indexOf('\n');
      while (index >= 0) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        if (line.startsWith('{')) {
          let info = null;
          try { info = JSON.parse(line); } catch (error) { info = null; }
          if (info && info.ok && info.port) probe(info.port);
        }
        index = buffer.indexOf('\n');
      }
    });
    child.stderr.on('data', () => { /* 收集但仅在退出时报错 */ });
    child.on('error', (error) => finish({ ok: false, error: '启动 lan-server 失败：' + ((error && error.message) || error) }));
    child.on('exit', (code) => { if (!settled) finish({ ok: false, error: 'lan-server 提前退出（exit ' + code + '）' }); });

    async function probe(port) {
      const url = 'http://127.0.0.1:' + port + (health.path || '/__health');
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
        const text = await response.text();
        let data = null;
        try { data = JSON.parse(text); } catch (error) { data = null; }
        if (response.status === 200 && data && data.ok === true) {
          finish({ ok: true, path: health.path || '/__health', payload: data });
        } else {
          const detail = data && data.error ? data.error : String(text).slice(0, 200);
          finish({ ok: false, error: '健康检查失败：HTTP ' + response.status + '（' + (health.path || '/__health') + '）' + (detail ? '：' + detail : '') });
        }
      } catch (error) {
        finish({ ok: false, error: '健康检查失败：' + ((error && error.message) || error) });
      }
    }
  });
}

function applyHealthConfig(config, options) {
  if (options.noHealth) return Object.assign({}, config.health, { enabled: false });
  return config.health;
}

async function main(argv) {
  const wantsJson = argv.includes('--json');
  try {
    const options = parseArgs(argv);
    if (options.help) {
      console.log(HELP);
      return 0;
    }
    const loaded = loadConfig(options.config);
    const config = loaded.config;
    const root = loaded.root;
    const distPath = resolve(root, config.dist);
    const health = applyHealthConfig(config, options);
    const keep = options.keep === null ? config.keep : options.keep;

    if (options.check) {
      const state = distState(distPath);
      const checks = [];
      checks.push({ name: 'dist 存在', ok: state.type !== 'missing', detail: state.type });
      if (state.type === 'symlink') {
        const exists = existsSync(state.target);
        checks.push({ name: 'dist 指向的版本存在', ok: exists, detail: relative(root, state.target) });
        if (exists && config.entry) {
          checks.push({ name: '入口文件存在', ok: existsSync(join(state.target, config.entry)), detail: config.entry });
        }
      } else if (state.type === 'dir') {
        checks.push({ name: '入口文件存在', ok: existsSync(join(distPath, config.entry)), detail: config.entry });
      }
      const { names } = listReleases(root, config);
      checks.push({ name: '保留版本数', ok: names.length > 0, detail: names.length + ' 个：' + names.slice(-3).join(', ') });
      const ok = checks.every((check) => check.ok);
      const report = { ok, mode: 'check', config: loaded.configPath, root, dist: distPath, distState: state.type, distTarget: state.type === 'symlink' ? relative(root, state.target) : null, releases: names, checks };
      if (options.json) console.log(JSON.stringify(report, null, 2));
      else {
        console.log('发布状态检查（' + loaded.configPath + '）');
        for (const check of checks) console.log('  ' + (check.ok ? '✓' : '✗') + ' ' + check.name + '：' + check.detail);
        console.log(ok ? '发布状态正常。' : '发布状态异常：请先跑 node tools/deploy.mjs 发布，或检查配置。');
      }
      return ok ? 0 : 1;
    }

    if (options.rollback) {
      const { releasesDir, names } = listReleases(root, config);
      let targetName = null;
      if (options.rollback === '--prev') {
        const state = distState(distPath);
        if (state.type !== 'symlink') fail('--rollback --prev 需要当前 dist 是指向 .releases 的符号链接（当前：' + state.type + '；可显式指定 --rollback <版本名>）');
        const currentName = relative(releasesDir, state.target);
        const index = names.indexOf(currentName);
        if (index <= 0) fail('没有更早的版本可回滚（当前 ' + currentName + ' 已是最早版本；可用版本：' + names.join(', ') + '）');
        targetName = names[index - 1];
      } else {
        const requested = options.rollback.split(/[\\/]/).filter(Boolean).pop() || options.rollback;
        if (names.includes(requested)) targetName = requested;
        else targetName = names.filter((name) => name.startsWith(requested)).sort().pop() || null;
        if (!targetName) fail('找不到版本 ' + options.rollback + '（可用：' + (names.join(', ') || '无') + '）');
      }
      const targetDir = resolve(releasesDir, targetName);
      if (!existsSync(targetDir)) fail('版本目录不存在：' + targetDir);
      const state = distState(distPath);
      const previous = state.type === 'symlink' ? state.target : null;
      atomicSwitch(root, distPath, targetDir);
      let healthResult = { ok: true, skipped: true };
      if (health.enabled) {
        healthResult = await checkHealth(root, config, health);
        if (!healthResult.ok) {
          if (previous) atomicSwitch(root, distPath, previous);
          fail('回滚目标健康检查失败：' + healthResult.error + (previous ? '；已切回 ' + relative(root, previous) : ''));
        }
      }
      const report = {
        ok: true,
        mode: 'rollback',
        config: loaded.configPath,
        root,
        release: relative(root, targetDir),
        dist: distPath,
        previous: previous ? relative(root, previous) : null,
        health: healthResult,
      };
      if (options.json) console.log(JSON.stringify(report, null, 2));
      else {
        console.log('回滚完成：dist → ' + report.release);
        if (previous) console.log('  之前版本：' + report.previous);
        if (!healthResult.skipped) console.log('  健康检查：通过（version ' + (healthResult.payload.version || '-') + '）');
        console.log('  提示：已打开的页面刷新后进入回滚版本。');
      }
      return 0;
    }

    if (options.dryRun) {
      const buildReport = runBuild(root, loaded.configPath, true);
      const report = { ok: true, mode: 'dry-run', config: loaded.configPath, root, plannedOut: buildReport.out, version: buildReport.version, short: buildReport.short, files: buildReport.files, required: buildReport.required, dist: distPath, note: '--dry-run 只做构建预检，未切换 dist。' };
      if (options.json) console.log(JSON.stringify(report, null, 2));
      else {
        console.log('发布预检（--dry-run）：构建通过，未切换 dist。');
        console.log('  计划版本：' + report.plannedOut);
        console.log('  名称/版本：' + buildReport.name + ' · ' + report.version + ' · ' + report.short);
        console.log('  当前 dist：' + JSON.stringify(distState(distPath)));
      }
      return 0;
    }

    const startedAt = Date.now();
    const buildReport = runBuild(root, loaded.configPath);
    const releaseDir = resolve(buildReport.out);
    const state = distState(distPath);
    const previous = state.type === 'symlink' ? state.target : null;
    const switched = atomicSwitch(root, distPath, releaseDir);
    const legacyTarget = switched.legacy || null;
    let healthResult = { ok: true, skipped: true };
    if (health.enabled) {
      healthResult = await checkHealth(root, config, health);
      if (!healthResult.ok) {
        const rollbackTarget = previous || legacyTarget;
        if (rollbackTarget) {
          atomicSwitch(root, distPath, rollbackTarget);
          fail('健康检查失败，已自动回滚到 ' + relative(root, rollbackTarget) + '：' + healthResult.error);
        }
        fail('健康检查失败且没有可回滚的旧版本：' + healthResult.error + '（当前 dist 保持新版本，请人工处理）');
      }
    }
    const pruned = pruneReleases(root, config, keep, [releaseDir, previous || legacyTarget]);
    const report = {
      ok: true,
      mode: 'deploy',
      config: loaded.configPath,
      root,
      release: relative(root, releaseDir),
      dist: distPath,
      previous: previous ? relative(root, previous) : (legacyTarget ? relative(root, legacyTarget) : null),
      version: buildReport.version,
      short: buildReport.short,
      health: healthResult,
      pruned,
      elapsedMs: Date.now() - startedAt,
    };
    if (options.json) console.log(JSON.stringify(report, null, 2));
    else {
      console.log('1/3 构建：' + report.release + '（' + report.version + ' · ' + report.short + '）');
      console.log('2/3 原子切换：dist → ' + report.release + (report.previous ? '（上一版 ' + report.previous + '）' : ''));
      if (healthResult.skipped) console.log('3/3 健康检查：已跳过（--no-health）');
      else console.log('3/3 健康检查：通过（version ' + (healthResult.payload.version || '-') + ' · head ' + (healthResult.payload.head || '-') + ' · releases ' + healthResult.payload.releases + '）');
      if (pruned.removed.length > 0) console.log('  清理旧版本：' + pruned.removed.join(', '));
      console.log('✓ 发布完成：' + report.release + ' · 用时 ' + report.elapsedMs + 'ms');
      console.log('  回滚上一版：node tools/deploy.mjs --rollback --prev');
    }
    return 0;
  } catch (error) {
    const message = error instanceof CliError ? error.message : ((error && error.message) || String(error));
    console.error('[deploy] 错误：' + message);
    if (wantsJson) console.log(JSON.stringify({ ok: false, error: message }, null, 2));
    return 1;
  }
}

process.exitCode = await main(process.argv.slice(2));
