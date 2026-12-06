// qianxing/checks — L2 千星工程的 Lab OS 检查（kind=qianxing）
// 与 meta-forge 的 qianxing 检查同口径：hostRoot 可配置、forge-kit 可验证、先立项再写 Lua。
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { checkResult, readJson, withFix } from './util.mjs';

const DESIGN_DOCS = ['docs/GAME-BRIEF.md', 'docs/QUALITY-BAR.md', 'docs/PRODUCTION-PLAN.md'];

function findHostCli(root) {
  for (const rel of ['bin/gsts.mjs', 'dist/src/cli/gsts.js']) {
    const abs = path.join(root, rel);
    if (existsSync(abs)) return rel;
  }
  return null;
}

export function qianxingChecks(env) {
  const root = env.root;
  const results = [];
  const configRead = readJson(root, 'qianxing.config.json');
  let config = null;
  if (!configRead.ok) {
    results.push(checkResult('qianxing-config', {
      errors: [withFix('缺少 qianxing.config.json（千星工程初始化产物）', '运行 dsh-forge-pack scripts/init.mjs --kind qianxing 重新初始化，或按 contracts/FORMATS.md 补')],
    }));
  } else {
    config = configRead.value || {};
    const errors = [];
    if (typeof config.hostRoot !== 'string') errors.push('hostRoot 必须是字符串（空字符串=未配置）');
    if (typeof config.suiteKit !== 'string' || !config.suiteKit) errors.push('suiteKit 必须是非空字符串（缺省 forge-kit）');
    results.push(checkResult('qianxing-config', { errors, detail: 'hostRoot=' + (config.hostRoot || '未配置') + ' · suiteKit=' + (config.suiteKit || 'forge-kit') }));
  }

  const hostRootRaw = config && typeof config.hostRoot === 'string' ? config.hostRoot.trim() : '';
  if (!hostRootRaw) {
    results.push(checkResult('qianxing-host', {
      warnings: [withFix('宿主未配置：影响 plan/apply/真机验收（build 仍可出源码与手册）', '编辑 qianxing.config.json 的 hostRoot，或 export QIANXING_HOST_ROOT=<宿主路径>')],
      detail: 'hostRoot 未配置（warning）',
    }));
  } else {
    const hostRoot = path.isAbsolute(hostRootRaw) ? hostRootRaw : path.resolve(root, hostRootRaw);
    const errors = [];
    if (!existsSync(hostRoot)) errors.push(withFix('hostRoot 不存在：' + hostRoot, '修正 qianxing.config.json 的 hostRoot 或 QIANXING_HOST_ROOT'));
    else if (!findHostCli(hostRoot)) errors.push(withFix('宿主目录缺少 bin/gsts.mjs 或 dist/src/cli/gsts.js：' + hostRoot, '确认指向 genshin-ts 仓库根，并先 npm ci && npm run build'));
    results.push(checkResult('qianxing-host', { errors, detail: errors.length ? errors[0] : hostRoot + '（' + findHostCli(hostRoot) + '）' }));
  }

  const kitDir = path.resolve(root, (config && config.suiteKit) || 'forge-kit');
  const kitEntry = path.join(kitDir, 'bin/forge.mjs');
  const kitProfile = path.join(kitDir, 'qianxing/cli.mjs');
  if (!existsSync(kitEntry)) {
    results.push(checkResult('qianxing-kit', {
      warnings: [withFix('forge-kit 未铺设：套件 build/plan/apply 不可用', '用 dsh-forge-pack scripts/init.mjs --kind qianxing 重新初始化，或把套件 kit 放到 ' + path.relative(root, kitDir))],
      detail: 'forge-kit 缺失（warning）',
    }));
  } else if (!existsSync(kitProfile)) {
    results.push(checkResult('qianxing-kit', { errors: ['forge-kit 缺少 qianxing 剖面（qianxing/cli.mjs）：kit 不完整'], detail: 'kit 不完整' }));
  } else {
    results.push(checkResult('qianxing-kit', { detail: 'forge-kit/bin/forge.mjs + qianxing 剖面存在' }));
  }

  const missingDocs = DESIGN_DOCS.filter((rel) => !existsSync(path.join(root, rel)));
  const todoDocs = DESIGN_DOCS.filter((rel) => {
    try { return /TODO|TBD|待补/.test(readFileSync(path.join(root, rel), 'utf8')); } catch { return false; }
  });
  const designWarnings = [];
  if (missingDocs.length) designWarnings.push('缺少立项文档：' + missingDocs.join('、'));
  if (todoDocs.length) designWarnings.push('立项文档仍有 TODO：' + todoDocs.join('、'));
  results.push(checkResult('qianxing-design', {
    warnings: designWarnings,
    detail: designWarnings.length ? designWarnings[0] : 'M0 设计文档齐全且无 TODO',
  }));

  const taskDir = path.join(root, 'project/tasks');
  let taskCount = 0;
  try { taskCount = readdirSync(taskDir).filter((name) => /^T-.*\.json$/.test(name)).length; } catch { taskCount = 0; }
  results.push(checkResult('qianxing-task', {
    warnings: taskCount === 0 ? ['没有任务卡：先建 B0/首张任务卡'] : [],
    detail: taskCount + ' 张任务卡',
  }));

  const blueprintCandidates = ['qianxing/out/blueprint.json', 'blueprint.json'].map((rel) => path.join(root, rel));
  const blueprint = blueprintCandidates.find((abs) => existsSync(abs));
  results.push(checkResult('qianxing-build', {
    warnings: blueprint ? [] : ['尚未 build：forge qianxing build 后才有蓝图/控件/Lua/手册产物'],
    detail: blueprint ? path.relative(root, blueprint) : '未构建（warning）',
  }));
  return results;
}
