export const ADAPTER_NAMES = ['generic', 'game', 'app', 'lib', 'research', 'toolkit', 'qianxing'];

export const ADAPTERS = {
  generic: {
    name: 'generic',
    label: '通用项目',
    requiredProjectFiles: [],
    checks: [],
    acceptanceHints: ['test', 'verify'],
    templates: 'generic',
    experience: true
  },
  game: {
    name: 'game',
    label: '游戏',
    requiredProjectFiles: ['docs/CONTRACT.md'],
    checks: ['game-determinism', 'game-forge-scripts', 'game-no-deep-imports'],
    acceptanceHints: ['validation', 'material', 'test', 'verify', 'screenshot', 'data', 'perf'],
    templates: 'game',
    experience: true
  },
  app: {
    name: 'app',
    label: '应用/服务',
    requiredProjectFiles: [],
    checks: ['app-acceptance'],
    acceptanceHints: ['validation', 'material', 'test', 'verify', 'screenshot'],
    templates: 'app',
    experience: true
  },
  lib: {
    name: 'lib',
    label: '库/SDK',
    requiredProjectFiles: [],
    checks: ['lib-acceptance'],
    acceptanceHints: ['test', 'verify', 'data'],
    templates: 'lib',
    experience: true
  },
  research: {
    name: 'research',
    label: '研究/实验',
    requiredProjectFiles: [],
    checks: ['research-acceptance'],
    acceptanceHints: ['test', 'data', 'manual'],
    templates: 'research',
    experience: true
  },
  toolkit: {
    name: 'toolkit',
    label: '工具套件',
    requiredProjectFiles: [],
    checks: ['toolkit-self-host'],
    acceptanceHints: ['test', 'verify', 'data'],
    templates: 'toolkit',
    experience: true
  },
  // 千星奇域游戏：L0 只声明领域约束（宿主/套件/任务卡），不 import 套件代码。
  qianxing: {
    name: 'qianxing',
    label: '千星奇域游戏',
    requiredProjectFiles: ['qianxing.config.json'],
    checks: ['qianxing-host', 'qianxing-kit', 'qianxing-task'],
    acceptanceHints: ['design', 'build', 'plan', 'apply', 'manual', 'validation'],
    templates: 'qianxing',
    experience: true
  }
};

export function inferAdapterName(config) {
  const explicit = config && config.adapter;
  if (explicit && ADAPTER_NAMES.includes(explicit)) return explicit;
  const kind = config && config.kind;
  if (kind === 'game') return 'game';
  if (kind === 'qianxing') return 'qianxing';
  if (kind === 'toolkit' || kind === 'toolbox') return 'toolkit';
  if (kind === 'app' || kind === 'lib' || kind === 'research') return kind;
  return 'generic';
}

export function resolveAdapter(config) {
  const name = inferAdapterName(config || {});
  return ADAPTERS[name] || ADAPTERS.generic;
}

export function isKnownAdapterName(name) {
  return ADAPTER_NAMES.includes(name);
}
