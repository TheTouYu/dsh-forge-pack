// tools/lib/kit-deps.mjs — 让从模板复制出来的工具在三种目录布局下都能找到套件模块：
//   1) dsh-forge-pack init：<game>/forge-kit/{artkit,audiokit,assetkit,...}
//   2) 兄弟仓库：<parent>/game-forge/{artkit,audiokit,assetkit,...}
//   3) 直接在本仓库 templates/game/tools/ 内运行：<repo>/{artkit,audiokit,assetkit,...}
// 用法：import { importKit } from './lib/kit-deps.mjs';
//       const { sliceSheet } = await importKit('artkit/sheet.mjs');
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const TOOLS_DIR = dirname(dirname(fileURLToPath(import.meta.url))); // .../tools

export const KIT_ROOTS = [
  join(TOOLS_DIR, '..', 'forge-kit'),           // pack init 布局
  join(TOOLS_DIR, '..', '..', 'game-forge'),    // 相邻仓库布局
  join(TOOLS_DIR, '..', '..', '..'),            // 本仓库 templates/game/tools 内
  join(process.cwd(), 'forge-kit'),             // 从项目根运行时的兜底
  join(process.cwd(), '..', 'game-forge'),
].map((p) => p.replace(/[\\/]+$/, ''));

export function resolveKitFile(relativePath) {
  for (const root of KIT_ROOTS) {
    const file = join(root, relativePath);
    if (existsSync(file)) return file;
  }
  return null;
}

export async function importKit(relativePath) {
  const file = resolveKitFile(relativePath);
  if (!file) {
    throw new Error(
      '找不到套件模块 ' + relativePath + '。已尝试：' + KIT_ROOTS.join(' / ') +
      '。请把工具放在 <game>/tools/ 且项目里有 forge-kit/，或与 game-forge 仓库相邻。'
    );
  }
  return import(pathToFileURL(file).href);
}
