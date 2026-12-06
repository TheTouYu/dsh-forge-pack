// Forge Lab OS 契约检查入口 — runChecks(ctx)。
// 契约见 docs/LAB_OS.md §6：
//   export async function runChecks(ctx) -> { ok, checks: [{ id, ok, detail }], errors: [], warnings: [] }
//   ctx: { root, repo, config, state, readJson, readText, listFiles, strict, updateApi, updateBudgets }
// 零依赖、纯 Node 24、单次 < 3s；错误信息带修复命令。
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readJson, gitHead, checkResult, skip } from './util.mjs';
import { projectChecks } from './project.mjs';
import { feedbackChecks } from './feedback.mjs';
import { handoffChecks } from './handoff.mjs';
import { gameChecks } from './game.mjs';
import { toolkitChecks } from './toolkit.mjs';
import { suiteBoundaryChecks } from './suite.mjs';
import { qianxingChecks } from './qianxing.mjs';

export { collectApiSurface, buildApiSnapshot, writeApiSnapshot, compareApiSurface, validateSnapshot, resolveApiEntry, describeValue, SNAPSHOT_PATH } from './api.mjs';
export { collectBudgets, writeBudgets, compareBudgets, validateBudgets, globToRegExp, BUDGETS_PATH, DEFAULT_GLOBS } from './budgets.mjs';

function normalizeOptions(ctx) {
  const safe = ctx || {};
  const flags = safe.flags && typeof safe.flags === 'object' ? safe.flags : {};
  const hasGitHead = Object.prototype.hasOwnProperty.call(safe, 'gitHead');
  return {
    strict: Boolean(safe.strict != null ? safe.strict : flags.strict),
    updateApi: Boolean(safe.updateApi != null ? safe.updateApi : flags.updateApi != null ? flags.updateApi : flags['update-api']),
    updateBudgets: Boolean(safe.updateBudgets != null ? safe.updateBudgets : flags.updateBudgets != null ? flags.updateBudgets : flags['update-budgets']),
    kind: typeof safe.kind === 'string' ? safe.kind : null,
    gitHead: hasGitHead ? safe.gitHead : undefined,
  };
}

// ctx.config / ctx.state 可由 CLI 传入已解析对象；否则从磁盘读。
function normalizedRead(root, rel, provided) {
  if (provided && typeof provided === 'object') return { ok: true, value: provided, provided: true };
  return readJson(root, rel);
}

export async function runChecks(ctx) {
  const safe = ctx || {};
  const options = normalizeOptions(safe);
  const root = resolve(typeof safe.root === 'string' && safe.root !== '' ? safe.root : process.cwd());
  const configRead = normalizedRead(root, 'project/config.json', safe.config);
  const config = configRead.ok ? configRead.value : null;
  const stateRead = normalizedRead(root, 'project/state.json', safe.state);
  const env = {
    root,
    repo: typeof safe.repo === 'string' ? safe.repo : null,
    config,
    configRead,
    state: stateRead.ok ? stateRead.value : null,
    stateRead,
    options,
    gitHead: options.gitHead === undefined ? gitHead(root) : options.gitHead,
  };

  const results = [];
  results.push(...projectChecks(env));
  results.push(...feedbackChecks(env));
  results.push(...handoffChecks(env));
  results.push(...suiteBoundaryChecks(env));

  const kind = options.kind || (config && config.kind) || null;
  if (kind === 'game') {
    results.push(...gameChecks(env));
  } else if (kind === 'toolkit') {
    results.push(...await toolkitChecks(env));
  } else if (kind === 'qianxing') {
    results.push(...qianxingChecks(env));
  } else {
    results.push(skip('repo-kind', '无法确定仓库类型（project/config.json 的 kind 必须为 game、toolkit 或 qianxing）'));
  }

  const checks = [];
  const errors = [];
  const warnings = [];
  for (const result of results) {
    checks.push({ id: result.id, ok: result.ok, detail: result.detail });
    for (const message of result.errors) errors.push('[' + result.id + '] ' + message);
    for (const message of result.warnings) warnings.push('[' + result.id + '] ' + message);
  }
  return { ok: errors.length === 0, checks, errors, warnings };
}

// ---------------------------------------------------------------------------
// 可直接运行：node lib/checks/index.mjs [--root dir] [--strict] [--json]
//   [--update-api] [--update-budgets] [--quiet]
// 记忆分支的 forge CLI 合并后会以同样语义调用 runChecks。
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const cli = { root: process.cwd(), strict: false, updateApi: false, updateBudgets: false, json: false, quiet: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--root') {
      i += 1;
      if (argv[i]) cli.root = argv[i];
    } else if (arg.startsWith('--root=')) cli.root = arg.slice('--root='.length);
    else if (arg === '--strict') cli.strict = true;
    else if (arg === '--update-api') cli.updateApi = true;
    else if (arg === '--update-budgets') cli.updateBudgets = true;
    else if (arg === '--json') cli.json = true;
    else if (arg === '--quiet') cli.quiet = true;
    else if (arg === '--help' || arg === '-h') cli.help = true;
    else {
      console.error('[forge check] 未知参数：' + arg);
      cli.help = true;
    }
  }
  return cli;
}

const HELP_TEXT = [
  '用法：node lib/checks/index.mjs [选项]',
  '  --root <dir>         仓库根目录（默认 cwd）',
  '  --strict             严格模式（HANDOFF head 漂移视为失败）',
  '  --update-api         重新生成 contracts/api.snapshot.json',
  '  --update-budgets     重新生成 contracts/budgets.json 基线',
  '  --json               输出机器可读 JSON',
  '  --quiet              只输出错误与汇总',
  '  --help               显示帮助',
  '',
  '退出码：0 通过；1 校验失败；2 用法错误。',
].join('\n');

function printHuman(result, quiet) {
  if (!quiet) {
    for (const check of result.checks) {
      const label = check.ok ? 'ok  ' : 'FAIL';
      console.log('[' + label + '] ' + check.id + ' — ' + check.detail);
    }
  }
  if (result.warnings.length > 0) {
    console.log('warning ' + result.warnings.length + ' 条：');
    for (const message of result.warnings) console.log('  ! ' + message);
  }
  if (result.errors.length > 0) {
    console.log('error ' + result.errors.length + ' 条：');
    for (const message of result.errors) console.log('  x ' + message);
  }
  console.log('[forge check] ' + result.checks.length + ' 项检查：' + result.errors.length + ' 个错误 / ' + result.warnings.length + ' 个 warning — ' + (result.ok ? 'OK' : '失败'));
}

function isDirectRun() {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(resolve(entry)).href;
}

if (isDirectRun()) {
  const cli = parseArgs(process.argv.slice(2));
  if (cli.help) {
    console.log(HELP_TEXT);
    process.exitCode = 0;
  } else {
    const result = await runChecks({ root: cli.root, strict: cli.strict, updateApi: cli.updateApi, updateBudgets: cli.updateBudgets });
    if (cli.json) console.log(JSON.stringify(result, null, 2));
    else printHuman(result, cli.quiet);
    process.exitCode = result.ok ? 0 : 1;
  }
}
