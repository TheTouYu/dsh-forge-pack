// kickoff-evidence：L0 立项门禁（spec/11）。game/app 项目缺 GAME-BRIEF / QUALITY-BAR → warning。
// 兼容：非 game/app（config.kind 与 adapter 都判定）不触发；旧项目只告警不报错。
import { join } from 'node:path';
import { issue } from '../memory/data.mjs';

export const KICKOFF_DOCS = [
  {
    path: 'docs/GAME-BRIEF.md',
    label: 'GAME-BRIEF（立项书：IP 核心体验 / 核心动词 / 垂直切片范围）',
    fix: '按 templates/game/docs/GAME-BRIEF.md 填写；未完成立项不得写玩法代码（spec/11）'
  },
  {
    path: 'docs/QUALITY-BAR.md',
    label: 'QUALITY-BAR（质量基准：每维度参考锚点 + 可测门槛）',
    fix: '按 templates/game/docs/QUALITY-BAR.md 填写；质量基准未定不得开工（spec/11）'
  }
];

// qianxing 是 L2 游戏 kind（宿主内跑），立项门禁同样适用。
const KICKOFF_KINDS = ['game', 'qianxing', 'app'];

export function checkKickoffEvidence(ctx) {
  const check = { id: 'kickoff-evidence', severity: 'warning', errors: [], warnings: [], detail: '' };
  const config = ctx.config || {};
  const adapterName = ctx.adapter ? ctx.adapter.name : 'generic';
  const applicable = [config.kind, adapterName].some((kind) => KICKOFF_KINDS.includes(kind));
  if (!applicable) {
    check.ok = true;
    check.detail = '不适用（adapter=' + adapterName + '）';
    return check;
  }
  const missing = KICKOFF_DOCS.filter((doc) => ctx.readText(join(ctx.root, doc.path), null) == null);
  for (const doc of missing) {
    check.warnings.push({ path: doc.path, message: issue('缺少立项文档 ' + doc.label, doc.fix) });
  }
  check.ok = true;
  check.detail = missing.length
    ? '缺 ' + missing.length + ' 份立项文档（M0 立项未完成）'
    : '立项文档齐（' + KICKOFF_DOCS.length + ' 份）';
  return check;
}
