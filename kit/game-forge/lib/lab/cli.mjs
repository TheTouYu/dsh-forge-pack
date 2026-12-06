import { existsSync, statSync } from 'node:fs';

import { loadRepo } from './context.mjs';
import { LabError, usageError } from './errors.mjs';
import { checkHandoff, handoffPrompt, writeHandoff } from './handoff.mjs';
import { generateReport, syncExperience } from './lab.mjs';
import { writeContextPack } from './pack.mjs';
import { addFeedback, closeFeedback, findFeedback, linkFeedback, listFeedback, triageFeedback } from './feedback.mjs';
import { createRetro } from './retro.mjs';
import { buildStatus } from './status.mjs';
import { DELEGATED_COMMANDS, describeBackend, forwardToMetaf, resolveBackend, resolveMetaf } from './metaf.mjs';
import { claimTask, closeTask, createTask, findTask, listTasks } from './tasks.mjs';
import { walkFiles } from './util.mjs';

const GLOBAL_HELP = `forge — Forge Lab OS CLI（会话记忆 / 交接 / 任务 / 契约检查 / 经验回流）

用法：forge [--repo <dir>] [--json] [--quiet] <命令> [选项]

全局选项：
  --repo <dir>   指定仓库（默认从 cwd 向上查找 project/config.json）
  --backend <b>  Lab OS 后端：builtin（默认）| metaf | auto；见 forge lab backend
  --json         机器可读 JSON 输出
  --quiet        只输出错误
  -h, --help     显示帮助

命令：
  status                                当前阶段 / 目标 / 下一步 / 任务 / 健康（≤40 行，不写文件）
  handoff [--check] [--prompt]          生成 HANDOFF.md + HANDOFF.json；--check 校验；--prompt 打印开场白
  retro [--notes s] [--next s]... [--friction "tag: detail"]... [--feedback F-...]... [--no-share]
                                        写 project/retro/ + journal，更新 state
  feedback add --summary s [--verbatim s | --verbatim-file p] [--source s] [--channel s]
               [--tag t]... [--severity s] [--evidence p]... [--force]
                                        记录项目反馈到 project/feedback/<id>.json
  feedback list [--status open|all|triaged|planned|fixed|wontfix|duplicate] [--tag t] [--severity s]
  feedback show <id>                   查看单条反馈
  feedback triage <id> --status triaged|planned|wontfix [--task T-...]... [--note s]
  feedback close <id> --resolution s [--status fixed|wontfix|duplicate] [--task T-...]... [--commit h] [--verified-by s]
  feedback link <id> (--task T-... | --retro R-...)...
                                        反馈 ↔ 任务/复盘 双向关联
  task new --title s [--role s] [--goal s] [--scope p]... [--acceptance s]... [--depends id]...
           [--feedback F-...]... [--branch s] [--worktree p]
  task list [--status open|all]         列出任务
  task claim <id> --owner <name>        认领任务
  task close <id> [--result s]          关闭任务
  task pack <id> [--out p]              生成任务上下文包（≤120 行）并打印 spawn prompt
  check [--update-api] [--update-budgets]
                                        运行契约检查（lib/checks runChecks）
  lab sync                              同步各游戏 retro 到 experience/records 并生成 REPORT.md
  lab report                            只重生成 experience/REPORT.md
  lab backend [--verify]                查看/验证 Lab OS 后端（metaf 上游是否可用）
  experience scan <game-dir> [--gate]   体验门禁扫描（叙事接线/角色差异/成长/演出/验收证据）
  qianxing <子命令>                     千星奇域适配：host detect | scaffold | build | validate

退出码：0 成功 · 1 校验失败 · 2 用法错误 · 3 千星模块缺失
`;

const COMMAND_HELP = {
  status: `用法：forge status [--json] [--quiet]

输出当前阶段、目标、下一步、开放任务、健康与债务；不写文件，≤40 行。`,
  handoff: `用法：forge handoff [--check | --prompt] [--json] [--quiet]

无参数：生成 HANDOFF.md + HANDOFF.json（由 project/ 数据生成，不要手改）。
  --check   校验 §4 标题顺序、行数、占位符、git head；失败 exit 1
  --prompt  只打印「## 0. 新会话开场白」块（≤12 行）`,
  retro: `用法：forge retro [--notes s] [--next s]... [--friction "tag: detail"]... [--feedback F-...]... [--no-share]

写 project/retro/<id>.json + project/journal/YYYY-MM-DD-<id>.md，更新 state.updatedAt 与 nextActions。
  --notes      一句话总结
  --next       下一条 next action（可多次，去重 ≤6）
  --friction   tag: detail（tag 取值 context|api|perf|docs|tooling|content|team|product|ux|balance|data|liveops|perception|growth）
  --feedback   关联反馈 id（可多次），写入 relatedFeedback 并回填 feedback.relatedRetros
  --no-share   不把记录复制到 lab.toolkitPath 指向的 toolkit experience/records`,
  feedback: `用法：
  forge feedback add --summary s [--verbatim s | --verbatim-file p] [--source s] [--channel s]
                     [--tag t]... [--severity low|med|high] [--evidence p]... [--force]
  forge feedback list [--status open|all|triaged|planned|fixed|wontfix|duplicate] [--tag t] [--severity s] [--json]
  forge feedback show <id> [--json]
  forge feedback triage <id> --status triaged|planned|wontfix [--task T-...]... [--note s]
  forge feedback close <id> --resolution s [--status fixed|wontfix|duplicate] [--task T-...]... [--commit h] [--verified-by s]
  forge feedback link <id> (--task T-... | --retro R-...)...

反馈写入 project/feedback/<id>.json（schema 见 docs/LAB_OS.md §5.6）。
  --source      player|user|test|telemetry|support|team（默认 user；玩家原话用 player）
  --channel     session|voice|chat|export|issue|review（默认 session）
  --tag         ux|perception|balance|data|liveops|perf|content|ai|team|tooling|docs|api|context|other（至少 1 个，默认 other）
  --severity    low|med|high（默认 med）；list 默认只看未关闭（open/triaged/planned）
  --evidence    证据路径（可多次，只读）；--verbatim-file 从文件读玩家原话
  重复 fingerprint（summary 归一化 + 首个 tag）默认只 warning 不新增，--force 强制记录。`,
  task: `用法：
  forge task new --title s [--role s] [--goal s] [--scope p]... [--acceptance s]... [--depends id]...
                 [--feedback F-...]... [--branch s] [--worktree p]
  forge task list [--status open|all] [--json]
  forge task claim <id> --owner <name>
  forge task close <id> [--result s]
  forge task pack <id> [--out p] [--json]

任务卡写入 project/tasks/<id>.json；--feedback 双向关联反馈（任务 relatedFeedback[] ↔ 反馈 relatedTasks[]）；
pack 生成 project/tasks/<id>.context.md（≤120 行）并打印 spawn prompt。`,
  check: `用法：forge check [--update-api] [--update-budgets] [--json]

调用 lib/checks 的 runChecks(ctx)；输出每项检查结果，失败 exit 1。`,
  lab: `用法：forge lab sync [--json]
      forge lab report [--json]

sync：读 lab.config.json，把各游戏 project/retro/*.json 去重同步到 experience/records，并生成 experience/REPORT.md。
report：只重生成 experience/REPORT.md。`,
  experience: `用法：forge experience scan <game-dir> [--json] [--gate]

对游戏目录做只读体验门禁扫描（叙事接线/角色差异/成长/演出/验收证据）。
  --json  只输出 JSON 报告
  --gate  P0 > 0 时退出码 1（默认始终 0）；目录不存在退出码 2
不写被测项目：只读源码、package.json、test/ 与 acceptance 配置，不执行项目代码。`,
  qianxing: `用法：forge qianxing <子命令> [选项]

  host detect [--host <dir>]              探测宿主 xgenshin-ts（位置/commit/构建状态/CLI 命令面）
  scaffold <game-dir> [--write]           生成千星适配 spec（qianxing/spec.json）
  build <game-dir> [--out <dir>] [--host <dir>] [--compile]
                                          编译千星工程包（蓝图/手册/客户端控件/Lua/xgenshin-ts 工程）
  validate <game-dir> [--blueprint <path>] [--out <dir>] [--gate]
                                          校验蓝图；--gate 失败退出码 1
  shapefit <子命令> [选项]                图元拟合：doctor | fit | gia | lua | validate
                                          （帮助：node qianxing/shapefit/cli.mjs --help）

模块缺失或宿主不可用返回结构化结果；退出码 0 成功 · 1 校验失败 · 2 用法错误 · 3 模块缺失。`,
};

function commandHelp(command) {
  return COMMAND_HELP[command] ?? GLOBAL_HELP;
}

export function parseArgs(argv) {
  const parsed = { repo: null, json: false, quiet: false, help: false, command: null, backend: null, rest: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '-h' || token === '--help') {
      parsed.help = true;
      continue;
    }
    if (token === '--json') {
      parsed.json = true;
      continue;
    }
    if (token === '--quiet') {
      parsed.quiet = true;
      continue;
    }
    if (token === '--repo') {
      const value = argv[index + 1];
      if (!value) throw usageError('--repo 需要一个目录参数');
      parsed.repo = value;
      index += 1;
      continue;
    }
    if (token.startsWith('--repo=')) {
      parsed.repo = token.slice('--repo='.length);
      continue;
    }
    if (token === '--backend') {
      const value = argv[index + 1];
      if (!value) throw usageError('--backend 需要一个参数（builtin | metaf | auto）');
      parsed.backend = value;
      index += 1;
      continue;
    }
    if (token.startsWith('--backend=')) {
      parsed.backend = token.slice('--backend='.length);
      continue;
    }
    if (token.startsWith('-') && token !== '-') {
      if (parsed.command === null && !parsed.help) {
        throw usageError(`未知全局选项：${token}（命令选项放在子命令后，运行 forge --help 查看用法）`);
      }
      parsed.rest.push(token);
      continue;
    }
    if (parsed.command === null) {
      parsed.command = token;
      continue;
    }
    parsed.rest.push(token);
  }
  return parsed;
}

function parseFlags(args, spec, command) {
  const values = {};
  const positionals = [];
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index];
    if (token === '--') {
      positionals.push(...args.slice(index + 1));
      break;
    }
    if (token.startsWith('--')) {
      const equals = token.indexOf('=');
      const name = equals === -1 ? token.slice(2) : token.slice(2, equals);
      const inline = equals === -1 ? undefined : token.slice(equals + 1);
      const kind = spec[name];
      if (!kind) throw usageError(`未知选项 --${name}（${command}）`);
      if (kind === 'boolean') {
        if (inline !== undefined) throw usageError(`--${name} 是布尔选项，不接受值`);
        values[name] = true;
        continue;
      }
      const value = inline !== undefined ? inline : args[++index];
      if (value === undefined) throw usageError(`--${name} 需要参数值（${command}）`);
      if (kind === 'multi') {
        if (!Array.isArray(values[name])) values[name] = [];
        values[name].push(value);
      } else {
        values[name] = value;
      }
      continue;
    }
    positionals.push(token);
  }
  return { values, positionals };
}

function emitWarnings(repo, writeErr, quiet) {
  if (quiet) return;
  for (const warning of repo.warnings ?? []) writeErr(`⚠ ${warning}\n`);
}

function jsonLine(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function formatExperienceScan(result) {
  const lines = [];
  lines.push(`experience scan · ${result.root}`);
  lines.push(`P0 ${result.summary.p0} · P1 ${result.summary.p1} · P2 ${result.summary.p2}（${result.findings.length} findings）`);
  for (const finding of result.findings) {
    lines.push(`[${finding.severity}] ${finding.category}${finding.file ? ` · ${finding.file}` : ''}`);
    lines.push(`  ${finding.message}`);
    if (finding.evidence) {
      const raw = JSON.stringify(finding.evidence);
      lines.push(`  evidence: ${raw.length > 320 ? `${raw.slice(0, 320)}…` : raw}`);
    }
    lines.push(`  fix: ${finding.fixHint}`);
  }
  lines.push(result.summary.p0 > 0 ? '结果：体验门禁不通过（P0 > 0）' : '结果：体验门禁通过（P0 = 0）');
  return lines.join('\n');
}

async function dispatchExperience({ parsed, json, out, jsonOut }) {
  const subcommand = parsed.rest[0];
  const subRest = parsed.rest.slice(1);
  if (!subcommand) throw usageError('experience 需要子命令：scan（运行 forge experience --help 查看用法）');
  if (subcommand === 'scan') {
    const { values, positionals } = parseFlags(subRest, { gate: 'boolean' }, 'experience scan');
    const target = positionals[0];
    if (!target) throw usageError('experience scan 需要游戏目录：forge experience scan <game-dir> [--json] [--gate]');
    if (positionals.length > 1) throw usageError(`experience scan 只接受一个目录参数：${positionals.join(' ')}`);
    if (!existsSync(target) || !statSync(target).isDirectory()) throw new LabError(`目录不存在：${target}`, 2);
    const { scanExperience } = await import('../experience/scan.mjs');
    let result;
    try {
      result = scanExperience(target);
    } catch (error) {
      if (error?.exitCode === 2) throw new LabError(error.message, 2);
      throw error;
    }
    if (json) jsonOut(result);
    else out(formatExperienceScan(result));
    return values.gate && result.summary.p0 > 0 ? 1 : 0;
  }
  throw usageError(`未知 experience 子命令：${subcommand}（支持 scan）`);
}

async function dispatchQianxing({ parsed, json, out, jsonOut, writeErr }) {
  const { main: qianxingMain } = await import('../../qianxing/cli.mjs');
  return await qianxingMain(parsed.rest, { json, out, jsonOut, writeErr });
}

async function dispatch({ parsed, repo, json, quiet, out, jsonOut, writeErr }) {
  const command = parsed.command;
  const rest = parsed.rest;

  if (command === 'status') {
    const { positionals } = parseFlags(rest, {}, 'status');
    if (positionals.length > 0) throw usageError(`status 不接受参数：${positionals.join(' ')}`);
    const result = buildStatus(repo);
    if (json) jsonOut(result.data);
    else out(result.lines.join('\n'));
    return 0;
  }

  if (command === 'handoff') {
    const { values, positionals } = parseFlags(rest, { check: 'boolean', prompt: 'boolean' }, 'handoff');
    if (positionals.length > 0) throw usageError(`handoff 不接受参数：${positionals.join(' ')}`);
    if (values.check && values.prompt) throw usageError('handoff --check 与 --prompt 不能同时使用');
    if (values.check) {
      const result = checkHandoff(repo);
      if (json) {
        jsonOut({ ok: result.ok, lines: result.lines, head: repo.git.head, errors: result.errors, warnings: result.warnings });
      } else {
        for (const warning of result.warnings) writeErr(`⚠ ${warning.path}：${warning.message}\n`);
        if (result.ok) {
          out(`✓ HANDOFF.md 校验通过（${result.lines} 行，head ${repo.git.head ?? '无'}）`);
        } else {
          out('✗ HANDOFF.md 校验失败：');
          for (const error of result.errors) out(`  - ${error.path}：${error.message}`);
        }
      }
      return result.ok ? 0 : 1;
    }
    if (values.prompt) {
      out(handoffPrompt(repo));
      return 0;
    }
    const generated = writeHandoff(repo);
    if (json) {
      jsonOut({
        generated: true,
        files: { markdown: 'HANDOFF.md', json: 'HANDOFF.json' },
        lines: generated.lines,
        tokenEstimate: generated.tokenEstimate,
        gitHead: repo.git.head,
      });
    } else {
      out(`已生成 HANDOFF.md / HANDOFF.json（${generated.lines} 行 / token≈${generated.tokenEstimate}）；运行 node bin/forge.mjs handoff --check 自检。`);
    }
    return 0;
  }

  if (command === 'retro') {
    const { values, positionals } = parseFlags(
      rest,
      { notes: 'string', next: 'multi', friction: 'multi', feedback: 'multi', 'no-share': 'boolean' },
      'retro',
    );
    if (positionals.length > 0) throw usageError(`retro 不接受参数：${positionals.join(' ')}`);
    const result = createRetro(repo, {
      notes: values.notes,
      next: values.next,
      friction: values.friction,
      feedback: values.feedback,
      noShare: Boolean(values['no-share']),
    });
    for (const warning of result.warnings) writeErr(`⚠ ${warning}\n`);
    if (json) {
      jsonOut({
        retro: result.retro,
        files: { retro: result.retroPath, journal: result.journalPath, state: result.statePath, shared: result.shared },
        counts: result.counts,
      });
    } else {
      out(`retro ${result.retro.id} 已写入 ${result.retroPath}（${result.counts.commits} commits / ${result.counts.frictions} frictions / next ${result.counts.next}）；journal：${result.journalPath}`);
      if (result.shared) out(`已共享到 ${result.shared}`);
    }
    return 0;
  }

  if (command === 'feedback') {
    const subcommand = rest[0];
    const subRest = rest.slice(1);
    if (!subcommand) {
      throw usageError('feedback 需要子命令：add|list|show|triage|close|link（运行 forge feedback --help 查看用法）');
    }
    const readId = (positionals) => {
      const id = positionals[0];
      if (!id) throw usageError(`feedback ${subcommand} 需要反馈 id：forge feedback ${subcommand} <F-...>`);
      if (positionals.length > 1) throw usageError(`feedback ${subcommand} 只接受一个反馈 id：${positionals.join(' ')}`);
      return id;
    };
    if (subcommand === 'add') {
      const { values, positionals } = parseFlags(subRest, {
        summary: 'string',
        verbatim: 'string',
        'verbatim-file': 'string',
        source: 'string',
        channel: 'string',
        tag: 'multi',
        severity: 'string',
        evidence: 'multi',
        force: 'boolean',
      }, 'feedback add');
      if (positionals.length > 0) throw usageError(`feedback add 不接受位置参数：${positionals.join(' ')}`);
      const result = addFeedback(repo, values);
      if (result.warning) writeErr(`⚠ ${result.warning}\n`);
      if (json) jsonOut(result.feedback);
      else if (result.duplicate) out(`已存在 ${result.feedback.id} · ${result.feedback.summary}（重复 fingerprint，未新增；--force 强制记录）`);
      else out(`已记录 ${result.feedback.id} · ${result.feedback.summary}`);
      return 0;
    }
    if (subcommand === 'list') {
      const { values, positionals } = parseFlags(subRest, { status: 'string', tag: 'string', severity: 'string' }, 'feedback list');
      if (positionals.length > 0) throw usageError(`feedback list 不接受位置参数：${positionals.join(' ')}`);
      const result = listFeedback(repo, values);
      if (json) {
        jsonOut({ filter: result.filter, count: result.count, feedbacks: result.feedbacks });
      } else {
        const label = result.filter.status === 'open' ? 'open/triaged/planned' : result.filter.status;
        out(`反馈（${label}）：${result.count} 条`);
        if (result.count === 0) {
          out('- 无匹配反馈；用 node bin/forge.mjs feedback add --summary "..." --tag ux 记录');
        } else {
          for (const item of result.feedbacks) {
            const summary = item.summary.length > 40 ? `${item.summary.slice(0, 40)}…` : item.summary;
            out(`- ${item.id} · ${item.severity} · ${item.status} · ${(item.tags ?? []).join(',')} · ${summary} · 任务 ${(item.relatedTasks ?? []).length}`);
          }
        }
      }
      return 0;
    }
    if (subcommand === 'show') {
      const { positionals } = parseFlags(subRest, {}, 'feedback show');
      const feedback = findFeedback(repo, readId(positionals));
      if (json) {
        jsonOut(feedback);
      } else {
        out(`${feedback.id} · ${feedback.severity} · ${feedback.status} · ${feedback.source}/${feedback.channel}`);
        out(`- 摘要：${feedback.summary}`);
        if (feedback.verbatim) out(`- 原话：${feedback.verbatim.replace(/\n/g, ' ')}`);
        out(`- tags：${(feedback.tags ?? []).join(', ')}`);
        out(`- 关联任务：${(feedback.relatedTasks ?? []).join(', ') || '无'}；关联复盘：${(feedback.relatedRetros ?? []).join(', ') || '无'}`);
        if ((feedback.evidence ?? []).length > 0) {
          out(`- 证据：${feedback.evidence.map((item) => `${item.path}${item.note ? `（${item.note}）` : ''}`).join('；')}`);
        }
        if (feedback.resolution) {
          out(`- 结论：${feedback.resolution.summary}${feedback.resolution.commit ? ` · commit ${feedback.resolution.commit}` : ''}${feedback.resolution.verifiedBy ? ` · 验收 ${feedback.resolution.verifiedBy}` : ''}`);
        }
        if (feedback.fingerprint) out(`- fingerprint：${feedback.fingerprint}`);
      }
      return 0;
    }
    if (subcommand === 'triage') {
      const { values, positionals } = parseFlags(subRest, { status: 'string', task: 'multi', note: 'string' }, 'feedback triage');
      const feedback = triageFeedback(repo, readId(positionals), values);
      if (json) jsonOut(feedback);
      else out(`${feedback.id} 已更新：${feedback.status}${(feedback.relatedTasks ?? []).length > 0 ? `（关联任务 ${feedback.relatedTasks.length}）` : ''}`);
      return 0;
    }
    if (subcommand === 'close') {
      const { values, positionals } = parseFlags(subRest, {
        status: 'string',
        resolution: 'string',
        task: 'multi',
        commit: 'string',
        'verified-by': 'string',
      }, 'feedback close');
      const feedback = closeFeedback(repo, readId(positionals), values);
      if (json) jsonOut(feedback);
      else out(`${feedback.id} 已关闭（${feedback.status}）：${feedback.resolution.summary}`);
      return 0;
    }
    if (subcommand === 'link') {
      const { values, positionals } = parseFlags(subRest, { task: 'multi', retro: 'multi' }, 'feedback link');
      const feedback = linkFeedback(repo, readId(positionals), values);
      if (json) jsonOut(feedback);
      else {
        const parts = [];
        if ((feedback.relatedTasks ?? []).length > 0) parts.push(`任务 ${feedback.relatedTasks.join(', ')}`);
        if ((feedback.relatedRetros ?? []).length > 0) parts.push(`复盘 ${feedback.relatedRetros.join(', ')}`);
        out(`${feedback.id} 已关联：${parts.join('；')}`);
      }
      return 0;
    }
    throw usageError(`未知 feedback 子命令：${subcommand}（支持 add|list|show|triage|close|link）`);
  }

  if (command === 'task') {
    const subcommand = rest[0];
    const subRest = rest.slice(1);
    if (!subcommand) {
      throw usageError('task 需要子命令：new|list|claim|close|pack（运行 forge task --help 查看用法）');
    }
    if (subcommand === 'new') {
      const { values, positionals } = parseFlags(subRest, {
        title: 'string',
        role: 'string',
        goal: 'string',
        scope: 'multi',
        acceptance: 'multi',
        depends: 'multi',
        feedback: 'multi',
        branch: 'string',
        worktree: 'string',
      }, 'task new');
      if (positionals.length > 0) throw usageError(`task new 不接受位置参数：${positionals.join(' ')}`);
      const task = createTask(repo, values);
      if (json) jsonOut(task);
      else out(`已创建任务 ${task.id}：${task.title}（project/tasks/${task.id}.json）`);
      return 0;
    }
    if (subcommand === 'list') {
      const { values, positionals } = parseFlags(subRest, { status: 'string' }, 'task list');
      if (positionals.length > 0) throw usageError(`task list 不接受位置参数：${positionals.join(' ')}`);
      const status = values.status ?? 'open';
      if (!['open', 'all'].includes(status)) throw usageError('task list --status 只能是 open|all');
      const tasks = listTasks(repo, { status });
      if (json) {
        jsonOut({ status, count: tasks.length, tasks });
      } else if (tasks.length === 0) {
        out(`任务（${status}）：0 个\n- 无匹配任务；用 node bin/forge.mjs task new --title "..." 创建`);
      } else {
        out(`任务（${status}）：${tasks.length} 个`);
        for (const task of tasks) {
          const owner = task.owner ? ` · ${task.owner}` : '';
          const role = task.role ? ` · ${task.role}` : '';
          out(`- ${task.id} [${task.status}] ${task.title}${role}${owner}`);
        }
      }
      return 0;
    }
    if (subcommand === 'claim') {
      const { values, positionals } = parseFlags(subRest, { owner: 'string' }, 'task claim');
      const id = positionals[0];
      if (!id) throw usageError('task claim 需要任务 id：forge task claim <id> --owner <name>');
      if (positionals.length > 1) throw usageError(`task claim 只接受一个任务 id：${positionals.join(' ')}`);
      const task = claimTask(repo, id, values.owner);
      if (json) jsonOut(task);
      else out(`任务 ${task.id} 已被 ${task.owner} claim`);
      return 0;
    }
    if (subcommand === 'close') {
      const { values, positionals } = parseFlags(subRest, { result: 'string' }, 'task close');
      const id = positionals[0];
      if (!id) throw usageError('task close 需要任务 id：forge task close <id> [--result s]');
      if (positionals.length > 1) throw usageError(`task close 只接受一个任务 id：${positionals.join(' ')}`);
      const task = closeTask(repo, id, values.result);
      if (json) jsonOut(task);
      else out(`任务 ${task.id} 已关闭${task.result ? `：${task.result}` : ''}`);
      return 0;
    }
    if (subcommand === 'pack') {
      const { values, positionals } = parseFlags(subRest, { out: 'string' }, 'task pack');
      const id = positionals[0];
      if (!id) throw usageError('task pack 需要任务 id：forge task pack <id> [--out p]');
      if (positionals.length > 1) throw usageError(`task pack 只接受一个任务 id：${positionals.join(' ')}`);
      const task = findTask(repo, id);
      const pack = writeContextPack(repo, task, { out: values.out });
      if (json) {
        jsonOut({
          task: task.id,
          path: pack.relativePath,
          lines: pack.lines,
          tokenEstimate: pack.tokenEstimate,
          markdown: pack.markdown,
          spawnPrompt: pack.spawnPrompt,
        });
      } else {
        out(`已写入 ${pack.relativePath}（${pack.lines} 行 / token≈${pack.tokenEstimate ?? pack.tokenEstimate}）`);
        out('');
        out(pack.spawnPrompt);
      }
      return 0;
    }
    throw usageError(`未知 task 子命令：${subcommand}（支持 new|list|claim|close|pack）`);
  }

  if (command === 'check') {
    const { values, positionals } = parseFlags(rest, { 'update-api': 'boolean', 'update-budgets': 'boolean' }, 'check');
    if (positionals.length > 0) throw usageError(`check 不接受参数：${positionals.join(' ')}`);
    const { runChecks } = await import('../checks/index.mjs');
    const updateApi = Boolean(values['update-api']);
    const updateBudgets = Boolean(values['update-budgets']);
    const checkContext = {
      root: repo.root,
      repo: repo.toolkit?.root ?? (repo.config.kind === 'toolkit' ? repo.root : null),
      config: repo.config,
      state: repo.state,
      readJson: (rel) => repo.readJson(rel),
      readText: (rel) => repo.readText(rel),
      listFiles: (rel = '.') => walkFiles(repo.absPath(rel), { relativeTo: repo.root }).sort((a, b) => a.localeCompare(b)),
      options: { updateApi, updateBudgets },
      updateApi,
      updateBudgets,
    };
    const result = await runChecks(checkContext);
    if (!result || !Array.isArray(result.checks)) {
      throw new LabError('runChecks 返回结构无效：需要 {ok, checks, errors, warnings}', 1);
    }
    if (json) {
      jsonOut(result);
    } else {
      out(`forge check · ${repo.config.name}（${repo.config.kind}）`);
      for (const check of result.checks) out(`${check.ok ? '✓' : '✗'} ${check.id}：${check.detail ?? ''}`);
      for (const warning of result.warnings ?? []) writeErr(`⚠ ${typeof warning === 'string' ? warning : `${warning.id ?? ''} ${warning.detail ?? warning.message ?? ''}`}\n`);
      for (const error of result.errors ?? []) out(`✗ ${typeof error === 'string' ? error : `${error.id ?? ''} ${error.detail ?? error.message ?? ''}`}`);
      out(result.ok ? '结果：ok' : `结果：失败（${(result.errors ?? []).length} errors / ${(result.warnings ?? []).length} warnings）`);
    }
    return result.ok ? 0 : 1;
  }

  if (command === 'lab') {
    const subcommand = rest[0];
    const subRest = rest.slice(1);
    if (!subcommand) throw usageError('lab 需要子命令：sync|report|backend（运行 forge lab --help 查看用法）');
    if (subcommand === 'backend') {
      const { values } = parseFlags(subRest, { verify: 'boolean' }, 'lab backend');
      const backend = resolveBackend({ backend: parsed.backend, root: repo.root, env: process.env });
      const upstream = backend.metaf || resolveMetaf({ root: repo.root, env: process.env });
      const view = { ...backend, metaf: upstream };
      if (json) {
        jsonOut({
          ok: backend.ok,
          backend: backend.name,
          requested: backend.requested || null,
          metaf: upstream ? { ok: upstream.ok, bin: upstream.bin, version: upstream.version, source: upstream.source, remedy: upstream.remedy || null } : null,
          delegatedCommands: DELEGATED_COMMANDS,
        });
      } else {
        for (const line of describeBackend(view)) out(line);
      }
      if (!backend.ok) return 2;
      if (values.verify) {
        if (!upstream || !upstream.ok) {
          writeErr('forge lab backend --verify：metaf 不可用，无法验证\n');
          return 2;
        }
        const probe = forwardToMetaf({ bin: upstream.bin, root: repo.root, argv: ['status', '--json'], cwd: repo.root });
        if (probe.status !== 0) {
          writeErr('forge lab backend --verify 失败：metaf status 退出码 ' + probe.status + '\n' + (probe.stderr || ''));
          return probe.status;
        }
        let parsedProbe = null;
        try {
          parsedProbe = JSON.parse(probe.stdout);
        } catch {
          parsedProbe = null;
        }
        if (json) jsonOut({ ok: true, verified: true, status: parsedProbe });
        else out('metaf status：ok' + (parsedProbe && parsedProbe.project ? '（' + parsedProbe.project + '）' : ''));
      }
      return 0;
    }
    if (subcommand === 'sync') {
      const { positionals } = parseFlags(subRest, {}, 'lab sync');
      if (positionals.length > 0) throw usageError(`lab sync 不接受参数：${positionals.join(' ')}`);
      const result = syncExperience(repo);
      for (const warning of result.warnings) writeErr(`⚠ ${warning}\n`);
      if (json) jsonOut(result);
      else {
        out(`lab sync：新增 ${result.added} 条 / 去重 ${result.deduped} 条 / 记录 ${result.records} 条`);
        out(`反馈：新增 ${result.feedbackAdded} 条 / 去重 ${result.feedbackDeduped} 条 / 记录 ${result.feedback.total} 条（开放 ${result.feedback.open} · high 未闭环 ${result.feedback.highOpen}）`);
        out(`REPORT.md → ${result.reportPath}`);
        if (result.top.length > 0) out(`TOP 问题：${result.top.map((item) => `${item.tag}×${item.count}`).join(' / ')}`);
      }
      return 0;
    }
    if (subcommand === 'report') {
      const { positionals } = parseFlags(subRest, {}, 'lab report');
      if (positionals.length > 0) throw usageError(`lab report 不接受参数：${positionals.join(' ')}`);
      const result = generateReport(repo);
      if (json) jsonOut(result);
      else {
        out(`REPORT.md 已生成：${result.reportPath}（${result.games.length} 个游戏 / ${result.records} 条记录 / ${result.frictions} 条 friction / ${result.feedback.total} 条反馈）`);
        result.top.slice(0, 5).forEach((item, index) => out(`${index + 1}. [${item.tag}] ×${item.count}（${item.topSeverity}）${item.example ? ` — ${item.example}` : ''}`));
      }
      return 0;
    }
    throw usageError(`未知 lab 子命令：${subcommand}（支持 sync|report）`);
  }

  throw usageError(`未知命令：${command}（运行 forge --help 查看可用命令）`);
}

export async function main(argv, options = {}) {
  const cwd = options.cwd ?? process.cwd();
  const writeOut = options.stdout ?? ((text) => process.stdout.write(text));
  const writeErr = options.stderr ?? ((text) => process.stderr.write(text));
  let parsed = { json: false, quiet: false, help: false, command: null, repo: null, rest: [] };
  try {
    parsed = parseArgs(argv);
  } catch (error) {
    if (error instanceof LabError) {
      writeErr(`forge: ${error.message}\n`);
      return error.exitCode;
    }
    writeErr(`forge: ${error.message}\n`);
    return 1;
  }
  const json = parsed.json;
  const out = (text) => {
    if (parsed.quiet) return;
    writeOut(text.endsWith('\n') ? text : `${text}\n`);
  };
  const jsonOut = (value) => writeOut(jsonLine(value));
  try {
    if (parsed.help) {
      out(parsed.command ? commandHelp(parsed.command) : GLOBAL_HELP);
      return 0;
    }
    if (!parsed.command) {
      writeErr(GLOBAL_HELP);
      return 2;
    }
    if (parsed.command === 'experience') {
      return await dispatchExperience({ parsed, json, out, jsonOut });
    }
    if (parsed.command === 'qianxing') {
      return await dispatchQianxing({ parsed, json, out, jsonOut, writeErr });
    }
    if (DELEGATED_COMMANDS.includes(parsed.command)) {
      const backendRoot = loadRepo({ cwd, repo: parsed.repo }).root;
      const backend = resolveBackend({ backend: parsed.backend, root: backendRoot, env: process.env });
      if (backend.name === 'invalid') throw usageError(backend.error);
      if (backend.name === 'metaf') {
        if (!backend.ok) throw new LabError('Lab OS 后端 metaf 不可用：' + backend.metaf.remedy, 2);
        const forwarded = forwardToMetaf({ bin: backend.metaf.bin, root: backendRoot, argv, cwd });
        writeOut(forwarded.stdout);
        writeErr(forwarded.stderr);
        return forwarded.status;
      }
    }
    const repo = loadRepo({ cwd, repo: parsed.repo });
    emitWarnings(repo, writeErr, parsed.quiet);
    return await dispatch({ parsed, repo, json, quiet: parsed.quiet, out, jsonOut, writeErr });
  } catch (error) {
    if (error instanceof LabError) {
      if (json) writeOut(jsonLine({ ok: false, error: error.message, exitCode: error.exitCode }));
      else writeErr(`forge: ${error.message}\n`);
      return error.exitCode;
    }
    writeErr(`forge: 未捕获错误：${error?.stack ?? error}\n`);
    return 1;
  }
}
