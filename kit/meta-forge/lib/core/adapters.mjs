export const ADAPTER_NAMES = ['generic', 'game', 'app', 'lib', 'research', 'toolkit', 'qianxing'];

export const ADAPTERS = {
  generic: {
    name: 'generic',
    label: '通用项目',
    requiredProjectFiles: [],
    checks: [],
    acceptanceHints: ['test', 'verify'],
    acceptanceRequired: ['test'],
    templates: 'generic',
    experience: true
  },
  game: {
    name: 'game',
    label: '游戏',
    requiredProjectFiles: ['docs/CONTRACT.md'],
    checks: ['game-determinism', 'game-forge-scripts', 'game-no-deep-imports'],
    acceptanceHints: ['validation', 'material', 'test', 'verify', 'screenshot', 'data', 'perf'],
    // v0.3 adapter-hints：最小必填验收覆盖（缺失 → warning，可被 checks 升为硬门禁）。
    // material 不是 acceptance.kind：材料证据由 validation-evidence 规则 C 与 doctor 的 ART-BIBLE/PROVENANCE 提示负责。
    acceptanceRequired: ['validation', 'test'],
    // v0.3 material/production hints：metaf doctor 按项目现状给 info/warn 建议（spec/10、spec/11）。
    productionHints: [
      {
        id: 'game-brief',
        path: 'docs/GAME-BRIEF.md',
        label: '立项文档（做什么/给谁/核心动词/切片范围）',
        severity: 'warn',
        action: '按 templates/game/docs/GAME-BRIEF.md 补 docs/GAME-BRIEF.md（spec/11 §2 M0）'
      },
      {
        id: 'quality-bar',
        path: 'docs/QUALITY-BAR.md',
        label: '质量基准（参考锚点 + 可测门槛 + 度量方法）',
        severity: 'warn',
        action: '按 templates/game/docs/QUALITY-BAR.md 补 docs/QUALITY-BAR.md（spec/11 §3）'
      },
      {
        id: 'production-plan',
        path: 'docs/PRODUCTION-PLAN.md',
        label: '制作计划（M0-M4 阶段门禁与范围锁定）',
        severity: 'info',
        action: '按 templates/game/docs/PRODUCTION-PLAN.md 补 docs/PRODUCTION-PLAN.md（spec/11 §4）'
      },
      {
        id: 'art-bible',
        path: 'docs/ART-BIBLE.md',
        label: '美术风格圣经（风格唯一真相源）',
        severity: 'warn',
        action: '按 templates/game/docs/ART-BIBLE.md 补 docs/ART-BIBLE.md（spec/10、spec/11 §2）'
      },
      {
        id: 'art-sources',
        path: 'tools/art-sources.json',
        label: '素材参考/AI 生图来源清单',
        severity: 'info',
        when: 'assets',
        action: '登记原著参考/AI 生图来源（spec/10；参考 templates/game/tools/art-sources.json）'
      }
    ],
    templates: 'game',
    experience: true
  },
  app: {
    name: 'app',
    label: '应用/服务',
    requiredProjectFiles: [],
    checks: ['app-acceptance'],
    acceptanceHints: ['validation', 'material', 'test', 'verify', 'screenshot'],
    acceptanceRequired: ['validation', 'test'],
    productionHints: [
      {
        id: 'product-brief',
        path: 'docs/PRODUCT-BRIEF.md',
        label: '产品 brief（做什么/给谁/核心流程/切片范围）',
        severity: 'info',
        action: '按 spec/11 §2 补产品 brief：做什么、给谁、核心流程、切片范围（M0 立项）'
      },
      {
        id: 'contract',
        path: 'docs/CONTRACT.md',
        label: '产品/接口契约',
        severity: 'info',
        action: '补 docs/CONTRACT.md：关键用户路径、边界与数据契约'
      }
    ],
    templates: 'app',
    experience: true
  },
  lib: {
    name: 'lib',
    label: '库/SDK',
    requiredProjectFiles: [],
    checks: ['lib-acceptance'],
    acceptanceHints: ['test', 'verify', 'data'],
    acceptanceRequired: ['test'],
    templates: 'lib',
    experience: true
  },
  research: {
    name: 'research',
    label: '研究/实验',
    requiredProjectFiles: [],
    checks: ['research-acceptance'],
    acceptanceHints: ['test', 'data', 'manual'],
    acceptanceRequired: ['test'],
    templates: 'research',
    experience: true
  },
  toolkit: {
    name: 'toolkit',
    label: '工具套件',
    requiredProjectFiles: [],
    checks: ['toolkit-self-host'],
    acceptanceHints: ['test', 'verify', 'data'],
    acceptanceRequired: ['test'],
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
