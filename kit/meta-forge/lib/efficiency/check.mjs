// metaf eff check：效率门禁（contracts/CLI.md §3.10、contracts/FORMATS.md §19、ADR-0010 第 4 层）。
// evaluateEfficiency(ctx, {now}) 同时服务 metaf eff check 与 metaf check 的 tool-efficiency 检查：
//   - 未启用 efficiency（opt-in）→ null，调用方跳过（旧项目零影响）。
//   - 启用 → { status, ok, severity:'warning', messages:[{severity,path,message}], detail }。
// 口径：数据不足输出 unknown/info 不猜（禁止误报）；报告 bad → bad；预算/bench/finding/例外 → warning。
// 预算判定复用 analyze.statusOf（不重算规则），本模块只负责跨文件一致性与门禁文案。
import { isObject, pathExists, readJson, relPosix } from '../core/util.mjs';

import { readPlan, readReport, resolveBudgets, statusOf } from './analyze.mjs';
import { readBench } from './bench.mjs';
import { normalizeCommand } from './rules.mjs';

const DAY_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_WINDOW_DAYS = 7;
export const PLAN_STALE_DAYS = 10;
export const BENCH_STALE_DAYS = 7;
const MIN_CONTAINS_LENGTH = 12;
export const FIX_INGEST = 'metaf eff ingest';
export const FIX_REPORT = 'metaf eff report';

function rel(ctx, file) {
  if (!file) return null;
  return relPosix(ctx.root, file);
}

function timeOf(value) {
  if (value === undefined || value === null) return null;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : null;
}

// 与 advise 历史匹配同口径：归一化相等或一方包含另一方且长度 >= 12。
function sameCommand(a, b) {
  const left = normalizeCommand(String(a == null ? '' : a));
  const right = normalizeCommand(String(b == null ? '' : b));
  if (!left || !right) return false;
  if (left === right) return true;
  if (left.length < MIN_CONTAINS_LENGTH || right.length < MIN_CONTAINS_LENGTH) return false;
  return left.includes(right) || right.includes(left);
}

export function evaluateEfficiency(ctx, options = {}) {
  if (!ctx || !ctx.paths) return null;
  const config = isObject(ctx.config) ? ctx.config : {};
  const eff = isObject(config.efficiency) ? config.efficiency : null;
  if (!eff || eff.enabled !== true) return null;

  const nowMs = timeOf(options.now) || Date.now();
  const windowDays = Number.isFinite(Number(eff.windowDays)) && Number(eff.windowDays) > 0
    ? Number(eff.windowDays)
    : DEFAULT_WINDOW_DAYS;
  const reportStaleDays = Math.max(2 * windowDays, DEFAULT_WINDOW_DAYS);
  const warnings = [];
  const infos = [];
  const addWarning = (message, path) => warnings.push({ severity: 'warning', ...(path ? { path } : {}), message });
  const addInfo = (message, path) => infos.push({ severity: 'info', ...(path ? { path } : {}), message });

  // 1) 预算：config.efficiency 非法字段回退默认，但把 warning 暴露出来（不静默）。
  const budgetWarnings = [];
  let budgets = {};
  try {
    budgets = resolveBudgets(ctx, budgetWarnings) || {};
  } catch (err) {
    addWarning('读取 efficiency 预算失败：' + (err && err.message ? err.message : String(err)) + '（修复：检查 project/config.json 的 efficiency 段）', rel(ctx, ctx.paths.configFile));
  }
  for (const message of budgetWarnings) addWarning(String(message), rel(ctx, ctx.paths.configFile));

  // 2) 报告：缺失/过期/状态（状态复用 analyze.statusOf，不重算）。
  const reportPath = rel(ctx, ctx.paths.efficiencyReportFile);
  let reportStatus = null;
  const report = readReport(ctx);
  if (!report) {
    if (pathExists(ctx.paths.efficiencyCallsFile)) {
      addWarning('缺少效率报告 report.v1.json（修复：运行 ' + FIX_REPORT + '）', reportPath);
    } else {
      addInfo('尚无效率数据（calls.v1.jsonl 与 report.v1.json 都缺失；先运行 ' + FIX_INGEST + ' 采集）', reportPath);
    }
  } else {
    const generatedAt = timeOf(report.generatedAt);
    if (generatedAt === null) {
      addWarning('report.v1.json 的 generatedAt 非法（修复：重跑 ' + FIX_REPORT + '）', reportPath);
    } else if (nowMs - generatedAt > reportStaleDays * DAY_MS) {
      addWarning('效率报告已过期（生成于 ' + new Date(generatedAt).toISOString() + '，超过 ' + reportStaleDays + ' 天；修复：' + FIX_REPORT + '）', reportPath);
    }
    const statusResult = statusOf(report, budgets) || {};
    reportStatus = statusResult.status || report.status || 'unknown';
    const reasons = Array.isArray(statusResult.reasons) ? statusResult.reasons.filter(Boolean) : [];
    const reasonText = reasons.length ? '：' + reasons.slice(0, 3).join('；') : '';
    if (reportStatus === 'bad') {
      addWarning('效率报告判定 bad' + reasonText + '（修复：metaf eff plan --promote 后按结构动作修复）', reportPath);
    } else if (reportStatus === 'warn') {
      addWarning('效率报告判定 warn' + reasonText + '（修复：查看 project/efficiency/REPORT.md 的 top finding）', reportPath);
    } else if (reportStatus === 'unknown') {
      addInfo('样本不足' + reasonText + '，暂不判定（继续 ' + FIX_INGEST + ' 采集）', reportPath);
    }
  }

  // 3) 修复计划：open 项超过 10 天仍无 feedbackId。
  const plan = readPlan(ctx);
  const planPath = rel(ctx, ctx.paths.efficiencyPlanFile);
  if (plan && Array.isArray(plan.items)) {
    const stale = plan.items.filter((item) => {
      if (!isObject(item) || item.status !== 'open' || item.feedbackId) return false;
      const createdAt = timeOf(item.createdAt);
      return createdAt !== null && nowMs - createdAt > PLAN_STALE_DAYS * DAY_MS;
    });
    if (stale.length) {
      addWarning('修复计划有 ' + stale.length + ' 条 open finding 超过 ' + PLAN_STALE_DAYS + ' 天未关联反馈（如 ' + stale[0].id + '；修复：metaf eff plan --promote）', planPath);
    }
  }

  // 4) 默认命令预算 ↔ bench.v1.json 对照。
  const configBudgets = Array.isArray(eff.budgets)
    ? eff.budgets.filter((item) => isObject(item) && typeof item.cmd === 'string' && item.cmd.trim())
    : [];
  if (configBudgets.length) {
    const benchState = readBench(ctx);
    const benchPath = rel(ctx, benchState.path);
    if (!benchState.exists) {
      addWarning('config.efficiency.budgets 配置了 ' + configBudgets.length + ' 条默认命令预算，但缺少 bench.v1.json（修复：metaf eff bench --save -- <命令>）', benchPath);
    } else if (benchState.error) {
      addWarning('bench.v1.json 不可用：' + benchState.error + '（修复：重跑 metaf eff bench --save）', benchPath);
    } else {
      const bench = benchState.bench || {};
      const generatedAt = timeOf(bench.generatedAt);
      if (generatedAt === null) {
        addWarning('bench.v1.json 缺少合法的 generatedAt（修复：重跑 metaf eff bench --save）', benchPath);
      } else if (nowMs - generatedAt > BENCH_STALE_DAYS * DAY_MS) {
        addWarning('bench.v1.json 已过期（生成于 ' + new Date(generatedAt).toISOString() + '，超过 ' + BENCH_STALE_DAYS + ' 天；修复：metaf eff bench --save）', benchPath);
      }
      const items = Array.isArray(bench.items) ? bench.items.filter(isObject) : [];
      for (const budget of configBudgets) {
        const match = items.find((item) => sameCommand(item.command, budget.cmd));
        if (!match) {
          addWarning('预算命令 ' + budget.cmd + ' 在 bench.v1.json 中没有记录（修复：metaf eff bench --save -- ' + budget.cmd + '）', benchPath);
          continue;
        }
        if (match.ok === false) {
          const median = typeof match.medianMs === 'number' ? Math.round(match.medianMs) + 'ms' : '未知';
          addWarning('bench 预算回归：' + budget.cmd + ' 中位 ' + median + ' > 预算 ' + budget.budgetMs + 'ms（修复：优化命令或按 ADR 调整预算）', benchPath);
        }
      }
    }
  }

  // 5) 例外登记：reason 必填（FORMATS §19.5），缺 reason 不静默。
  const exceptionsPath = rel(ctx, ctx.paths.efficiencyExceptionsFile);
  const exceptionsRaw = readJson(ctx.paths.efficiencyExceptionsFile, null);
  if (exceptionsRaw !== null) {
    if (!isObject(exceptionsRaw) || !Array.isArray(exceptionsRaw.items)) {
      addWarning('exceptions.json 不是合法例外文件（需要 {schemaVersion, items:[]}；修复：按 FORMATS §19.5 修正）', exceptionsPath);
    } else {
      exceptionsRaw.items.forEach((item, index) => {
        if (!isObject(item)) {
          addWarning('exceptions.json items[' + index + '] 不是对象（修复：按 FORMATS §19.5 修正）', exceptionsPath);
          return;
        }
        const reason = typeof item.reason === 'string' ? item.reason.trim() : '';
        if (!reason) {
          const label = typeof item.pattern === 'string' && item.pattern.trim() ? item.pattern : 'items[' + index + ']';
          addWarning('例外登记缺少 reason：' + label + '（修复：补 reason 说明为什么必须前台执行）', exceptionsPath);
        }
      });
    }
  }

  // 6) 状态与 detail（detail 是 fallback 摘要，字段名固定）。
  const status = reportStatus === 'bad' ? 'bad' : warnings.length ? 'warn' : infos.length ? 'unknown' : 'ok';
  const ok = status === 'ok' || status === 'unknown';
  const summary = report && isObject(report.summary) ? report.summary : null;
  const openFindings = plan && Array.isArray(plan.items)
    ? plan.items.filter((item) => isObject(item) && item.status === 'open').length
    : 0;
  const detailParts = [report ? '报告 ' + (report.status || 'unknown') + ' · ' + (report.generatedAt || '未知时间') : '报告缺失'];
  if (summary) {
    detailParts.push('shellCalls ' + (Number.isFinite(Number(summary.shellCalls)) ? Number(summary.shellCalls) : 0));
    if (Number.isFinite(Number(summary.slowRatio))) detailParts.push('慢调用率 ' + Math.round(Number(summary.slowRatio) * 1000) / 10 + '%');
  }
  detailParts.push('开放 finding ' + openFindings);
  return {
    status,
    ok,
    severity: 'warning',
    messages: [...warnings, ...infos],
    detail: detailParts.join(' · ')
  };
}
