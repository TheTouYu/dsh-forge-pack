import { readFileSync } from 'node:fs';

import { runtimeError } from '../../core/errors.mjs';

// 通用 JSONL 数据源（--source jsonl --in <file>）：任意 harness/CI 导出的工具调用记录。
// 接受 FORMATS §19.1 完整记录或最小别名 {tool, cmd, ts, durationMs, exit}；非法行 warning 跳过，不中断。
// 本函数只做“逐行 JSON 解析”，字段规范化由 telemetry.normalizeRecord 负责（避免循环依赖）。
export function readRecords(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    throw runtimeError('读取通用 JSONL 输入失败：' + String(file) + '（修复：确认 --in 指向可读的工具调用记录文件）');
  }
  const warnings = [];
  const records = [];
  const trimmedText = text.trim();
  if (!trimmedText) return { records, warnings };

  // 兼容整体一个 JSON 数组的导出（不是 JSONL 时也尽量能吃）。
  if (trimmedText.startsWith('[')) {
    try {
      const parsedArray = JSON.parse(trimmedText);
      if (Array.isArray(parsedArray)) {
        for (const item of parsedArray) {
          if (item && typeof item === 'object' && !Array.isArray(item)) records.push(item);
          else warnings.push('JSON 数组中有非对象元素，已跳过');
        }
        return { records, warnings };
      }
    } catch (err) {
      warnings.push('整体 JSON 解析失败，按 JSONL 逐行解析');
    }
  }

  let lineNo = 0;
  for (const line of text.split(/\r?\n/)) {
    lineNo += 1;
    const trimmed = line.trim();
    if (!trimmed) continue;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      warnings.push('第 ' + lineNo + ' 行非法 JSON，已跳过');
      continue;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      warnings.push('第 ' + lineNo + ' 行不是 JSON 对象，已跳过');
      continue;
    }
    records.push(parsed);
  }
  return { records, warnings };
}
