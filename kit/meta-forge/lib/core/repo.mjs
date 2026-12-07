import { dirname, join, resolve } from 'node:path';
import { pathExists, isDir, readJson, readText, writeJson, writeText } from './util.mjs';
import { resolveAdapter } from './adapters.mjs';
import { usageError } from './errors.mjs';
import * as gitmod from './git.mjs';

export function findRepoRoot(start) {
  let dir = resolve(start || process.cwd());
  for (;;) {
    if (pathExists(join(dir, 'project', 'config.json'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function projectPaths(root) {
  const project = join(root, 'project');
  return {
    project,
    journal: join(project, 'journal'),
    decisions: join(project, 'decisions'),
    tasks: join(project, 'tasks'),
    retro: join(project, 'retro'),
    feedback: join(project, 'feedback'),
    metrics: join(project, 'metrics'),
    efficiency: join(project, 'efficiency'),
    efficiencyCallsFile: join(project, 'efficiency', 'calls.v1.jsonl'),
    efficiencyStateFile: join(project, 'efficiency', 'state.v1.json'),
    efficiencyReportFile: join(project, 'efficiency', 'report.v1.json'),
    efficiencyReportMd: join(project, 'efficiency', 'REPORT.md'),
    efficiencyPlanFile: join(project, 'efficiency', 'plan.v1.json'),
    efficiencyBenchFile: join(project, 'efficiency', 'bench.v1.json'),
    efficiencyBaselineFile: join(project, 'efficiency', 'baseline.v1.json'),
    efficiencyExceptionsFile: join(project, 'efficiency', 'exceptions.json'),
    stateFile: join(project, 'state.json'),
    configFile: join(project, 'config.json'),
    debtFile: join(project, 'debt.json'),
    handoffMd: join(root, 'HANDOFF.md'),
    handoffJson: join(root, 'HANDOFF.json'),
    contracts: join(root, 'contracts'),
    experience: join(root, 'experience'),
    metricsTop: join(root, 'metrics'),
    metafConfigFile: join(root, 'metaf.config.json'),
    labConfigFile: join(root, 'lab.config.json'),
    agentsFile: join(root, 'AGENTS.md'),
    metaDir: join(root, '.metaf'),
    metaConfigFile: join(root, '.metaf', 'config.json'),
    metaManifestFile: join(root, '.metaf', 'manifest.json')
  };
}

export function normalizeAggregateConfig(raw) {
  if (!raw) return { schemaVersion: 1, projects: [] };
  if (Array.isArray(raw.projects)) {
    return { schemaVersion: 1, projects: raw.projects.filter(Boolean), experience: raw.experience || { dir: 'experience' } };
  }
  if (Array.isArray(raw.games)) {
    return {
      schemaVersion: 1,
      projects: raw.games.filter(Boolean).map((game) => ({ name: game.name, path: game.path, adapter: 'game', toolkit: game.toolkit || null })),
      experience: { dir: 'experience' }
    };
  }
  return { schemaVersion: 1, projects: [] };
}

export function loadRepo(options = {}) {
  const startDir = options.startDir || process.cwd();
  const cwd = process.cwd();
  const root = findRepoRoot(startDir);
  if (!root) {
    if (options.requireRepo === false) {
      return {
        root: null,
        cwd,
        config: null,
        state: null,
        debt: null,
        pkg: null,
        metafConfig: { schemaVersion: 1, projects: [] },
        labConfig: null,
        adapter: resolveAdapter({}),
        git: { isRepo: false, head: null, branch: null, dirty: null, status: '', lastCommits: () => [], commitsSince: () => [], commitCount: () => 0, lastCommitTime: null, remoteUrl: null },
        paths: null,
        kit: { version: options.kitVersion || '0.0.0', root: options.kitRoot || null, vendored: false },
        readJson,
        readText,
        writeJson,
        writeText
      };
    }
    throw usageError('当前目录不是 MetaForge 项目（缺少 project/config.json）。新项目请用 metaf init，已有项目请用 metaf adopt（--repo <dir> 可指定目录）。');
  }
  const paths = projectPaths(root);
  const config = readJson(paths.configFile, { schemaVersion: 1, name: '', kind: 'generic', keyFiles: [], handoff: {}, health: {} });
  const state = readJson(paths.stateFile, null);
  const debt = readJson(paths.debtFile, null);
  const pkg = readJson(join(root, 'package.json'), null);
  const metafConfigRaw = readJson(paths.metafConfigFile, null);
  const labConfig = readJson(paths.labConfigFile, null);
  const metafConfig = normalizeAggregateConfig(metafConfigRaw || labConfig);
  const vendored = isDir(join(root, 'metaf'));
  const kitRoot = options.kitRoot || (vendored ? join(root, 'metaf') : root);
  const kitVersion = options.kitVersion || readText(join(kitRoot, 'VERSION'), null)?.trim() || (pkg && pkg.version) || '0.0.0';
  const isRepo = gitmod.isGitRepo(root);
  const git = {
    isRepo,
    head: isRepo ? gitmod.head(root) : null,
    branch: isRepo ? gitmod.branch(root) : null,
    dirty: isRepo ? gitmod.dirty(root) : null,
    status: isRepo ? gitmod.statusPorcelain(root) : '',
    lastCommits: (count = 5) => (isRepo ? gitmod.lastCommits(root, count) : []),
    commitsSince: (from) => (isRepo ? gitmod.commitsSince(root, from) : []),
    commitCount: (range) => (isRepo ? gitmod.commitCount(root, range) : 0),
    lastCommitTime: isRepo ? gitmod.lastCommitTime(root) : null,
    remoteUrl: isRepo ? gitmod.remoteUrl(root) : null
  };
  return {
    root,
    cwd,
    config,
    state,
    debt,
    pkg,
    metafConfig,
    labConfig,
    adapter: resolveAdapter(config),
    git,
    paths,
    kit: { version: kitVersion, root: kitRoot, vendored },
    readJson,
    readText,
    writeJson,
    writeText
  };
}

export function findExternalProject(ctx, project) {
  const target = resolve(ctx.root, project.path || '.');
  const repoRoot = findRepoRoot(target);
  if (!repoRoot) return null;
  return { ...project, root: repoRoot, resolvedPath: target };
}

export function listExternalProjects(ctx) {
  const projects = (ctx.metafConfig && ctx.metafConfig.projects) || [];
  return projects.map((project) => ({ project, found: findExternalProject(ctx, project) }));
}
