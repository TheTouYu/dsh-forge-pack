// 跨平台目录复制：Node v24.9 + Windows 下 fs.cpSync(recursive) 会以 0xC0000409
// （STATUS_STACK_BUFFER_OVERRUN）原生崩溃（pack 的 418 文件 game kit 树实测必现，
// 非 ASCII 路径同样触发；ASCII 小树偶发能过，不可作为原语）。
// 统一用 readdirSync + copyFileSync 显式遍历；不跟随符号链接。
import { copyFileSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** 复制单个文件（自动建父目录），返回 1。 */
export function copyFile(from, to) {
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
  return 1;
}

/** 递归复制文件或目录，返回复制文件数；跳过符号链接。 */
export function copyTree(from, to) {
  const info = statSync(from);
  if (info.isSymbolicLink()) return 0;
  if (!info.isDirectory()) return copyFile(from, to);
  mkdirSync(to, { recursive: true });
  let count = 0;
  for (const name of readdirSync(from)) {
    const source = join(from, name);
    const target = join(to, name);
    const child = statSync(source);
    if (child.isSymbolicLink()) continue;
    if (child.isDirectory()) count += copyTree(source, target);
    else if (child.isFile()) count += copyFile(source, target);
  }
  return count;
}
