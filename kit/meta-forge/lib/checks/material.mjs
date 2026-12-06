// 玩家可见素材 / 来源清单共用判定（v0.3）。
// validation-evidence 规则 C、adapter-hints 的 material hint 与 metaf doctor 共用同一口径，避免重复告警。
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { isObject } from '../core/util.mjs';

export const ASSET_DIRS = ['assets', 'assetkit', 'artkit'];
export const PROVENANCE_DEFAULT = 'project/assets/PROVENANCE.json';

// 第一个存在的玩家可见素材目录（返回 "assets/" 形式），无则 null。
export function visibleAssetDir(root) {
  for (const dir of ASSET_DIRS) {
    try {
      if (statSync(join(root, dir)).isDirectory()) return dir + '/';
    } catch (err) {
      // 目录不存在：继续
    }
  }
  return null;
}

// config.assetProvenance 可覆盖缺省来源清单路径。
export function provenancePath(config) {
  if (isObject(config) && typeof config.assetProvenance === 'string' && config.assetProvenance) return config.assetProvenance;
  return PROVENANCE_DEFAULT;
}

export function provenanceExists(root, config) {
  try {
    return statSync(join(root, provenancePath(config))).isFile();
  } catch (err) {
    return false;
  }
}

// { assetDir, declared, exists, needsProvenance }：needsProvenance = 有玩家可见素材但缺来源清单。
export function materialStatus(root, config) {
  const assetDir = visibleAssetDir(root);
  const declared = provenancePath(config);
  const exists = provenanceExists(root, config);
  return { assetDir, declared, exists, needsProvenance: Boolean(assetDir) && !exists };
}
