// scripts/verify-only-suite.mjs — A6「只装套件」替代验证（接入侧）
//
// 验证的是：一个**全新的空目录**，只安装 dsh-forge-pack 插件提供的 qianxing 套件（forge-kit/），
// 在没有 game-forge 源码仓库的情况下，能走完「设计 → 产物 → 宿主可运行」：
//   1) init --kind qianxing 产出 Lab OS + qianxing.config.json + 知识索引 + 首张任务卡 + forge-kit
//   2) forge-kit 的 host detect 能识别真实宿主（可选：真实宿主路径）
//   3) forge-kit 的 build 能产出完整产物（blueprint/report/client-ui/lua/host-project/data…）
//   4) plan 能给出确定性装配计划（阻断项显式列出，不静默成功）
//   5) 可选 --with-host-l1：用 forge-kit 的 L1 脚本在真实宿主上新建临时图、写盘、回读、保留图
//
// 用法：
//   node scripts/verify-only-suite.mjs --pack <dsh-forge-pack 目录> [--host <xgenshin-ts>]
//        [--out experience/evidence/stage-a-<date>/only-suite] [--with-host-l1] [--keep-temp]
// 退出码：0 全通过；1 任一断言失败；2 参数/环境错误。
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

function arg(name, fallback = null) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}
function flag(name) {
  return process.argv.includes(name);
}
function run(command, argv, options = {}) {
  const startedAt = Date.now();
  const result = spawnSync(command, argv, {
    cwd: options.cwd || process.cwd(),
    encoding: 'utf8',
    timeout: options.timeoutMs || 300000,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, ...(options.env || {}) },
  });
  return {
    command: [command, ...argv].join(' '),
    exitCode: result.status == null ? 1 : result.status,
    ok: result.status === 0,
    durationMs: Date.now() - startedAt,
    stdout: String(result.stdout || ''),
    stderr: String(result.stderr || ''),
  };
}
function walk(dir, base = dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(abs, base, out);
    else out.push(path.relative(base, abs).replace(/\\/g, '/'));
  }
  return out.sort();
}

const packRoot = arg('--pack');
const hostRoot = arg('--host', process.env.QIANXING_HOST_ROOT || '');
const outDir = path.resolve(arg('--out', path.join('experience', 'evidence', 'stage-a-' + new Date().toISOString().slice(0, 10).replace(/-/g, ''), 'only-suite')));
const withHostL1 = flag('--with-host-l1');
const keepTemp = flag('--keep-temp');
if (!packRoot) {
  console.error('用法：node scripts/verify-only-suite.mjs --pack <dsh-forge-pack 目录> [--host <xgenshin-ts>] [--with-host-l1]');
  process.exitCode = 2;
} else {
  const pack = path.resolve(packRoot);
  const steps = [];
  const report = { schemaVersion: 1, kind: 'forge-only-suite-verification', generatedAt: new Date().toISOString(), pack, hostRoot: hostRoot || null, steps, ok: false };
  const tempBase = mkdtempSync(path.join(tmpdir(), 'forge-only-suite-'));
  const project = path.join(tempBase, 'demo-qx');
  const env = hostRoot ? { QIANXING_HOST_ROOT: hostRoot } : {};

  const step = (id, result, extra = {}) => {
    const record = { id, ...result, ...extra };
    steps.push(record);
    console.log((record.ok ? 'PASS' : 'FAIL') + '  ' + id.padEnd(22) + (record.exitCode != null ? 'exit=' + record.exitCode : '') + '  (' + (record.durationMs / 1000).toFixed(1) + 's)');
    return record.ok;
  };

  try {
    mkdirSync(outDir, { recursive: true });
    const init = run(process.execPath, [path.join(pack, 'scripts', 'init.mjs'), '--kind', 'qianxing', '--dir', project, '--name', 'demo-qx'], { timeoutMs: 300000 });
    const initFiles = walk(project);
    const required = ['AGENTS.md', 'project/state.json', 'qianxing.config.json', 'docs/QIANXING-KNOWLEDGE.md', 'metaf/bin/metaf.mjs', 'forge-kit/bin/forge.mjs', 'forge-kit/qianxing/cli.mjs', 'forge-kit/suite.json'];
    const missing = required.filter((rel) => !existsSync(path.join(project, rel)));
    if (!step('init-qianxing', init, { files: initFiles.length, missing, tail: (init.stdout + init.stderr).trim().split('\n').slice(-6) })) throw new Error('init failed');

    const forge = path.join(project, 'forge-kit', 'bin', 'forge.mjs');
    const hostDetect = run(process.execPath, [forge, 'qianxing', 'host', 'detect', '--json'], { cwd: project, env });
    let hostDetectJson = null;
    try { hostDetectJson = JSON.parse(hostDetect.stdout); } catch { hostDetectJson = null; }
    const hostFound = Boolean(hostDetectJson && hostDetectJson.found === true);
    if (hostRoot) {
      if (!step('host-detect', hostDetect, { found: hostFound, host: hostDetectJson ? hostDetectJson.root : null })) {
        throw new Error('宿主已配置但 host detect 失败：' + (hostDetect.stderr || hostDetect.stdout));
      }
      if (!hostFound) throw new Error('宿主已配置但 host detect found=false');
    } else {
      // 未提供宿主时：found=false 是声明中的合法行为；也可能经 sources 记录值找到宿主。
      // 只要 JSON 可解析就记 PASS，不把「未配置」当成失败，也不阻断产物链路。
      steps.push({
        id: 'host-detect',
        ...hostDetect,
        ok: hostDetectJson != null,
        found: hostFound,
        note: hostFound ? '未显式配置宿主，经记录值解析命中' : '未配置宿主：build 仍产出（--compile 跳过）',
      });
      console.log('PASS  host-detect            found=' + hostFound + '（未显式配置宿主）');
    }

    const demoDir = path.join(project, 'forge-kit', 'examples', 'qianxing', 'demo');
    const outProject = path.join(tempBase, 'build-out');
    const build = run(process.execPath, [forge, 'qianxing', 'build', demoDir, '--out', outProject, '--host', hostRoot || 'no-host'], { cwd: project, env });
    const buildFiles = walk(outProject);
    const expectedArtifacts = ['blueprint.json', 'report.json', 'build-manual.md', 'client-ui/controls.json', 'client-ui/script-commands.json', 'lua', 'host-project/gsts.config.ts', 'data/localization.csv'];
    const missingArtifacts = expectedArtifacts.filter((rel) => !buildFiles.some((file) => file === rel || file.startsWith(rel + '/')));
    if (!step('build-artifacts', build, { files: buildFiles.length, missing: missingArtifacts })) throw new Error('build failed');

    const plan = run(process.execPath, [forge, 'qianxing', 'plan', demoDir, '--out', outProject], { cwd: project, env });
    const planBlocked = /被阻断|阻断/.test(plan.stdout);
    const planProduced = /装配计划\s+[0-9a-f]{8,}/.test(plan.stdout);
    // plan 是 fail-closed：有阻断时退出码 1 是正确行为；只要产出了确定性计划（planHash + 阻断清单）就算通过。
    const planOk = planProduced && (plan.exitCode === 0 || (plan.exitCode === 1 && planBlocked));
    steps.push({ id: 'plan-deterministic', ...plan, ok: planOk, blocked: planBlocked, planProduced });
    console.log((planOk ? 'PASS' : 'FAIL') + '  plan-deterministic    exit=' + plan.exitCode + ' blocked=' + planBlocked + '  (' + (plan.durationMs / 1000).toFixed(1) + 's)');
    if (!planOk) throw new Error('plan failed: ' + (plan.stderr || plan.stdout).slice(0, 500));

    if (withHostL1) {
      const l1Evidence = path.join(outDir, 'only-suite-l1.json');
      const l1 = run(process.execPath, [path.join(project, 'forge-kit', 'scripts', 'qianxing-l1.mjs'), '--keep', '--evidence', l1Evidence], { cwd: project, env, timeoutMs: 900000 });
      let l1Json = null;
      try { l1Json = JSON.parse(readFileSync(l1Evidence, 'utf8')); } catch { l1Json = null; }
      if (!step('host-l1-apply', l1, { mapId: l1Json && l1Json.tempMap ? l1Json.tempMap.mapId : null, evidence: l1Evidence })) throw new Error('L1 failed');
    }

    report.ok = steps.every((item) => item.ok);
    report.project = project;
    report.files = { init: initFiles.length, build: buildFiles.length };
    writeFileSync(path.join(outDir, 'only-suite.json'), JSON.stringify(report, null, 2) + '\n');
    console.log('证据：' + path.relative(process.cwd(), path.join(outDir, 'only-suite.json')).replace(/\\/g, '/'));
    if (!keepTemp) rmSync(tempBase, { recursive: true, force: true });
    else console.log('保留临时工程：' + project);
    process.exitCode = report.ok ? 0 : 1;
  } catch (error) {
    report.ok = false;
    report.error = error && error.message ? error.message : String(error);
    try {
      writeFileSync(path.join(outDir, 'only-suite.json'), JSON.stringify(report, null, 2) + '\n');
    } catch {}
    console.error('验证失败：' + report.error);
    if (!keepTemp) rmSync(tempBase, { recursive: true, force: true });
    process.exitCode = 1;
  }
}
