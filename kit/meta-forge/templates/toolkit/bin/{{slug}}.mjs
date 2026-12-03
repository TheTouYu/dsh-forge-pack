#!/usr/bin/env node
import { commands } from '../lib/commands.mjs';

const args = process.argv.slice(2);
const name = args[0] || 'help';

if (name === 'help' || name === '--help' || name === '-h') {
  console.log('{{slug}} · 由 metaf init 生成的工具套件');
  console.log('');
  console.log('用法：node bin/{{slug}}.mjs <命令>');
  console.log('命令：' + Object.keys(commands).join(' / '));
  process.exitCode = 0;
} else if (Object.prototype.hasOwnProperty.call(commands, name)) {
  const result = commands[name](args.slice(1));
  if (result !== undefined) console.log(typeof result === 'string' ? result : JSON.stringify(result, null, 2));
  process.exitCode = 0;
} else {
  process.stderr.write('错误：未知命令 ' + name + '（可用：' + Object.keys(commands).join(' / ') + '）\n');
  process.exitCode = 2;
}
