export const COMMANDS = {
  status: { summary: '当前阶段/目标/下一步/任务/反馈/健康（≤40 行）', needsRepo: true, module: '../lib/memory/status.mjs' },
  handoff: { summary: '生成/校验 HANDOFF.md + HANDOFF.json', needsRepo: true, module: '../lib/memory/handoff.mjs' },
  retro: { summary: '写 project/retro + journal，更新 state', needsRepo: true, module: '../lib/memory/retro.mjs' },
  task: { summary: '任务卡：new/list/claim/close/pack', needsRepo: true, module: '../lib/tasks/cards.mjs' },
  feedback: { summary: '反馈一等公民：add/list/show/triage/close/link', needsRepo: true, module: '../lib/feedback/index.mjs' },
  check: { summary: '契约/格式/交接/适配器检查', needsRepo: true, module: '../lib/checks/run-checks.mjs' },
  lab: { summary: '跨项目经验聚合：sync / report', needsRepo: true, module: '../lib/lab/experience.mjs' },
  metrics: { summary: '元指标计算与快照', needsRepo: true, module: '../lib/metrics/method.mjs' },
  eff: { summary: '工具调用效率：遥测采集/报告/修复计划/预检/基准/门禁（v0.4）', needsRepo: true, module: '../lib/efficiency/index.mjs' },
  doctor: { summary: '接入健康诊断', needsRepo: true, module: '../lib/scaffold/doctor.mjs' },
  init: { summary: '新项目脚手架 + vendored kit', needsRepo: false, module: '../lib/scaffold/init.mjs' },
  adopt: { summary: '已有项目补记忆层 + vendored kit', needsRepo: false, module: '../lib/scaffold/adopt.mjs' },
  upgrade: { summary: '升级 vendored kit', needsRepo: false, module: '../lib/scaffold/upgrade.mjs' },
  version: { summary: '输出版本', inline: true },
  help: { summary: '帮助', inline: true }
};

export function formatMainHelp(version) {
  const lines = [
    'metaf ' + version + ' · MetaForge（元锻造）— 构建任何事物的元方法工具链',
    '',
    '用法：metaf [--project <dir>] [--json] [--quiet] <命令> [参数]',
    '',
    '全局：--project/--repo <dir> 指定项目；--json 机器可读；--quiet 只输出错误；-h 帮助；-v 版本',
    '',
    '命令：'
  ];
  const width = 10;
  for (const [name, spec] of Object.entries(COMMANDS)) {
    lines.push('  ' + name.padEnd(width) + spec.summary);
  }
  lines.push('');
  lines.push('提示：metaf <命令> --help 查看该命令参数；新项目 metaf init --kind app --name my-app --dir ../my-app。');
  return lines.join('\n');
}

export function formatCommandHelp(name, version) {
  const spec = COMMANDS[name];
  if (!spec) return formatMainHelp(version);
  return [
    'metaf ' + name + ' · ' + spec.summary,
    '',
    '取详细参数：见 contracts/CLI.md 与模块内 help 文本。',
    '退出码：0 成功 · 1 校验失败 · 2 用法错误 · 3 运行时错误'
  ].join('\n');
}
