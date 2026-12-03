import { existsSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

import { nowIso } from './clock.mjs';
import { usageError } from './errors.mjs';
import { getGitInfo } from './git.mjs';
import {
  assertValid,
  normalizeConfig,
  validateConfig,
  validateDebt,
  validateFeedback,
  validateHealth,
  validateRetro,
  validateState,
  validateTask,
} from './schema.mjs';
import { listDirFiles, readJson, readText, toPosix } from './util.mjs';

export function findRepoRoot(startDir) {
  let current = resolve(startDir);
  if (existsSync(current) && !statSync(current).isDirectory()) current = dirname(current);
  for (;;) {
    if (existsSync(join(current, 'project', 'config.json'))) return current;
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function loadOptionalJson(root, relativePath, label, validate, warnings) {
  const file = join(root, relativePath);
  const value = readJson(file, null);
  if (value === null) return null;
  const errors = validate(value);
  if (errors.length > 0) {
    warnings.push(`${label} 校验失败，已忽略：${errors.map((item) => `${item.path} ${item.message}`).join('；')}`);
    return null;
  }
  return value;
}

function readJournalEntries(root) {
  const dir = join(root, 'project', 'journal');
  return listDirFiles(dir, (name) => /^\d{4}-\d{2}-\d{2}-.+\.md$/.test(name))
    .map((abs) => {
      const name = abs.split(/[\\/]/).pop();
      const text = readText(abs, '');
      const lines = text.replace(/\r\n/g, '\n').split('\n');
      const heading = lines.find((line) => line.startsWith('# ')) ?? `# ${name}`;
      const bullets = lines
        .filter((line) => line.startsWith('- '))
        .map((line) => line.trim())
        .slice(0, 7);
      return {
        path: toPosix(relative(root, abs)),
        date: name.slice(0, 10),
        name,
        title: heading.replace(/^#\s*/, '').trim(),
        bullets,
        text,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

function readTasks(root, warnings) {
  const dir = join(root, 'project', 'tasks');
  return listDirFiles(dir, (name) => name.endsWith('.json') && !name.endsWith('.context.json'))
    .map((abs) => {
      const task = readJson(abs, null);
      const errors = validateTask(task);
      if (errors.length > 0) {
        warnings.push(`${toPosix(relative(root, abs))} 校验失败，已跳过：${errors.map((item) => item.path).join('；')}`);
        return null;
      }
      return task;
    })
    .filter(Boolean)
    .sort((a, b) => a.id.localeCompare(b.id));
}

function readRetros(root, warnings) {
  const dir = join(root, 'project', 'retro');
  return listDirFiles(dir, (name) => name.endsWith('.json'))
    .map((abs) => {
      const retro = readJson(abs, null);
      const errors = validateRetro(retro);
      if (errors.length > 0) {
        warnings.push(`${toPosix(relative(root, abs))} 校验失败，已跳过：${errors.map((item) => item.path).join('；')}`);
        return null;
      }
      return retro;
    })
    .filter(Boolean)
    .sort((a, b) => a.id.localeCompare(b.id));
}

function readFeedbacks(root, warnings) {
  const dir = join(root, 'project', 'feedback');
  return listDirFiles(dir, (name) => /^F-\d{8}-\d{2}\.json$/.test(name))
    .map((abs) => {
      const feedback = readJson(abs, null);
      const errors = validateFeedback(feedback);
      if (errors.length > 0) {
        warnings.push(`${toPosix(relative(root, abs))} 校验失败，已跳过：${errors.map((item) => item.path).join('；')}`);
        return null;
      }
      return feedback;
    })
    .filter(Boolean)
    .sort((a, b) => a.id.localeCompare(b.id));
}

function readDecisions(root) {
  const dir = join(root, 'project', 'decisions');
  return listDirFiles(dir, (name) => /^ADR-\d{4}-.+\.md$/.test(name))
    .map((abs) => {
      const name = abs.split(/[\\/]/).pop();
      const text = readText(abs, '');
      const heading = text.split('\n').find((line) => line.startsWith('# ')) ?? `# ${name}`;
      return {
        id: /^(ADR-\d{4})/.exec(name)?.[1] ?? name.replace(/\.md$/, ''),
        title: heading.replace(/^#\s*/, '').trim(),
        path: toPosix(relative(root, abs)),
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}

function loadToolkit(root, config, warnings) {
  const self = { root, config, packageJson: readJson(join(root, 'package.json'), null) };
  if (config.kind === 'toolkit') return self;
  const toolkitPath = config.lab?.toolkitPath;
  if (!toolkitPath) return null;
  const resolved = resolve(root, toolkitPath);
  const toolkitRoot = findRepoRoot(resolved);
  if (!toolkitRoot) {
    warnings.push(`lab.toolkitPath 指向的 toolkit 不存在：${toolkitPath}`);
    return null;
  }
  const toolkitConfig = readJson(join(toolkitRoot, 'project', 'config.json'), null);
  if (!toolkitConfig || validateConfig(toolkitConfig).length > 0) {
    warnings.push(`toolkit 配置无效：${toolkitPath}/project/config.json`);
    return null;
  }
  return { root: toolkitRoot, config: normalizeConfig(toolkitConfig), packageJson: readJson(join(toolkitRoot, 'package.json'), null) };
}

export function loadRepo(options = {}) {
  const cwd = options.cwd ?? process.cwd();
  const start = options.repo ? resolve(cwd, options.repo) : cwd;
  const root = findRepoRoot(start);
  if (!root) {
    throw usageError(`未找到 Lab 仓库：从 ${start} 向上没有 project/config.json。用 --repo <dir> 指定仓库根。`);
  }
  const rawConfig = readJson(join(root, 'project', 'config.json'), null);
  assertValid('project/config.json', validateConfig(rawConfig));
  const config = normalizeConfig(rawConfig);
  assertValid('project/state.json', validateState(readJson(join(root, 'project', 'state.json'), null)));
  const state = readJson(join(root, 'project', 'state.json'));
  const warnings = [];
  const debt = loadOptionalJson(root, 'project/debt.json', 'project/debt.json', validateDebt, warnings);
  const health = loadOptionalJson(root, 'project/metrics/health.json', 'project/metrics/health.json', validateHealth, warnings);
  const labConfigPath = config.lab?.gamesConfig ?? 'lab.config.json';
  const labConfig = readJson(join(root, labConfigPath), null);
  const toolkit = loadToolkit(root, config, warnings);
  return {
    root,
    cwd,
    config,
    state,
    debt,
    health,
    tasks: readTasks(root, warnings),
    retros: readRetros(root, warnings),
    feedbacks: readFeedbacks(root, warnings),
    journals: readJournalEntries(root),
    decisions: readDecisions(root),
    git: getGitInfo(root),
    packageJson: readJson(join(root, 'package.json'), null),
    labConfig,
    labConfigPath,
    toolkit,
    agentsText: readText(join(root, 'AGENTS.md'), ''),
    handoffMarkdown: readText(join(root, 'HANDOFF.md'), null),
    handoffJson: readJson(join(root, 'HANDOFF.json'), null),
    now: nowIso(),
    warnings,
    relPath(abs) {
      return toPosix(relative(root, abs));
    },
    absPath(rel) {
      return resolve(root, rel);
    },
    readText(rel, fallback = null) {
      return readText(resolve(root, rel), fallback);
    },
    readJson(rel, fallback = null) {
      return readJson(resolve(root, rel), fallback);
    },
  };
}
