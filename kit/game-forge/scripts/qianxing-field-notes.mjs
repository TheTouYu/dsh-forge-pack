// scripts/qianxing-field-notes.mjs — 真实事故库渲染/校验（JSON 是唯一事实，文档由它生成）
//
// 用法：
//   node scripts/qianxing-field-notes.mjs --write   # 生成 docs/QIANXING-FIELD-NOTES.md
//   node scripts/qianxing-field-notes.mjs --check   # 文档与 JSON 不一致时 exit 1
//   node scripts/qianxing-field-notes.mjs --json    # 打印统计
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = process.cwd();
const JSON_PATH = path.join(ROOT, 'qianxing', 'knowledge', 'field-notes.json');
const DOC_PATH = path.join(ROOT, 'docs', 'QIANXING-FIELD-NOTES.md');

const THEMES = [
  ['real-device-ui', '真机 UI / 控件 / 视觉', '文本框、按钮、全屏、移动端布局'],
  ['audio', '音频 / 背景音乐', '音效、BGM、服务端图 597、资源 id'],
  ['host-knowledge', '宿主 / 真机知识', '地图刷新、GIA 导入、节点图挂载、控件 id'],
  ['verification', '验收 / 测试 / 证据', 'API 全绿、覆盖率、自检、试玩证据'],
  ['process', '流程 / 协作 / 交付', '写域、热更、恢复、交接、技能结构'],
];

function fence() {
  return String.fromCharCode(96).repeat(3);
}

function severityLabel(value) {
  return value === 'high' ? '高' : value === 'med' ? '中' : '低';
}

export function renderFieldNotes(data) {
  const notes = Array.isArray(data.notes) ? data.notes : [];
  const lines = [];
  lines.push('# 千星套件 · 真实事故库（Field Notes）');
  lines.push('');
  lines.push('> 本文件由 `scripts/qianxing-field-notes.mjs --write` 从 `qianxing/knowledge/field-notes.json` 生成，不要手改。');
  lines.push('> 每条都来自真实会话里的用户原话 + 当轮根因/修复。发展线见 [QIANXING-DEVELOPMENT-TIMELINE.md](./QIANXING-DEVELOPMENT-TIMELINE.md)。');
  lines.push('');
  lines.push('## 0. 怎么用（新会话 30 秒）');
  lines.push('');
  lines.push('1. 遇到「看不见 / 没声音 / 点不动 / 尺寸不对 / 恢复错」先按症状查 §2；');
  lines.push('2. 修复前读「真因」，不要从现象直接猜；');
  lines.push('3. 修完按「门禁」自证；没有证据不叫完成（ADR-0007）；');
  lines.push('4. 同类问题第二次出现，先改套件的检查/模板/技能，再改项目（FN-036）。');
  lines.push('');
  lines.push('## 1. 来源与口径');
  lines.push('');
  const source = data.source || {};
  lines.push('- 会话来源：' + (source.sessionsRoot || '~/.dsh/sessions') + '（17 个工作区 / 168 个会话；本库只引用用户原话摘录，不收录完整会话）');
  lines.push('- 范围：' + (source.scope || ''));
  lines.push('- 方法：' + (source.method || ''));
  lines.push('- 宿主实采：' + (data.hostRepoHead || data.hostCommit || '') + '；知识基线：4b2e262d');
  lines.push('- 统计：' + notes.length + ' 条 · ' + JSON.stringify(data.counts && data.counts.bySeverity ? data.counts.bySeverity : {}) + ' · ' + JSON.stringify(data.counts && data.counts.byPhase ? data.counts.byPhase : {}));
  lines.push('');
  for (const [theme, label, blurb] of THEMES) {
    const group = notes.filter((note) => note.theme === theme);
    if (group.length === 0) continue;
    lines.push('## 2.' + (THEMES.findIndex((item) => item[0] === theme) + 1) + ' ' + label + '（' + group.length + '）');
    lines.push('');
    lines.push('> ' + blurb);
    lines.push('');
    lines.push('| id | 日期 | 级别 | 一句话 |');
    lines.push('| --- | --- | --- | --- |');
    for (const note of group) {
      lines.push('| ' + note.id + ' | ' + note.date + ' | ' + severityLabel(note.severity) + ' | ' + String(note.symptom).replace(/\|/g, '/').slice(0, 60) + ' |');
    }
    lines.push('');
    for (const note of group) {
      lines.push('### ' + note.id + ' · ' + note.date + ' · ' + String(note.symptom).slice(0, 68));
      lines.push('');
      lines.push('> 用户原话（' + (note.time || note.date) + '）：' + String(note.verbatim).replace(/\n/g, ' '));
      lines.push('');
      lines.push('- **现象**：' + note.symptom);
      lines.push('- **真因**：' + note.rootCause);
      lines.push('- **修复**：' + note.fix);
      lines.push('- **套件防线**：' + note.suiteChange);
      lines.push('- **证据**：' + (note.evidence || []).map((item) => '`' + item + '`').join(' · '));
      lines.push('- **门禁**：' + note.gate);
      lines.push('');
    }
  }
  lines.push('## 3. 事故 → 门禁映射（防再犯）');
  lines.push('');
  lines.push('| 事故 | 套件里对应的检查/文件 |');
  lines.push('| --- | --- |');
  for (const note of notes.filter((item) => item.severity === 'high')) {
    lines.push('| ' + note.id + ' | ' + String(note.gate).replace(/\|/g, '/') + ' |');
  }
  lines.push('');
  lines.push('## 4. 与阶段 B（千星象棋）的硬约束');
  lines.push('');
  lines.push('1. 先接入再游戏：A6 门禁全绿才写游戏代码（FN-011）；');
  lines.push('2. 每个功能点真机试玩 + 自检出图，再给用户试玩清单（FN-010/019/020/024/035）；');
  lines.push('3. 文本先过 1.45×字号+4；按钮六件套 + 三态（FN-001/002/003）；');
  lines.push('4. BGM 走服务端图 597，索引=bgm 资产 id（FN-005/006/007/008）；');
  lines.push('5. 用户给的素材必须用，不拿近似图形替代（FN-025）；');
  lines.push('6. 写自己的地图，生产图只读（FN-022）；手机+PC 双端逐屏（FN-026）。');
  lines.push('');
  lines.push('## 5. 维护');
  lines.push('');
  lines.push('- 新增事故：先落 `qianxing/knowledge/field-notes.json`（verbatim/rootCause/fix/evidence/gate 缺一不可），再跑 `--write`；');
  lines.push('- 校验：`node --test test/qianxing-field-notes.test.js`（字段/证据文件/统计/文档互锁）；');
  lines.push('- 引语只保留与判据相关的 ≤250 字摘录；会话原文与个人数据不入库。');
  lines.push('');
  return lines.join('\n');
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) runCli();

function runCli() {
const data = JSON.parse(readFileSync(JSON_PATH, 'utf8'));
const rendered = renderFieldNotes(data);
const args = process.argv.slice(2);
if (args.includes('--json')) {
  console.log(JSON.stringify({ ok: true, notes: data.notes.length, counts: data.counts }, null, 2));
} else if (args.includes('--write')) {
  writeFileSync(DOC_PATH, rendered);
  console.log('已生成 ' + path.relative(ROOT, DOC_PATH).replace(/\\/g, '/') + '（' + data.notes.length + ' 条）');
} else if (args.includes('--check')) {
  const current = existsSync(DOC_PATH) ? readFileSync(DOC_PATH, 'utf8') : '';
  if (current !== rendered) {
    console.error('docs/QIANXING-FIELD-NOTES.md 与 field-notes.json 不一致：请运行 node scripts/qianxing-field-notes.mjs --write');
    process.exitCode = 1;
  } else {
    console.log('field-notes 文档与 JSON 一致（' + data.notes.length + ' 条）');
  }
} else {
  console.log('用法：node scripts/qianxing-field-notes.mjs --write | --check | --json');
  process.exitCode = 2;
}
}
