#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { parseGlobal } from '../lib/core/args.mjs';
import { CliError, isCliError } from '../lib/core/errors.mjs';
import { loadRepo } from '../lib/core/repo.mjs';
import { COMMANDS, formatMainHelp, formatCommandHelp } from '../lib/core/help.mjs';
import { readText } from '../lib/core/util.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const kitRoot = dirname(here);
const version = (readText(join(kitRoot, 'VERSION'), null) || '0.0.0').trim();

async function printCommandHelp(command, argv) {
  const spec = COMMANDS[command];
  if (!spec) {
    console.log(formatMainHelp(version));
    return 0;
  }
  if (spec.inline) {
    console.log(command === 'version' ? 'metaf ' + version + ' · schema v1' : formatMainHelp(version));
    return 0;
  }
  try {
    const mod = await import(new URL(spec.module, import.meta.url).href);
    console.log(mod.help ? mod.help : formatCommandHelp(command, version));
  } catch (err) {
    console.log(formatCommandHelp(command, version));
  }
  return 0;
}

async function main() {
  const rawArgv = process.argv.slice(2);
  const { globals, rest } = parseGlobal(rawArgv);
  const command = rest[0] || (globals.version ? 'version' : 'help');
  const args = rest.slice(1);

  if (globals.version || command === 'version') {
    if (globals.json) process.stdout.write(JSON.stringify({ name: 'metaf', version: version, schemaVersion: 1 }) + '\n');
    else console.log('metaf ' + version + ' · schema v1');
    return 0;
  }
  if (globals.help && !rest.length) {
    console.log(formatMainHelp(version));
    return 0;
  }
  if (command === 'help') {
    const target = args[0];
    return target ? printCommandHelp(target, args) : (console.log(formatMainHelp(version)), 0);
  }
  const spec = COMMANDS[command];
  if (!spec) {
    throw new CliError('未知命令：' + command + '（可用：' + Object.keys(COMMANDS).join(' / ') + '）', { exitCode: 2, kind: 'usage' });
  }
  if (args.includes('--help') || args.includes('-h') || (globals.help && !args.length)) {
    return printCommandHelp(command, args);
  }
  const ctx = loadRepo({
    startDir: globals.repo || process.cwd(),
    requireRepo: spec.needsRepo,
    kitVersion: version,
    kitRoot
  });
  let mod;
  try {
    mod = await import(new URL(spec.module, import.meta.url).href);
  } catch (err) {
    throw new CliError('命令 ' + command + ' 的实现模块暂不可用（' + spec.module + '）：' + err.message, { exitCode: 3, kind: 'runtime' });
  }
  if (typeof mod.run !== 'function') {
    throw new CliError('命令 ' + command + ' 的模块未导出 run()：' + spec.module, { exitCode: 3, kind: 'runtime' });
  }
  const code = await mod.run(ctx, args, globals);
  return typeof code === 'number' ? code : 0;
}

main().then((code) => {
  process.exitCode = typeof code === 'number' ? code : 0;
}).catch((err) => {
  if (isCliError(err)) {
    process.stderr.write('错误：' + err.message + '\n');
    process.exitCode = err.exitCode;
  } else {
    process.stderr.write('错误：' + (err && err.message ? err.message : String(err)) + '\n');
    if (process.env.METAF_DEBUG) process.stderr.write((err && err.stack ? err.stack : '') + '\n');
    process.exitCode = 3;
  }
});
