import { existsSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { parseArgs } from '../core/args.mjs';
import { ADAPTER_NAMES, resolveAdapter } from '../core/adapters.mjs';
import { isQianxingProject, qianxingFindings } from '../checks/qianxing.mjs';
import {
  HANDOFF_SECTIONS,
  validateConfig,
  validateDebt,
  validateFeedback,
  validateHealth,
  validateRetro,
  validateState,
  validateTask
} from '../core/schema.mjs';
import { countLines, isObject, readText, toPosix } from '../core/util.mjs';
import * as gitmod from '../core/git.mjs';
import { materialStatus } from '../checks/material.mjs';
import * as shared from './shared.mjs';

export const help = [
  'metaf doctor · 接入健康诊断（只读，findings + 建议动作）',
  '',
  '用法：metaf doctor [--json] [--quiet]',
  '  --json    输出机器可读 JSON（ok/findings/summary）',
  '  --quiet   只输出 error；无 error 时安静退出',
  '',
  '检查项：project 文件与 schema、HANDOFF 结构与新鲜度、AGENTS 约束块、',
  'adapter 要求与 hints（必填验收 kind、material/production 证据）、',
  'vendored kit 版本与 sha256 漂移、package.json 脚本、',
  'acceptance 命令可执行性、健康快照、git 状态。',
  '',
  '退出码：0 无 error；1 有 error（按建议修复后重跑）',
  '人类可读输出默认中文；不写任何文件。'
].join('\n');

const SEVERITY_ORDER = { error: 0, warn: 1, info: 2 };
const ICONS = { error: '✗', warn: '⚠', info: 'ℹ' };

// adapter-hints：必填验收 kind 缺省时的可执行命令建议（与 metaf check 的 adapter-hints 同口径）。
const ACCEPTANCE_FIX_CMDS = {
  test: 'npm test',
  verify: 'npm run verify',
  validation: 'node project/experience/check.mjs',
  screenshot: 'node tools/snapshot.mjs --scenario all',
  data: 'node tools/data-report.mjs',
  perf: 'node tools/bench.mjs',
  manual: 'node tools/manual-check.mjs'
};

function relOf(target, file) {
  return toPosix(relative(resolve(target), resolve(file))) || '.';
}

function loadJsonFile(target, rel) {
  const text = readText(join(target, rel), null);
  if (text == null) return { exists: false, value: null, invalid: false };
  try {
    return { exists: true, value: JSON.parse(text), invalid: false };
  } catch (err) {
    return { exists: true, value: null, invalid: true, error: err && err.message ? err.message : String(err) };
  }
}

// 只读诊断入口：返回 {ok, findings, summary}，不抛错、不写文件。
export function diagnose(target, options = {}) {
  const findings = [];
  const push = (severity, id, path, message, action) => {
    findings.push({ severity, id, path: toPosix(path || ''), message, action: action || '' });
  };
  const pushValidation = (idPrefix, result) => {
    if (!result) return;
    for (const item of result.errors || []) push('error', idPrefix, item.path, item.message, '');
    for (const item of result.warnings || []) push('warn', idPrefix + '-warn', item.path, item.message, '');
  };
  const configRes = loadJsonFile(target, 'project/config.json');
  const config = configRes.value || null;
  const pkgRes = shared.readPackageJson(join(target, 'package.json'));
  const pkg = pkgRes.value || null;

  // 1. project/config.json
  if (!configRes.exists) {
    push('error', 'schema-config', 'project/config.json', '缺少 project/config.json（不是 MetaForge 项目）', '在已有仓库运行 metaf adopt --dir .；新项目用 metaf init');
  } else if (configRes.invalid) {
    push('error', 'schema-config', 'project/config.json', 'JSON 解析失败：' + configRes.error, '修好 JSON 后重跑（可用 node -e "JSON.parse(require(\'fs\').readFileSync(\'project/config.json\',\'utf8\'))"）');
  } else {
    pushValidation('schema-config', validateConfig(config));
  }

  // 2. project/state.json
  const stateRes = loadJsonFile(target, 'project/state.json');
  if (!stateRes.exists) {
    push('error', 'schema-state', 'project/state.json', '缺少 state.json（status/handoff 无法生成）', '运行 metaf adopt --dir . 补齐缺失记忆层文件');
  } else if (stateRes.invalid) {
    push('error', 'schema-state', 'project/state.json', 'JSON 解析失败：' + stateRes.error, '修好 JSON 后重跑');
  } else {
    pushValidation('schema-state', validateState(stateRes.value));
  }

  // 3. project/debt.json
  const debtRes = loadJsonFile(target, 'project/debt.json');
  if (!debtRes.exists) {
    push('warn', 'schema-debt', 'project/debt.json', '缺少 debt.json（技术债无记录）', '运行 metaf adopt --dir . 补齐（空清单也可）');
  } else if (debtRes.invalid) {
    push('error', 'schema-debt', 'project/debt.json', 'JSON 解析失败：' + debtRes.error, '修好 JSON 后重跑');
  } else {
    pushValidation('schema-debt', validateDebt(debtRes.value));
  }

  // 4. tasks / retro / feedback 逐个校验
  const scanJsonDir = (relDir, idPrefix, validator) => {
    const dir = join(target, relDir);
    if (!existsSync(dir)) {
      push('info', idPrefix + '-dir', relDir, '目录不存在（可选，空项目可忽略）', '有任务/复盘/反馈后创建目录');
      return;
    }
    let names = [];
    try {
      names = readdirSync(dir).filter((name) => name.endsWith('.json')).sort();
    } catch (err) {
      push('warn', idPrefix + '-dir', relDir, '目录不可读：' + err.message, '检查目录权限');
      return;
    }
    const errors = [];
    for (const name of names) {
      const rel = relDir + '/' + name;
      const loaded = loadJsonFile(target, rel);
      if (loaded.invalid) {
        errors.push(rel + ' JSON 解析失败：' + loaded.error);
        continue;
      }
      const result = validator(loaded.value, rel);
      for (const item of result.errors || []) errors.push(item.path + '：' + item.message);
    }
    for (const message of errors.slice(0, 5)) {
      push('error', idPrefix, relDir, message, '按 contracts/FORMATS.md 修正对应 JSON 文件');
    }
    if (errors.length > 5) push('error', idPrefix, relDir, '另有 ' + (errors.length - 5) + ' 个格式错误', '运行 metaf check --json 查看全部');
  };
  scanJsonDir('project/tasks', 'schema-tasks', validateTask);
  scanJsonDir('project/retro', 'schema-retro', validateRetro);
  scanJsonDir('project/feedback', 'schema-feedback', validateFeedback);

  // 5. HANDOFF 结构 / 新鲜度
  const handoffText = readText(join(target, 'HANDOFF.md'), null);
  if (handoffText == null) {
    push('warn', 'handoff-missing', 'HANDOFF.md', '缺少 HANDOFF.md（新会话接续成本高）', '运行 npm run metaf:handoff 生成');
  } else {
    const missing = HANDOFF_SECTIONS.filter((section) => !handoffText.includes(section));
    if (missing.length) {
      push('error', 'handoff-structure', 'HANDOFF.md', '缺少固定章节：' + shared.joinLimited(missing, 6), '运行 npm run metaf:handoff 重新生成（章节顺序与标题见 contracts/FORMATS.md §10）');
    }
    const maxLines = config && config.handoff && typeof config.handoff.maxLines === 'number' ? config.handoff.maxLines : 160;
    const lines = countLines(handoffText);
    if (lines > maxLines) {
      push('warn', 'handoff-lines', 'HANDOFF.md', 'HANDOFF 有 ' + lines + ' 行，超过上限 ' + maxLines, '运行 npm run metaf:handoff 重新生成（或精简 §3/§4）');
    }
    if (/(?:^|\W)(TBD|TODO|FIXME)(?:\W|$)/.test(handoffText)) {
      push('warn', 'handoff-placeholder', 'HANDOFF.md', 'HANDOFF 含 TBD/TODO/FIXME 占位符', '运行 npm run metaf:handoff 重新生成，或补实内容');
    }
    const handoffJsonRes = loadJsonFile(target, 'HANDOFF.json');
    const currentHead = gitmod.isGitRepo(target) ? gitmod.head(target) : null;
    if (!handoffJsonRes.exists) {
      push('info', 'handoff-json', 'HANDOFF.json', '缺少 HANDOFF.json（机器可读交接包）', '运行 npm run metaf:handoff 同时生成 HANDOFF.json');
    } else if (handoffJsonRes.value && currentHead) {
      const recorded = handoffJsonRes.value.git && handoffJsonRes.value.git.head ? handoffJsonRes.value.git.head : null;
      if (recorded && recorded !== currentHead) {
        push('warn', 'handoff-freshness', 'HANDOFF.json', 'HANDOFF head=' + recorded + ' 落后于当前 HEAD=' + currentHead, '运行 npm run metaf:handoff 刷新交接包');
      }
    }
  }

  // 6. AGENTS.md 约束块
  const agentsText = readText(join(target, 'AGENTS.md'), null);
  if (agentsText == null) {
    push('error', 'agents-missing', 'AGENTS.md', '缺少 AGENTS.md（新会话不知道协作约束）', '运行 metaf adopt --dir . 生成（含 forge:constraints 标记块）');
  } else if (!shared.hasConstraintsBlock(agentsText)) {
    push('error', 'agents-block', 'AGENTS.md', '缺少 <!-- forge:constraints:start/end --> 标记块', '运行 metaf adopt --dir . 追加约束块（不会覆盖原内容）');
  } else {
    const block = agentsText.split('<!-- forge:constraints:start -->')[1].split('<!-- forge:constraints:end -->')[0];
    const bullets = block.split('\n').filter((line) => line.trim().startsWith('-'));
    if (bullets.length > 25) {
      push('warn', 'agents-block', 'AGENTS.md', '约束块有 ' + bullets.length + ' 行，超过 25 行', '精简约束块（任务上下文包会引用前 25 行）');
    }
  }

  // 7. adapter 要求
  let adapter = null;
  try {
    adapter = resolveAdapter(config || {});
  } catch (err) {
    adapter = null;
  }
  if (config && config.adapter && !ADAPTER_NAMES.includes(config.adapter)) {
    push('error', 'config-adapter', 'project/config.json', 'adapter 值不合法：' + config.adapter, '改为 ' + ADAPTER_NAMES.join('|') + ' 之一（见 lib/core/adapters.mjs）');
  } else if (config && !config.adapter && adapter) {
    push('info', 'adapter-inferred', 'project/config.json', '未显式写 adapter，按 kind 推断为 ' + adapter.name, '在 project/config.json 中补 "adapter": "' + adapter.name + '"（可选）');
  }
  if (adapter) {
    for (const rel of adapter.requiredProjectFiles || []) {
      if (!existsSync(join(target, rel))) {
        push('warn', 'adapter-required', rel, 'adapter=' + adapter.name + ' 建议存在该文件', '创建 ' + rel + '（或修改 project/config.json 的 adapter/要求）');
      }
    }
    // v0.3 adapter hints（只读，info/warn 不改变 exit 语义）：
    // 必填验收 kind 缺失、material/production 证据缺失都可发现，并给具体修复命令（spec/07 §2、spec/10、spec/11）。
    const acceptance = config && Array.isArray(config.acceptance) ? config.acceptance : [];
    const presentKinds = new Set(acceptance.filter((item) => isObject(item) && typeof item.kind === 'string').map((item) => item.kind));
    const requiredKinds = Array.isArray(adapter.acceptanceRequired) ? adapter.acceptanceRequired : ['test'];
    for (const kind of requiredKinds) {
      if (presentKinds.has(kind)) continue;
      const cmd = ACCEPTANCE_FIX_CMDS[kind] || 'npm test';
      push('warn', 'adapter-hints', 'project/config.json', 'adapter=' + adapter.name + ' 缺少必填验收 kind=' + kind + '（验收矩阵不完整）',
        '在 acceptance 增加 {"id":"' + kind + '","cmd":"' + cmd + '","kind":"' + kind + '"}；或用该条目 note 注明不适用（spec/07 §2）');
    }
    const material = materialStatus(target, config || {});
    for (const hint of adapter.productionHints || []) {
      if (hint.when === 'assets' && !material.assetDir) continue;
      if (existsSync(join(target, hint.path))) continue;
      push(hint.severity || 'info', 'adapter-hints', hint.path,
        'adapter=' + adapter.name + ' 缺少 material/production 证据：' + hint.path + '（' + hint.label + '）',
        hint.action || ('按 adapters/' + adapter.name + '/ADAPTER.md 补齐 ' + hint.path));
    }
    if (material.assetDir && !material.exists) {
      push('warn', 'adapter-hints', material.declared,
        '玩家可见素材目录 ' + material.assetDir + ' 存在，但缺少来源清单（material 证据）',
        '登记 ' + material.declared + '（sourceType=original-work|ai-generated|commissioned|procedural-placeholder、license、model、prompt、delivered；spec/10、contracts/FORMATS.md §4）');
    }
  }

  // 7.5 千星奇域：宿主 / 套件（L0 只做文件级核对；缺宿主/套件 warn，目录指错 error）
  if (config && isQianxingProject(config, adapter)) {
    for (const finding of qianxingFindings(target)) {
      push(finding.severity, finding.id, finding.path, finding.message, finding.action);
    }
  }

  // 8. vendored kit：版本 / 清单 / 本地修改
  const metaConfigRes = loadJsonFile(target, '.metaf/config.json');
  const manifestRes = loadJsonFile(target, '.metaf/manifest.json');
  const installedKitDir = join(target, 'metaf');
  if (!metaConfigRes.exists) {
    push('warn', 'kit-missing', '.metaf/config.json', '项目未安装 vendored kit（离线工具链不可迁移、无法升级）', '运行 metaf adopt --dir . 安装 vendored kit');
  } else {
    const installedVersion = metaConfigRes.value && metaConfigRes.value.kitVersion ? metaConfigRes.value.kitVersion : null;
    if (!existsSync(join(installedKitDir, 'bin', 'metaf.mjs'))) {
      push('error', 'kit-incomplete', 'metaf/bin/metaf.mjs', 'vendored kit 不完整（缺 bin/metaf.mjs）', '运行 metaf adopt --dir . 补齐；或删掉 metaf/ 后重跑 adopt');
    }
    const versionText = readText(join(installedKitDir, 'VERSION'), null);
    const actualVersion = versionText ? versionText.trim() : null;
    if (actualVersion && installedVersion && actualVersion !== installedVersion) {
      push('warn', 'kit-version', '.metaf/config.json', '.metaf/config.json kitVersion=' + installedVersion + ' 与 metaf/VERSION=' + actualVersion + ' 不一致', '在源仓库运行 metaf upgrade --repo <本项目> 重新同步元数据');
    }
    if (!manifestRes.exists) {
      push('warn', 'kit-manifest', '.metaf/manifest.json', '缺少 sha256 清单（升级无法检测本地修改）', '运行 node metaf/bin/metaf.mjs adopt --dir . 重建清单');
    } else if (manifestRes.value && manifestRes.value.files) {
      const files = manifestRes.value.files;
      let missing = 0;
      let modified = 0;
      for (const [rel, expected] of Object.entries(files)) {
        const file = join(installedKitDir, rel.split('/').join('/'));
        if (!existsSync(file)) {
          missing += 1;
          continue;
        }
        if (shared.sha256FileHex(file) !== expected) modified += 1;
      }
      if (missing > 0) push('warn', 'kit-files', '.metaf/manifest.json', missing + ' 个 kit 文件缺失', '运行 metaf upgrade --repo <本项目> --source <MetaForge>（或 metaf adopt 补缺失）');
      if (modified > 0) push('info', 'kit-modified', '.metaf/manifest.json', modified + ' 个 kit 文件有本地修改（升级默认保留）', '升级时用 --dry-run 查看；确认保留本地修改或 --force 覆盖');
    }
    const currentRoot = options.currentKitRoot ? resolve(options.currentKitRoot) : null;
    if (currentRoot && resolve(installedKitDir) !== currentRoot) {
      const sourceVersion = options.currentKitVersion || shared.kitVersionOf(currentRoot);
      if (sourceVersion && installedVersion && shared.compareVersions(sourceVersion, installedVersion) > 0) {
        push('warn', 'kit-drift', '.metaf/config.json', 'vendored kit ' + installedVersion + ' 落后于当前源 ' + sourceVersion, '在源仓库运行 metaf upgrade --repo ' + target + ' --source ' + currentRoot);
      }
    } else if (installedVersion) {
      push('info', 'kit-self', '.metaf/config.json', '当前由项目内 vendored kit 运行（kitVersion=' + installedVersion + '）', '跨项目升级检测请在 MetaForge 源仓库运行 metaf upgrade --check');
    }
  }

  // 9. package.json 脚本
  if (!pkgRes.exists) {
    push('info', 'package-missing', 'package.json', '未找到 package.json（非 Node 项目可忽略）', '如需脚本，先建 package.json 再运行 metaf adopt 补 metaf:* 脚本');
  } else if (pkgRes.invalid) {
    push('warn', 'package-invalid', 'package.json', 'JSON 解析失败：' + pkgRes.error, '修好 package.json 后再运行 metaf adopt');
  } else {
    const scripts = pkg && pkg.scripts ? pkg.scripts : {};
    const missingScripts = Object.keys(shared.METAF_SCRIPTS).filter((name) => scripts[name] === undefined);
    if (missingScripts.length) {
      push('info', 'package-scripts', 'package.json', '缺少 metaf 脚本：' + shared.joinLimited(missingScripts), '运行 metaf adopt --dir . 补齐（只补缺失，不覆盖已有脚本）');
    }
  }

  // 10. acceptance 命令可执行性（静态检查）
  const acceptance = config && Array.isArray(config.acceptance) ? config.acceptance : [];
  for (const item of acceptance) {
    if (!item || typeof item.cmd !== 'string') continue;
    const cmd = item.cmd.trim();
    let problem = null;
    if (cmd.startsWith('npm run ')) {
      const scriptName = cmd.slice('npm run '.length).trim().split(/\s+/)[0];
      if (pkgRes.exists && !pkgRes.invalid && (!pkg || !pkg.scripts || pkg.scripts[scriptName] === undefined)) {
        problem = '引用了不存在的 npm 脚本：' + scriptName;
      }
    } else if (cmd.startsWith('node ')) {
      const parts = cmd.slice('node '.length).trim().split(/\s+/).filter((part) => !part.startsWith('-'));
      const first = parts[0];
      if (first && !first.startsWith('$') && !existsSync(join(target, first))) {
        problem = '引用的文件不存在：' + first;
      }
    }
    if (problem) {
      push('warn', 'acceptance-cmd', 'project/config.json', 'acceptance "' + (item.id || '?') + '" ' + problem, '补对应文件/脚本，或更新 acceptance.cmd（见 contracts/FORMATS.md §4）');
    }
  }

  // 11. 健康快照
  const healthRes = loadJsonFile(target, 'project/metrics/health.json');
  if (!healthRes.exists) {
    push('info', 'health-missing', 'project/metrics/health.json', '尚无健康快照（首次验收后写入）', '跑完验收后写入 project/metrics/health.json（格式见 contracts/FORMATS.md §9）');
  } else if (healthRes.invalid) {
    push('error', 'schema-health', 'project/metrics/health.json', 'JSON 解析失败：' + healthRes.error, '修好 JSON 后重跑');
  } else {
    pushValidation('schema-health', validateHealth(healthRes.value));
    const generatedAt = Date.parse(healthRes.value.generatedAt || '');
    if (!Number.isNaN(generatedAt) && Date.now() - generatedAt > 7 * 24 * 3600 * 1000) {
      push('warn', 'health-stale', 'project/metrics/health.json', '健康快照超过 7 天未更新', '跑完验收后用 metaf check 或验收脚本刷新');
    }
    const healthHead = healthRes.value.gitHead || null;
    const currentHead = gitmod.isGitRepo(target) ? gitmod.head(target) : null;
    if (healthHead && currentHead && healthHead !== currentHead) {
      push('warn', 'health-drift', 'project/metrics/health.json', '健康快照 head=' + healthHead + ' 与当前 HEAD=' + currentHead + ' 不一致', '刷新健康快照（验收后重跑 check）');
    }
  }

  // 12. git 状态
  if (!gitmod.isGitRepo(target)) {
    push('info', 'git-missing', '.', '项目未初始化 git（HANDOFF 漂移与升级审计不可用）', 'git init 并做首次提交');
  } else if (gitmod.dirty(target)) {
    push('info', 'git-dirty', '.', '工作区有未提交改动（交接前建议提交）', 'git add -A && git commit -m "..."');
  }

  findings.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  const summary = {
    error: findings.filter((item) => item.severity === 'error').length,
    warn: findings.filter((item) => item.severity === 'warn').length,
    info: findings.filter((item) => item.severity === 'info').length
  };
  return { ok: summary.error === 0, findings, summary, project: config ? config.name || null : null };
}

function printHuman(target, result, options = {}) {
  if (options.quiet) {
    if (result.ok) return;
    for (const finding of result.findings.filter((item) => item.severity === 'error')) {
      console.log(ICONS.error + ' error ' + finding.id + '：' + finding.message);
    }
    console.log('诊断未通过：error ' + result.summary.error);
    return;
  }
  const name = result.project ? result.project + ' · ' : '';
  console.log('metaf doctor · ' + name + target);
  for (const finding of result.findings) {
    console.log(ICONS[finding.severity] + ' ' + finding.severity + ' ' + finding.id + '：' + finding.message);
    if (finding.action) console.log('   建议：' + finding.action);
  }
  console.log('');
  console.log('诊断完成：error ' + result.summary.error + ' · warn ' + result.summary.warn + ' · info ' + result.summary.info + (result.ok ? '（通过）' : '（有阻塞问题，按建议修复）'));
}

export async function run(ctx, argv, globals) {
  parseArgs(argv, { booleans: [] });
  const result = diagnose(ctx.root, { currentKitRoot: ctx.kit.root, currentKitVersion: ctx.kit.version });
  if (globals.json) {
    const payload = {
      schemaVersion: 1,
      generatedAt: shared.nowLocalIso(),
      project: result.project,
      root: ctx.root,
      ok: result.ok,
      summary: result.summary,
      findings: result.findings
    };
    process.stdout.write(JSON.stringify(payload, null, 2) + '\n');
    return result.ok ? 0 : 1;
  }
  printHuman(ctx.root, result, { quiet: Boolean(globals.quiet) });
  return result.ok ? 0 : 1;
}
