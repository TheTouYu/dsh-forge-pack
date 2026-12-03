// 迭代日志：project/journal/YYYY-MM-DD-<retro-id>.md（追加式，单篇 ≤20 行）。
import { join } from 'node:path';
import { countLines, dateStampFromRetroId, isoNow } from './data.mjs';

const MAX_JOURNAL_LINES = 20;

export function journalFileFor(ctx, retroId) {
  const date = dateStampFromRetroId(retroId) || isoNow().slice(0, 10);
  return join(ctx.paths.journal, date + '-' + retroId + '.md');
}

export function renderJournal(retro) {
  const lines = [];
  lines.push('# ' + dateStampFromRetroId(retro.id) + ' · ' + retro.id + ' · ' + retro.summary);
  lines.push('');
  const range = retro.range || {};
  lines.push('- 范围：' + (range.from || '[-init]') + '..' + (range.to || 'HEAD') + ' · commits ' + (retro.commits ?? 0));
  lines.push('- 完成：');
  const completed = (retro.completed || []).slice(0, 6);
  if (!completed.length) lines.push('  - （无记录）');
  for (const item of completed) lines.push('  - ' + item);
  if (retro.frictions && retro.frictions.length) {
    lines.push('- 摩擦：');
    for (const item of retro.frictions.slice(0, 3)) {
      lines.push('  - ' + item.tag + '（' + item.severity + '）：' + item.detail);
    }
  }
  if (retro.decisions && retro.decisions.length) {
    lines.push('- 决策：' + retro.decisions.slice(0, 4).join(' / '));
  }
  if (retro.metrics && Object.keys(retro.metrics).length) {
    lines.push('- 指标：' + Object.entries(retro.metrics).slice(0, 3).map(([key, value]) => key + '=' + value).join(' · '));
  }
  if (retro.next && retro.next.length) {
    lines.push('- 下一步：');
    for (const item of retro.next.slice(0, 4)) lines.push('  - ' + item);
  }
  if (retro.relatedFeedback && retro.relatedFeedback.length) {
    lines.push('- 关联反馈：' + retro.relatedFeedback.join(', '));
  }
  lines.push('- 生成：node bin/metaf.mjs retro · ' + (retro.generatedAt || ''));
  while (lines.length > MAX_JOURNAL_LINES) {
    // 优先删“完成”与“下一步”的细节行，保留头尾。
    const target = lines.findIndex((line, index) => index > 5 && line.startsWith('  - ') && !lines[index - 1]?.startsWith('- 关联'));
    if (target < 0) break;
    lines.splice(target, 1);
  }
  return lines.slice(0, MAX_JOURNAL_LINES).join('\n') + '\n';
}

export function appendJournal(ctx, retro) {
  const file = journalFileFor(ctx, retro.id);
  const text = renderJournal(retro);
  ctx.writeText(file, text);
  return { file, text, lines: countLines(text) };
}
