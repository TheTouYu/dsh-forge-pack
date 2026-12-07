// 跨平台目录复制：Node v24.9 + Windows 下 fs.cpSync(recursive) 可能以 0xC0000409
// （STATUS_STACK_BUFFER_OVERRUN）原生崩溃（非 ASCII 路径/较大目录树实测复现，无 JS 异常）。
// 模板内的构建/部署工具统一用 readdir + copyFileSync；不跟随符号链接。
import { copyFileSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

export function copyTree(from, to) {
  const info = statSync(from);
  if (info.isSymbolicLink()) return 0;
  if (!info.isDirectory()) {
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
    return 1;
  }
  mkdirSync(to, { recursive: true });
  let count = 0;
  for (const name of readdirSync(from)) {
    const source = join(from, name);
    const target = join(to, name);
    const child = statSync(source);
    if (child.isSymbolicLink()) continue;
    if (child.isDirectory()) count += copyTree(source, target);
    else if (child.isFile()) {
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(source, target);
      count += 1;
    }
  }
  return count;
}
