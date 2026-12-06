// Lab OS 后端桥（P1.5：以 meta-forge 为上游，forge CLI 保留 v1 内置实现）
//
// 背景（RFC §4 P1.5）：game-forge 的 lib/lab 与 meta-forge 的 metaf 是两份 Lab OS。
// 收敛口径：metaf 是上游；forge 通过本桥把「无领域语义的会话记忆命令」转发给 metaf，
// 领域检查（game/experience/qianxing/套件边界）仍由 forge 自己执行。
//
// 开关：--backend metaf | builtin | auto（环境变量 FORGE_LAB_BACKEND 同义）。
//   builtin（默认）：完全走 forge 内置实现，行为与 v0.7.0 一致。
//   metaf：强制转发；找不到 metaf 直接报错（不静默回退）。
//   auto：找得到 metaf 就用，否则 builtin。
//
// metaf 解析顺序（都可配置，不含硬编码路径）：
//   1. FORGE_METAF_BIN（可执行 .mjs 全路径）
//   2. METAF_ROOT/bin/metaf.mjs
//   3. <repo>/.forge/metaf.json 的 bin 或 root
//   4. <repo>/metaf/bin/metaf.mjs（metaf init 的 vendored kit）
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

export const BACKEND_NAMES = ['builtin', 'metaf', 'auto'];
export const DELEGATED_COMMANDS = ['status', 'handoff', 'retro', 'task', 'feedback'];
export const DEFAULT_BACKEND = 'builtin';

function readJsonSafe(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function versionOf(bin) {
  const result = spawnSync(process.execPath, [bin, '-v'], { encoding: 'utf8', timeout: 10000 });
  if (result.status !== 0) return null;
  return (result.stdout || '').trim().split('\n')[0] || null;
}

export function resolveMetaf(options = {}) {
  const env = options.env || process.env;
  const root = options.root ? resolve(options.root) : null;
  const candidates = [];
  if (env.FORGE_METAF_BIN) candidates.push({ bin: env.FORGE_METAF_BIN, source: 'env:FORGE_METAF_BIN' });
  if (env.METAF_ROOT) candidates.push({ bin: join(env.METAF_ROOT, 'bin', 'metaf.mjs'), source: 'env:METAF_ROOT' });
  if (root) {
    const config = readJsonSafe(join(root, '.forge', 'metaf.json'));
    if (config && typeof config.bin === 'string' && config.bin) {
      candidates.push({ bin: resolve(dirname(join(root, '.forge', 'metaf.json')), config.bin), source: '.forge/metaf.json' });
    }
    if (config && typeof config.root === 'string' && config.root) {
      candidates.push({ bin: join(resolve(root, config.root), 'bin', 'metaf.mjs'), source: '.forge/metaf.json#root' });
    }
    candidates.push({ bin: join(root, 'metaf', 'bin', 'metaf.mjs'), source: 'vendored:metaf/' });
  }
  const checked = [];
  for (const candidate of candidates) {
    checked.push(candidate);
    if (candidate.bin && existsSync(candidate.bin)) {
      return { ok: true, bin: resolve(candidate.bin), source: candidate.source, version: versionOf(resolve(candidate.bin)), checked };
    }
  }
  return {
    ok: false,
    bin: null,
    source: null,
    version: null,
    checked,
    remedy: 'export FORGE_METAF_BIN=/path/to/metaf/bin/metaf.mjs 或 METAF_ROOT=/path/to/meta-forge；L2 项目由 metaf init 在 ./metaf/ 内置',
  };
}

export function resolveBackend(options = {}) {
  const env = options.env || process.env;
  const requested = String(options.backend || env.FORGE_LAB_BACKEND || DEFAULT_BACKEND).trim();
  if (!BACKEND_NAMES.includes(requested)) {
    return { name: 'invalid', requested, ok: false, error: '未知 Lab OS 后端：' + requested + '（可用：' + BACKEND_NAMES.join(' | ') + '）' };
  }
  if (requested === 'builtin') return { name: 'builtin', requested, ok: true, metaf: null };
  const metaf = resolveMetaf({ root: options.root, env });
  if (requested === 'auto') {
    return { name: metaf.ok ? 'metaf' : 'builtin', requested, ok: true, metaf };
  }
  return { name: 'metaf', requested, ok: metaf.ok, metaf };
}

/** 把 forge 的全局参数改写成 metaf 认识的参数：--repo <dir> → --project <dir>。 */
export function translateArgs(argv, root) {
  const args = [];
  let hadProject = false;
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--repo') {
      index += 1;
      continue;
    }
    if (token.startsWith('--repo=')) continue;
    if (token === '--backend') {
      index += 1;
      continue;
    }
    if (token.startsWith('--backend=')) continue;
    if (token === '--project') {
      hadProject = true;
      args.push(token, argv[index + 1]);
      index += 1;
      continue;
    }
    if (token.startsWith('--project=')) hadProject = true;
    args.push(token);
  }
  if (!hadProject && root) args.push('--project', root);
  return args;
}

export function forwardToMetaf(options = {}) {
  const bin = options.bin;
  const root = options.root;
  const args = translateArgs(options.argv || [], root);
  const result = spawnSync(process.execPath, [bin, ...args], {
    cwd: options.cwd || root || process.cwd(),
    encoding: 'utf8',
    timeout: options.timeoutMs || 120000,
    env: options.env || process.env,
  });
  return {
    status: result.status == null ? 1 : result.status,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
    args,
  };
}

export function describeBackend(backend) {
  const metaf = backend.metaf;
  const lines = [];
  lines.push('Lab OS 后端：' + backend.name + (backend.requested && backend.requested !== backend.name ? '（请求 ' + backend.requested + '）' : ''));
  if (metaf && metaf.ok) {
    lines.push('metaf：' + metaf.version + ' · ' + metaf.source + ' · ' + metaf.bin);
    lines.push('转发命令：' + DELEGATED_COMMANDS.join(' / ') + '（其余命令与领域检查仍由 forge 执行）');
  } else if (metaf) {
    lines.push('metaf：未找到（已查 ' + metaf.checked.length + ' 个位置）');
    lines.push('修复：' + metaf.remedy);
  }
  lines.push('切换：--backend metaf | builtin | auto（或 FORGE_LAB_BACKEND）');
  return lines;
}
