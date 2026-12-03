// 体验门禁扫描器（game-forge · TASK-1）
// 把「七侠传 10/100」的失败模式变成可执行检查：叙事死代码 / 角色同质 / 无成长 /
// 无演出 / 验收只有工程正确性。零依赖，只读文件系统，不执行被测项目代码。
//
// 用法：
//   import { scanExperience } from './lib/experience/scan.mjs';
//   const report = scanExperience('/path/to/game');
//
// 设计红线：宁可少报，不可误判。找不到可判断的信号时输出 p2 覆盖缺口，绝不输出 p0。

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join, relative, resolve, sep } from 'node:path';

export const SCHEMA_VERSION = 1;
export const TOOL = 'game-forge';

const SKIP_DIRS = new Set([
  'node_modules', '.git', 'coverage', 'dist', '.cache', 'tmp', 'shots', 'examples',
  // 套件/依赖/工具/素材目录不是游戏内容，扫描它们会把引擎导出误判成叙事死代码
  'forge-kit', 'metaf', 'tools', 'assets', 'reference', 'vendor', 'third_party',
]);
const CODE_EXTS = new Set(['.js', '.mjs', '.cjs', '.json', '.html', '.css']);
const VISIBLE_EXTS = new Set(['.js', '.mjs', '.cjs', '.json', '.html', '.css']);

const NARRATIVE_WORD = /(narrative|story|lore|taunt|dialogue|cutscene|tip)/i;
const HERO_FILE = /(hero|character|unit|roster|fighter)/i;
const HERO_COLLECTION = /(HERO|CHARACTER|UNIT|ROSTER|FIGHTER)/;
const SAVE_FILE = /(save|progress|profile|persist|store)/i;

const GROWTH_RE = new RegExp(
  'level[_-]?up|upgrade|skill[_-]?point|skill[_-]?tree|talent|relic|artifact|currency|growth|progression|prestige|perk|loadout|\\bxp\\b|\\bexp\\b|剑谱|升级|成长|经验|天赋|技能树|装备|养成',
  'gi',
);

const SURFACE_RE = new RegExp(
  'camera\\.(?:zoom|pan|shake|rotate)|cutscene|cinematic|dialogue|qte\\b|tween|letterbox|screenShake|shake\\(|过场|镜头|演出|对白|运镜',
  'gi',
);

const VALIDATION_RE = new RegExp(
  'playtest|play-test|blind ?test|usability|acceptance|experience.?test|perception|player.?value|player.?feedback|telemetry|survey|玩家|体验|试玩|盲测|手感|感受|反馈|问卷',
  'gi',
);

const FIX_HINTS = {
  narrativeWiring:
    '把叙事资产接入玩家可见路径（选人介绍 / 章节加载 / Boss 战前对峙 / 归位演出 / 结算台词），或删除死代码；只在 content 里写、没人 import 等于玩家看不到。',
  heroDifferentiation:
    '给每个角色至少一项专属机制（专属资源、专属操作、专属状态/连锁、关卡内专属目标），而不是只换颜色、数值和弹道形状；遮掉名字应能认出是谁。',
  heroPrototypes:
    '减少跨角色重复的技能原型；重复原型要绑定角色专属的触发条件、资源或联动，否则玩家体感就是同一个技能换了特效。',
  growthLoop:
    '补局内成长（升级/构筑/词条）与局外养成（等级/技能树/装备或剑谱/货币/收集/挑战目标），并把这些字段持久化到存档，给玩家「下一局想玩什么」的理由。',
  narrativeSurface:
    '补演出层：镜头推拉/震屏/慢动作、章节过场、战前对话、QTE 或可交互叙事，让关键节点有舞台感而不是纯刷怪。',
  validationEvidence:
    '在 test/ 或 acceptance 配置中固化体验验收：盲测/试玩记录、玩家原话、感知截图与难度数据；工程测试全绿不等于玩家会打高分。',
  scanCoverage:
    '确认传入的是游戏根目录（含 src/、index.html）。没有可见源码时扫描器拒绝给出 p0 结论。',
};

function toPosix(path) {
  return path.split(sep).join('/');
}

function listFiles(root) {
  const files = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      files.push(toPosix(relative(root, full)));
    }
  };
  walk(root);
  return files.sort();
}

function readText(root, rel) {
  try {
    return readFileSync(join(root, rel), 'utf8');
  } catch {
    return null;
  }
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function countMatches(text, regex) {
  const re = new RegExp(regex.source, regex.flags.includes('g') ? regex.flags : regex.flags + 'g');
  let count = 0;
  for (const _match of text.matchAll(re)) count += 1;
  return count;
}

function skipString(text, start) {
  const quote = text[start];
  for (let index = start + 1; index < text.length; index += 1) {
    if (text[index] === '\\') {
      index += 1;
      continue;
    }
    if (text[index] === quote) return index;
  }
  return text.length - 1;
}

/** 从 start 处的 [ 或 { 起提取配平块（字符串/注释感知），返回 { body, end } 或 null。 */
function extractBalanced(text, start) {
  const open = text[start];
  if (open !== '[' && open !== '{') return null;
  const close = open === '[' ? ']' : '}';
  let depth = 0;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (char === '"' || char === "'" || char === '`') {
      index = skipString(text, index);
      continue;
    }
    if (char === '/' && text[index + 1] === '/') {
      while (index < text.length && text[index] !== '\n') index += 1;
      continue;
    }
    if (char === '/' && text[index + 1] === '*') {
      index = text.indexOf('*/', index + 2);
      if (index === -1) return null;
      index += 1;
      continue;
    }
    if (char === open) depth += 1;
    else if (char === close) {
      depth -= 1;
      if (depth === 0) return { body: text.slice(start + 1, index), end: index };
    }
  }
  return null;
}

/** 顶层逗号切分（配平感知）。 */
function splitTopLevel(body) {
  const parts = [];
  let depth = 0;
  let current = '';
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    if (char === '"' || char === "'" || char === '`') {
      const end = skipString(body, index);
      current += body.slice(index, end + 1);
      index = end;
      continue;
    }
    if (char === '{' || char === '[' || char === '(') {
      depth += 1;
      current += char;
      continue;
    }
    if (char === '}' || char === ']' || char === ')') {
      depth -= 1;
      current += char;
      continue;
    }
    if (char === ',' && depth === 0) {
      parts.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  if (current.trim()) parts.push(current);
  return parts;
}

/** 数对象字面量的顶层字段数（含 shorthand 不支持，视为 0）。 */
function countObjectFields(body) {
  let count = 0;
  for (const part of splitTopLevel(body)) {
    if (/^\s*(?:['"][\w$ .-]+['"]|[A-Za-z_$][\w$]*)\s*:/.test(part)) count += 1;
  }
  return count;
}

function extractExports(text) {
  const names = new Set();
  for (const match of text.matchAll(/export\s+(?:async\s+)?(?:const|let|var|function|class)\s+([A-Za-z_$][\w$]*)/g)) {
    names.add(match[1]);
  }
  for (const match of text.matchAll(/export\s*\{([^}]*)\}/g)) {
    for (const piece of match[1].split(',')) {
      const name = piece.trim().split(/\s+as\s+/).pop();
      if (name) names.add(name);
    }
  }
  return [...names];
}

// ── 1. narrative-wiring ─────────────────────────────────────────────
function checkNarrativeWiring(root, files, visibleFiles, hasSource) {
  if (!hasSource) return [];
  const candidates = [];
  const candidateFiles = new Set();
  for (const rel of files) {
    const ext = extname(rel).toLowerCase();
    if (!['.js', '.mjs', '.cjs', '.json'].includes(ext)) continue;
    const base = rel.split('/').pop().replace(/\.[^.]+$/, '');
    const text = readText(root, rel);
    if (text === null) continue;
    const byName = NARRATIVE_WORD.test(base);
    let names;
    if (ext === '.json') {
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        continue;
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      names = Object.keys(parsed);
    } else {
      names = extractExports(text);
    }
    const matched = names.filter((name) => NARRATIVE_WORD.test(name));
    if (!byName && matched.length === 0) continue;
    const assets = byName ? names : matched;
    if (assets.length === 0) continue;
    candidates.push({ file: rel, assets });
    candidateFiles.add(rel);
  }
  if (candidates.length === 0) return [];

  const haystack = visibleFiles
    .filter((rel) => !candidateFiles.has(rel))
    .map((rel) => readText(root, rel) ?? '')
    .join('\n');
  const assets = [];
  for (const candidate of candidates) {
    for (const name of candidate.assets) {
      const refs = (haystack.match(new RegExp('\\b' + escapeRegExp(name) + '\\b', 'g')) ?? []).length;
      assets.push({ name, file: candidate.file, refs });
    }
  }
  const dead = assets.filter((asset) => asset.refs === 0);
  if (dead.length === 0) return [];
  return [
    {
      id: 'narrative-wiring',
      severity: 'p0',
      category: 'narrative-wiring',
      message:
        '叙事资产未接线：' + dead.length + '/' + assets.length + ' 个叙事导出在玩家可见代码中被引用 0 次（死代码）',
      file: dead[0].file,
      evidence: {
        deadAssets: dead.map((asset) => asset.name),
        assets,
        scannedVisibleFiles: visibleFiles.length - candidateFiles.size,
        definitionFiles: [...candidateFiles],
      },
      fixHint: FIX_HINTS.narrativeWiring,
    },
  ];
}

// ── 2. hero-differentiation ─────────────────────────────────────────
function extractHeroEntries(text, ext) {
  let collectionBody = null;
  if (ext === '.json') {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      return [];
    }
    if (Array.isArray(parsed)) collectionBody = JSON.stringify(parsed);
    else if (parsed && typeof parsed === 'object') {
      const key = Object.keys(parsed).find((name) => Array.isArray(parsed[name]) && HERO_COLLECTION.test(name));
      if (key) collectionBody = JSON.stringify(parsed[key]);
    }
  } else {
    let best = null;
    for (const match of text.matchAll(/(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*\[/g)) {
      if (!HERO_COLLECTION.test(match[1])) continue;
      const start = text.indexOf('[', match.index + match[0].length - 1);
      const block = extractBalanced(text, start);
      if (block && (best === null || block.body.length > best.length)) best = block.body;
    }
    if (!best) return [];
    collectionBody = best;
  }
  if (!collectionBody) return [];
  const chunks =
    ext === '.json'
      ? (() => {
          try {
            const parsed = JSON.parse(collectionBody);
            return parsed.map((entry) => ({ entry }));
          } catch {
            return [];
          }
        })()
      : splitTopLevel(collectionBody)
          .filter((chunk) => chunk.trim().startsWith('{'))
          .map((chunk) => {
            const block = extractBalanced(chunk.trim(), 0);
            return { inner: block ? block.body : chunk };
          });
  return chunks.map((chunk, index) => {
    let key = 'hero-' + (index + 1);
    let skillTypes = [];
    let passiveType = '';
    if (chunk.entry) {
      const entry = chunk.entry;
      key = entry.key || entry.id || entry.name || key;
      const skills = Array.isArray(entry.skills) ? entry.skills : [];
      skillTypes = skills.map((skill) => (skill && skill.type) || '').filter(Boolean);
      passiveType = (entry.passive && entry.passive.type) || '';
    } else {
      const inner = chunk.inner;
      const keyMatch = /(?:^|[,{\s])(?:key|id|name)\s*:\s*['"]([^'"]+)['"]/.exec(inner);
      if (keyMatch) key = keyMatch[1];
      const skillsMatch = /skills\s*:\s*\[/.exec(inner);
      if (skillsMatch) {
        const start = inner.indexOf('[', skillsMatch.index + skillsMatch[0].length - 1);
        const block = extractBalanced(inner, start);
        if (block) {
          skillTypes = [...block.body.matchAll(/type\s*:\s*['"]([A-Za-z_]+)['"]/g)].map((m) => m[1]);
        }
      }
      const passiveMatch = /passive\s*:\s*\{/.exec(inner);
      if (passiveMatch) {
        const start = inner.indexOf('{', passiveMatch.index + passiveMatch[0].length - 1);
        const block = extractBalanced(inner, start);
        if (block) {
          const typeMatch = /type\s*:\s*['"]([A-Za-z_]+)['"]/.exec(block.body);
          passiveType = typeMatch ? typeMatch[1] : '';
        }
      }
    }
    return { key, skillTypes, passiveType };
  });
}

function checkHeroDifferentiation(root, files) {
  const collections = [];
  for (const rel of files) {
    const ext = extname(rel).toLowerCase();
    if (!['.js', '.mjs', '.cjs', '.json'].includes(ext)) continue;
    if (!VISIBLE_EXTS.has(ext)) continue;
    const base = rel.split('/').pop().replace(/\.[^.]+$/, '');
    if (!HERO_FILE.test(base)) continue;
    const text = readText(root, rel);
    if (text === null) continue;
    const heroes = extractHeroEntries(text, ext);
    if (heroes.length >= 3) collections.push({ file: rel, heroes });
  }
  if (collections.length === 0) return [];
  collections.sort((a, b) => b.heroes.length - a.heroes.length);
  const { file, heroes } = collections[0];
  const findings = [];
  const signatures = heroes.map((hero) => [...hero.skillTypes].sort().join('+') + '|' + hero.passiveType);
  const groups = new Map();
  signatures.forEach((signature, index) => {
    if (!groups.has(signature)) groups.set(signature, []);
    groups.get(signature).push(heroes[index].key);
  });
  const uniqueSignatures = groups.size;
  const signatureRatio = uniqueSignatures / heroes.length;
  if (signatureRatio < 0.7) {
    const duplicateSignatures = [...groups.entries()]
      .filter(([, roles]) => roles.length > 1)
      .map(([signature, roles]) => ({ signature, roles }));
    findings.push({
      id: 'hero-differentiation',
      severity: 'p1',
      category: 'hero-differentiation',
      message:
        '角色机制同质化：' + heroes.length + ' 个角色只有 ' + uniqueSignatures + ' 种机制签名（去重率 ' +
        Math.round(signatureRatio * 100) + '% < 70%）',
      file,
      evidence: {
        roles: heroes.map((hero, index) => ({ key: hero.key, signature: signatures[index] })),
        duplicateSignatures,
        roleCount: heroes.length,
        uniqueSignatures,
      },
      fixHint: FIX_HINTS.heroDifferentiation,
    });
  }
  const allSkillTypes = heroes.flatMap((hero) => hero.skillTypes);
  if (allSkillTypes.length >= 6) {
    const counts = new Map();
    for (const type of allSkillTypes) counts.set(type, (counts.get(type) ?? 0) + 1);
    const uniqueSkillTypes = counts.size;
    const prototypeRatio = uniqueSkillTypes / allSkillTypes.length;
    if (prototypeRatio < 0.7) {
      const repeatedPrototypes = [...counts.entries()]
        .filter(([, count]) => count > 1)
        .sort((a, b) => b[1] - a[1])
        .map(([type, count]) => ({ type, count }));
      findings.push({
        id: 'hero-differentiation:skill-prototypes',
        severity: 'p1',
        category: 'hero-differentiation',
        message:
          '技能原型重复：' + allSkillTypes.length + ' 个技能只有 ' + uniqueSkillTypes + ' 种原型（' +
          Math.round((1 - prototypeRatio) * 100) + '% 重复：' +
          repeatedPrototypes.map((item) => item.type + '×' + item.count).join(' / ') + '）',
        file,
        evidence: {
          prototypes: [...counts.entries()].map(([type, count]) => ({ type, count })),
          repeatedPrototypes,
          totalSkills: allSkillTypes.length,
          uniqueSkillTypes,
          roleCount: heroes.length,
        },
        fixHint: FIX_HINTS.heroPrototypes,
      });
    }
  }
  return findings;
}

// ── 3. growth-loop ─────────────────────────────────────────────────
function countSaveFields(text, ext) {
  if (ext === '.json') {
    try {
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      return Object.keys(parsed).length;
    } catch {
      return null;
    }
  }
  let best = null;
  const consider = (body) => {
    const fields = countObjectFields(body);
    if (fields > 0 && (best === null || fields > best)) best = fields;
  };
  for (const match of text.matchAll(/(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*\{/g)) {
    if (!/DEFAULT|INITIAL|NEW|EMPTY|BASE|FRESH/i.test(match[1])) continue;
    const start = text.indexOf('{', match.index + match[0].length - 1);
    const block = extractBalanced(text, start);
    if (block) consider(block.body);
  }
  for (const match of text.matchAll(/function\s+([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/g)) {
    if (!/default|initial|new|fresh|create|empty|blank/i.test(match[1])) continue;
    const start = text.indexOf('{', match.index + match[0].length - 1);
    const functionBlock = extractBalanced(text, start);
    if (!functionBlock) continue;
    const ret = /return\s*\{/.exec(functionBlock.body);
    if (!ret) continue;
    const objStart = functionBlock.body.indexOf('{', ret.index + ret[0].length - 1);
    const objectBlock = extractBalanced(functionBlock.body, objStart);
    if (objectBlock) consider(objectBlock.body);
  }
  return best;
}

function checkGrowthLoop(root, files, visibleFiles, hasSource) {
  if (!hasSource) return [];
  const visibleText = visibleFiles.map((rel) => readText(root, rel) ?? '').join('\n');
  const growthKeywordHits = countMatches(visibleText, GROWTH_RE);
  let saveFile = null;
  let saveFields = null;
  for (const rel of files) {
    const ext = extname(rel).toLowerCase();
    if (!['.js', '.mjs', '.cjs', '.json'].includes(ext)) continue;
    const base = rel.split('/').pop().replace(/\.[^.]+$/, '');
    if (!SAVE_FILE.test(base)) continue;
    const text = readText(root, rel);
    if (text === null) continue;
    const fields = countSaveFields(text, ext);
    if (fields === null) continue;
    if (saveFields === null || fields > saveFields) {
      saveFields = fields;
      saveFile = rel;
    }
  }
  const thinSave = saveFields !== null && saveFields < 8;
  if (growthKeywordHits > 0 && !thinSave) return [];
  const reasons = [];
  if (growthKeywordHits === 0) reasons.push('成长/养成关键词 0 命中（levelUp/upgrade/xp/talent/skillTree/currency 等）');
  if (thinSave) reasons.push('初始存档仅 ' + saveFields + ' 个字段（<8）');
  return [
    {
      id: 'growth-loop',
      severity: 'p0',
      category: 'growth-loop',
      message: '无成长系统：' + reasons.join('；'),
      ...(saveFile ? { file: saveFile } : {}),
      evidence: {
        growthKeywordHits,
        growthKeywords: [
          'levelUp', 'upgrade', 'xp', 'skillPoint', 'skillTree', 'talent', 'relic',
          'artifact', 'currency', 'growth', 'progression', 'prestige', 'perk', 'loadout',
        ],
        saveFile,
        saveFields,
        saveFieldThreshold: 8,
      },
      fixHint: FIX_HINTS.growthLoop,
    },
  ];
}

// ── 4. narrative-surface ───────────────────────────────────────────
function checkNarrativeSurface(root, visibleFiles, hasSource) {
  if (!hasSource) return [];
  const text = visibleFiles.map((rel) => readText(root, rel) ?? '').join('\n');
  const hits = countMatches(text, SURFACE_RE);
  if (hits > 0) return [];
  return [
    {
      id: 'narrative-surface',
      severity: 'p1',
      category: 'narrative-surface',
      message: '无镜头语言/演出系统：src/ 与 index.html/styles.css 中 0 处镜头推拉/震屏/过场/对话/QTE/补间命中',
      evidence: {
        keywords: [
          'camera.zoom', 'camera.pan', 'camera.shake', 'cutscene', 'cinematic',
          'dialogue', 'qte', 'tween', 'letterbox', 'screenShake',
        ],
        hits: 0,
      },
      fixHint: FIX_HINTS.narrativeSurface,
    },
  ];
}

// ── 5. validation-evidence ─────────────────────────────────────────
function checkValidationEvidence(root, files, hasSource) {
  if (!hasSource) return [];
  let scriptText = '';
  if (files.includes('package.json')) {
    const raw = readText(root, 'package.json');
    try {
      const pkg = JSON.parse(raw ?? '{}');
      scriptText = Object.entries(pkg.scripts ?? {}).map(([name, value]) => name + ' ' + value).join('\n');
    } catch {
      scriptText = raw ?? '';
    }
  }
  const testText = files
    .filter((rel) => rel.startsWith('test/'))
    .map((rel) => readText(root, rel) ?? '')
    .join('\n');
  const acceptanceFiles = files.filter((rel) => /(acceptance|playtest|experience|ux-check|qa-check)/i.test(rel.split('/').pop()));
  const acceptanceText = acceptanceFiles.map((rel) => readText(root, rel) ?? '').join('\n');
  const hits = countMatches([scriptText, testText, acceptanceText].join('\n'), VALIDATION_RE);
  if (hits > 0) return [];
  return [
    {
      id: 'validation-evidence',
      severity: 'p1',
      category: 'validation-evidence',
      message: '验收只有工程正确性：package.json scripts、test/ 与 acceptance 配置中没有任何玩家/体验/试玩/盲测证据关键词',
      file: files.includes('package.json') ? 'package.json' : undefined,
      evidence: {
        scanned: {
          packageScripts: scriptText.length > 0,
          testFiles: files.filter((rel) => rel.startsWith('test/')).length,
          acceptanceFiles: acceptanceFiles.length,
        },
        matchingKeywords: [],
      },
      fixHint: FIX_HINTS.validationEvidence,
    },
  ];
}

function summarize(findings) {
  const summary = { p0: 0, p1: 0, p2: 0 };
  for (const finding of findings) summary[finding.severity] += 1;
  return summary;
}

const SEVERITY_ORDER = { p0: 0, p1: 1, p2: 2 };

/**
 * 扫描一个游戏目录，输出体验门禁报告。
 * @param {string} root 游戏根目录（含 src/ 与 index.html 的目录）
 * @param {{ now?: string | Date }} [options]
 * @returns {{schemaVersion:number, tool:string, generatedAt:string, root:string,
 *   summary:{p0:number,p1:number,p2:number},
 *   findings:Array<{id:string,severity:'p0'|'p1'|'p2',category:string,message:string,
 *     file?:string,evidence?:object,fixHint:string}>}}
 */
export function scanExperience(root, options = {}) {
  const target = resolve(root ?? '');
  if (!existsSync(target) || !statSync(target).isDirectory()) {
    const error = new Error('目录不存在或不是目录：' + (root ?? ''));
    error.exitCode = 2;
    throw error;
  }
  const files = listFiles(target);
  const visibleFiles = files.filter((rel) => {
    const ext = extname(rel).toLowerCase();
    if (!VISIBLE_EXTS.has(ext)) return false;
    return rel.startsWith('src/') || rel === 'index.html' || rel === 'styles.css';
  });
  const hasSource = visibleFiles.some(
    (rel) => rel.startsWith('src/') && ['.js', '.mjs', '.cjs'].includes(extname(rel).toLowerCase()),
  );

  let findings = [];
  if (!hasSource) {
    findings = [
      {
        id: 'scan-coverage',
        severity: 'p2',
        category: 'scan-coverage',
        message: '未发现可见游戏源码（src/ 为空或不存在），体验检查跳过：不对无法判断的项目输出 p0',
        evidence: { filesScanned: files.length, visibleFiles: visibleFiles.length },
        fixHint: FIX_HINTS.scanCoverage,
      },
    ];
  } else {
    findings = [
      ...checkNarrativeWiring(target, files, visibleFiles, hasSource),
      ...checkHeroDifferentiation(target, files),
      ...checkGrowthLoop(target, files, visibleFiles, hasSource),
      ...checkNarrativeSurface(target, visibleFiles, hasSource),
      ...checkValidationEvidence(target, files, hasSource),
    ];
  }
  findings.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.category.localeCompare(b.category));
  const generatedAt = options.now instanceof Date ? options.now.toISOString() : options.now ?? new Date().toISOString();
  return {
    schemaVersion: SCHEMA_VERSION,
    tool: TOOL,
    generatedAt,
    root: target,
    summary: summarize(findings),
    findings,
  };
}
