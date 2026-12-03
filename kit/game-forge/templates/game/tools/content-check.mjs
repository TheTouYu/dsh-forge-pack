#!/usr/bin/env node
// tools/content-check.mjs — 内容契约校验器（零依赖，可随模板复制到任意 GameForge 游戏仓库）。
//
// 校验目标：heroes / chapters / bosses / growth / story / audio / atlas / PROVENANCE 的
// 结构与引用不悬空。它是「内容长期扩展」的硬门禁，不是美术/玩法质量验收（后者见
// docs/EXPERIENCE-ACCEPTANCE.md 与 forge experience scan）。
//
// 用法（在游戏仓库根目录）:
//   node tools/content-check.mjs                 # 校验当前游戏目录
//   node tools/content-check.mjs --dir <game>    # 校验指定游戏目录
//   node tools/content-check.mjs --json          # 机读输出
//   node tools/content-check.mjs --strict        # warning 也当失败（后期/发布前用）
//   node tools/content-check.mjs --help
//
// 约定：
//   - 内容文件放 src/content/（.js/.mjs/.json 均可），按导出形状识别，不限制文件数量/导出名；
//     推荐命名 HEROES / CHAPTERS / BOSSES / GROWTH / STORY / AUDIO_TRACKS，见 docs/CONTENT-SCHEMA.md。
//   - 垂直切片早期允许缺省：story 数据、音频清单、atlas、PROVENANCE 不存在时只 warning；
//     文件存在后，引用必须真实存在，否则 error。
//   - 退出码：0 = 无 error（warning 不阻塞）；1 = 有 error 或参数/加载失败。
//
// 可 import: import { checkProject } from './content-check.mjs' → 返回 report 对象。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const CONTENT_CHECK_VERSION = 1;
export const CONTENT_DIR = 'src/content';

const HERO_HINT = /hero|character|fighter|角色/i;
const CHAPTER_HINT = /chapter|stage|act_|关卡|章节/i;
const BOSS_HINT = /boss|首领|bosses/i;
const GROWTH_HINT = /growth|dimension|progression|unlock|成长/i;
const STORY_HINT = /stor(y|ies)|cutscene|narrative|script|剧情|叙事/i;
const AUDIO_HINT = /audio|music|track|sound|bgm|音频|音乐/i;
const ATLAS_REF_KEY = /^(atlas|atlasKey|frame|frames|sprite|sprites|portrait|portraits|icon|icons|bg|background|backgrounds|tileset|texture|art|artKey)$/i;

const HELP = [
  'content-check — 内容契约校验（英雄/章节/Boss/成长/引用/PROVENANCE）',
  '',
  '用法: node tools/content-check.mjs [选项]',
  '',
  '选项:',
  '  --dir <path>   游戏仓库根目录（默认当前目录）',
  '  --json         输出稳定 JSON（含 findings / summary / content 统计）',
  '  --strict       warning 也视为失败（发布前用；垂直切片早期不要开）',
  '  --help         显示本帮助',
  '',
  '默认读取:',
  '  src/content/*.js|*.mjs|*.json   英雄/章节/Boss/成长/story/audio 数据',
  '  assets/dist/atlas.json          atlas 键（存在才校验引用）',
  '  project/audio/music.json        音频曲目 id（存在才校验 bgm/ambience）',
  '  project/assets/PROVENANCE.json  美术来源/占位符（存在才校验）',
  '',
  '示例:',
  '  node tools/content-check.mjs --json',
  '  node tools/content-check.mjs --dir ../qixia-shooter',
  '',
  '字段契约与 finding 清单见 docs/CONTENT-SCHEMA.md。',
].join('\n');

class CliError extends Error {}

function fail(message) {
  throw new CliError(message);
}

export function parseArgs(argv) {
  const options = { dir: null, json: false, strict: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') { options.help = true; continue; }
    if (arg === '--json') { options.json = true; continue; }
    if (arg === '--strict') { options.strict = true; continue; }
    if (arg === '--dir') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) fail('--dir 需要一个目录值');
      options.dir = value;
      i += 1;
      continue;
    }
    if (arg.startsWith('-')) fail('未知选项：' + arg + '（用 --help 查看用法）');
    fail('多余的参数：' + arg + '（content-check 不收位置参数，用 --dir 指定目录）');
  }
  return options;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function isFilled(value) {
  if (isNonEmptyString(value)) return true;
  if (Array.isArray(value)) return value.length > 0;
  if (isRecord(value)) return Object.keys(value).length > 0;
  return false;
}

function addFinding(findings, id, severity, message, file) {
  const finding = { id, severity, message };
  if (file) finding.file = file;
  findings.push(finding);
}

function categoryFromKey(key) {
  if (typeof key !== 'string') return null;
  if (HERO_HINT.test(key)) return 'hero';
  if (CHAPTER_HINT.test(key)) return 'chapter';
  if (BOSS_HINT.test(key)) return 'boss';
  if (GROWTH_HINT.test(key)) return 'growth';
  if (STORY_HINT.test(key)) return 'story';
  if (AUDIO_HINT.test(key)) return 'audio';
  return null;
}

function recordKind(record) {
  if (!isRecord(record)) return null;
  if (Array.isArray(record.scenes)) return 'story';
  if (Array.isArray(record.tracks) || Array.isArray(record.music)) return 'audio';
  if (Array.isArray(record.dimensions)) return 'growth';
  if (isRecord(record.mechanic)) return 'hero';
  if ('newMechanic' in record) return 'chapter';
  if (Array.isArray(record.phases)) return 'boss';
  if (Array.isArray(record.skills) && ('growthHook' in record || 'role' in record)) return 'hero';
  if ('visibility' in record && 'type' in record) return 'growth';
  return null;
}

function createSink() {
  return { heroes: [], chapters: [], bosses: [], growth: [], stories: [], audio: [], duplicates: [] };
}

function pushUnique(list, kind, value, file, sink) {
  const id = isRecord(value) && isNonEmptyString(value.id) ? value.id.trim() : '';
  if (!id) { list.push({ value, file }); return; }
  const existing = list.find((item) => isRecord(item.value) && isNonEmptyString(item.value.id) && item.value.id.trim() === id);
  if (existing) {
    sink.duplicates.push({ kind, id, file, firstFile: existing.file });
    return;
  }
  list.push({ value, file });
}

function addRecord(kind, record, file, sink) {
  if (kind === 'hero') pushUnique(sink.heroes, 'hero', record, file, sink);
  else if (kind === 'chapter') pushUnique(sink.chapters, 'chapter', record, file, sink);
  else if (kind === 'boss') pushUnique(sink.bosses, 'boss', record, file, sink);
  else if (kind === 'story') pushUnique(sink.stories, 'story', record, file, sink);
  else if (kind === 'growth') sink.growth.push({ value: record, file });
  else if (kind === 'audio') sink.audio.push({ value: record, file });
}

function walkValue(value, hint, file, depth, sink, seen) {
  if (depth > 6 || value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) {
      if (!isRecord(item)) { if (item && typeof item === 'object') walkValue(item, hint, file, depth + 1, sink, seen); continue; }
      const kind = recordKind(item) || hint;
      if (kind) addRecord(kind, item, file, sink);
      else walkValue(item, null, file, depth + 1, sink, seen);
    }
    return;
  }
  const kind = recordKind(value) || hint;
  if (kind) { addRecord(kind, value, file, sink); return; }
  for (const [key, child] of Object.entries(value)) {
    const childHint = categoryFromKey(key) || hint || null;
    walkValue(child, childHint, file, depth + 1, sink, seen);
  }
}

function readJsonFile(path) {
  try {
    return { ok: true, value: JSON.parse(readFileSync(path, 'utf8')) };
  } catch (error) {
    return { ok: false, error: (error && error.message) || String(error) };
  }
}

function findFirst(gameDir, relPaths) {
  for (const relPath of relPaths) {
    const target = join(gameDir, relPath);
    if (existsSync(target) && statSync(target).isFile()) return { path: target, rel: relPath };
  }
  return null;
}

function collectAudioIdsDeep(value, ids, depth = 0) {
  if (depth > 6 || value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) collectAudioIdsDeep(item, ids, depth + 1);
    return;
  }
  if (isNonEmptyString(value.id) && (value.kind || value.file || value.format || value.loop != null)) ids.add(value.id.trim());
  for (const child of Object.values(value)) {
    if (child && typeof child === 'object') collectAudioIdsDeep(child, ids, depth + 1);
  }
}

function trackIdsFrom(value) {
  const ids = [];
  if (Array.isArray(value)) {
    for (const item of value) if (isRecord(item) && isNonEmptyString(item.id)) ids.push(item.id.trim());
  } else if (isRecord(value)) {
    for (const list of [value.tracks, value.music, value.entries]) {
      if (Array.isArray(list)) ids.push(...trackIdsFrom(list));
    }
    if (isNonEmptyString(value.id) && (value.file || value.kind)) ids.push(value.id.trim());
  }
  return ids;
}

function storySceneIdsFrom(story) {
  const ids = [];
  const scenes = isRecord(story) && Array.isArray(story.scenes) ? story.scenes : [];
  for (const scene of scenes) if (isRecord(scene) && isNonEmptyString(scene.id)) ids.push(scene.id.trim());
  return ids;
}

async function loadContent(gameDir) {
  const findings = [];
  const sink = createSink();
  const contentDir = join(gameDir, CONTENT_DIR);
  const files = [];
  if (!existsSync(contentDir) || !statSync(contentDir).isDirectory()) {
    addFinding(findings, 'content-dir-missing', 'error',
      '找不到内容目录 ' + CONTENT_DIR + '/：从 templates/game 复制 src/content/ 后先填 heroes/chapters/growth，字段见 docs/CONTENT-SCHEMA.md', CONTENT_DIR);
    return { sink, files, findings };
  }
  for (const name of readdirSync(contentDir).sort()) {
    if (!/\.(js|mjs|json)$/i.test(name) || name.startsWith('.')) continue;
    files.push(join(contentDir, name));
  }
  if (files.length === 0) {
    addFinding(findings, 'content-empty', 'error', CONTENT_DIR + '/ 下没有 .js/.mjs/.json 内容文件（至少需要 heroes/chapters/growth）', CONTENT_DIR);
    return { sink, files, findings };
  }
  for (const file of files) {
    const rel = relative(gameDir, file);
    if (extname(file).toLowerCase() === '.json') {
      const parsed = readJsonFile(file);
      if (!parsed.ok) {
        addFinding(findings, 'content-load-failed', 'error', '内容 JSON 解析失败：' + parsed.error, rel);
        continue;
      }
      walkValue(parsed.value, null, rel, 0, sink, new Set());
      continue;
    }
    try {
      const stats = statSync(file);
      const url = pathToFileURL(file).href + '?v=' + stats.mtimeMs;
      const namespace = await import(url);
      const seen = new Set();
      for (const [key, value] of Object.entries(namespace)) {
        walkValue(value, categoryFromKey(key), rel, 0, sink, seen);
      }
    } catch (error) {
      const message = (error && error.message) || String(error);
      addFinding(findings, 'content-load-failed', 'error', '内容模块加载失败：' + message, rel);
    }
  }
  return { sink, files, findings };
}

function collectGrowthDimensions(sink) {
  const dimensions = [];
  const unlock = [];
  for (const entry of sink.growth) {
    if (isRecord(entry.value) && Array.isArray(entry.value.dimensions)) {
      for (const dimension of entry.value.dimensions) {
        if (isRecord(dimension)) dimensions.push({ value: dimension, file: entry.file });
      }
      if (Array.isArray(entry.value.unlock)) unlock.push(...entry.value.unlock);
      else if (isRecord(entry.value.unlock)) unlock.push(entry.value.unlock);
    } else if (isRecord(entry.value)) {
      dimensions.push({ value: entry.value, file: entry.file });
    }
  }
  return { dimensions, unlock };
}

function collectAtlasRefs(record, refs, file, depth = 0) {
  if (depth > 4 || !isRecord(record)) return;
  for (const [key, value] of Object.entries(record)) {
    if (ATLAS_REF_KEY.test(key)) {
      if (isNonEmptyString(value)) refs.push({ key: value.trim(), file });
      else if (Array.isArray(value)) {
        for (const item of value) if (isNonEmptyString(item)) refs.push({ key: item.trim(), file });
      }
      continue;
    }
    if (isRecord(value)) collectAtlasRefs(value, refs, file, depth + 1);
  }
}

export async function checkProject(gameDir) {
  const root = resolve(gameDir || process.cwd());
  const findings = [];
  const loaded = await loadContent(root);
  findings.push(...loaded.findings);
  const sink = loaded.sink;

  for (const dup of sink.duplicates) {
    addFinding(findings, 'duplicate-content-id', 'warning',
      dup.kind + ' id 重复：' + dup.id + '（' + dup.file + ' 与 ' + dup.firstFile + '），只保留第一个', dup.file);
  }

  // ---------- 英雄 ----------
  if (sink.heroes.length === 0) {
    addFinding(findings, 'heroes-missing', 'error',
      '未找到英雄数据：src/content/heroes.js 应导出 HEROES 数组（每人必须有 mechanic.signature），字段见 docs/CONTENT-SCHEMA.md');
  }
  sink.heroes.forEach((entry, index) => {
    const hero = entry.value;
    const label = isNonEmptyString(hero.id) ? hero.id.trim() : '第 ' + (index + 1) + ' 个英雄';
    for (const field of ['id', 'name', 'role']) {
      if (!isNonEmptyString(hero[field])) addFinding(findings, 'hero-missing-field', 'error', label + ' 缺少 ' + field + '（必填字符串）', entry.file);
    }
    const mechanic = hero.mechanic;
    if (!isRecord(mechanic)) {
      addFinding(findings, 'hero-mechanic-missing', 'error', label + ' 缺少 mechanic 对象：{name, resource?, signature[]}', entry.file);
    } else {
      if (!isNonEmptyString(mechanic.name)) addFinding(findings, 'hero-mechanic-missing', 'error', label + ' 的 mechanic.name 缺失', entry.file);
      if (!Array.isArray(mechanic.signature) || mechanic.signature.length === 0) {
        addFinding(findings, 'hero-signature-missing', 'error',
          label + ' 缺少 mechanic.signature（至少 1 个专属机制签名，如 charged_dash/parry_window；这是角色差异判定依据）', entry.file);
      }
    }
    if (!Array.isArray(hero.skills) || hero.skills.length === 0) {
      addFinding(findings, 'hero-skills-missing', 'error', label + ' 缺少 skills 数组（至少 1 个技能，技能要有 id/type）', entry.file);
    } else {
      hero.skills.forEach((skill, skillIndex) => {
        if (!isRecord(skill) || !isNonEmptyString(skill.id) || !isNonEmptyString(skill.type)) {
          addFinding(findings, 'hero-skill-missing-field', 'error', label + ' 的第 ' + (skillIndex + 1) + ' 个技能缺少 id 或 type', entry.file);
        }
      });
    }
    if (!isFilled(hero.growthHook) && !isRecord(hero.growthHook)) {
      addFinding(findings, 'hero-growth-hook-missing', 'error', label + ' 缺少 growthHook（字符串或 {dimension, text}，说明角色如何接入成长）', entry.file);
    }
  });

  if (sink.heroes.length > 0 && sink.heroes.length < 3) {
    addFinding(findings, 'heroes-too-few', 'warning',
      '当前 ' + sink.heroes.length + ' 名英雄：机制同质化判定要求 ≥3 人（先扩到 3 人再判定，避免盲区）');
  }
  if (sink.heroes.length >= 3) {
    const signatures = sink.heroes.map(({ value }) => {
      const list = isRecord(value.mechanic) && Array.isArray(value.mechanic.signature) ? value.mechanic.signature : [];
      return list.filter(isNonEmptyString).map((item) => item.trim()).sort().join('|');
    }).filter(Boolean);
    const unique = new Set(signatures).size;
    const ratio = unique / sink.heroes.length;
    if (ratio < 0.7) {
      addFinding(findings, 'hero-signature-homogeneous', 'error',
        '机制签名去重率 ' + Math.round(ratio * 100) + '%（' + unique + '/' + sink.heroes.length + '，要求 ≥70%）：角色同质化，参考 docs/EXPERIENCE-ACCEPTANCE.md R2');
    }
  }

  const allSkills = sink.heroes.flatMap(({ value }) => (Array.isArray(value.skills) ? value.skills : []));
  const skillTypes = allSkills.map((skill) => (isRecord(skill) && isNonEmptyString(skill.type) ? skill.type.trim() : '')).filter(Boolean);
  if (skillTypes.length > 0) {
    const uniqueTypes = new Set(skillTypes).size;
    const duplicateRate = 1 - uniqueTypes / skillTypes.length;
    if (duplicateRate >= 0.5) {
      addFinding(findings, 'skill-type-duplicate', 'warning',
        '技能 type 重复率 ' + Math.round(duplicateRate * 100) + '%（' + skillTypes.length + ' 个技能仅 ' + uniqueTypes + ' 种 type，要求 <50%）：技能原型重复，优先做专属机制而不是加同质技能');
    }
  }

  // ---------- Boss ----------
  const bossIds = new Set(sink.bosses.map(({ value }) => (isNonEmptyString(value.id) ? value.id.trim() : '')).filter(Boolean));
  sink.bosses.forEach((entry, index) => {
    const boss = entry.value;
    const label = isNonEmptyString(boss.id) ? boss.id.trim() : '第 ' + (index + 1) + ' 个 Boss';
    if (!isNonEmptyString(boss.id)) addFinding(findings, 'boss-missing-field', 'error', label + ' 缺少 id', entry.file);
    if (!Array.isArray(boss.phases) || boss.phases.length === 0) {
      addFinding(findings, 'boss-phases-missing', 'error', label + ' 缺少 phases 数组（每阶段 {hp, patterns[]}）', entry.file);
    } else {
      boss.phases.forEach((phase, phaseIndex) => {
        if (!isRecord(phase) || typeof phase.hp !== 'number' || !Number.isFinite(phase.hp) || phase.hp <= 0) {
          addFinding(findings, 'boss-phase-invalid', 'error', label + ' 第 ' + (phaseIndex + 1) + ' 阶段缺少合法 hp（>0 数字）', entry.file);
        } else if (!Array.isArray(phase.patterns) || phase.patterns.length === 0) {
          addFinding(findings, 'boss-phase-invalid', 'error', label + ' 第 ' + (phaseIndex + 1) + ' 阶段缺少 patterns（至少 1 个招式/行为）', entry.file);
        }
      });
    }
  });
  if (sink.bosses.length === 0 && sink.chapters.length > 0) {
    addFinding(findings, 'boss-data-missing', 'warning', '未找到 Boss 数据：章节的 boss 引用无法校验（可导出 BOSSES，或声明章节无 Boss）');
  }

  // ---------- 章节 ----------
  if (sink.chapters.length === 0) {
    addFinding(findings, 'chapters-missing', 'error', '未找到章节数据：src/content/chapters.js 应导出 CHAPTERS 与 BOSSES，字段见 docs/CONTENT-SCHEMA.md');
  }
  const storyIds = new Set();
  const storyWithoutId = [];
  for (const entry of sink.stories) {
    const ids = storySceneIdsFrom(entry.value);
    if (ids.length === 0) storyWithoutId.push(entry);
    for (const id of ids) storyIds.add(id);
  }
  for (const entry of storyWithoutId) {
    addFinding(findings, 'story-scenes-missing', 'error', 'story 数据缺少 scenes[].id，无法校验章节引用', entry.file);
  }
  const storyFiles = new Set(sink.stories.map((entry) => entry.file));
  const hasStoryData = sink.stories.length > 0 && storyIds.size > 0;

  const newMechanicNames = new Map();
  let storyRefs = 0;
  sink.chapters.forEach((entry, index) => {
    const chapter = entry.value;
    const label = isNonEmptyString(chapter.id) ? chapter.id.trim() : '第 ' + (index + 1) + ' 章';
    for (const field of ['id', 'title']) {
      if (!isNonEmptyString(chapter[field])) addFinding(findings, 'chapter-missing-field', 'error', label + ' 缺少 ' + field, entry.file);
    }
    if (!isFilled(chapter.newMechanic)) {
      addFinding(findings, 'chapter-new-mechanic-missing', 'error',
        label + ' 缺少 newMechanic：每章必须有至少 1 个新玩法元素（机关/新敌人行为/规则变化/新资源），不能只换皮与数值', entry.file);
    } else {
      const mechanicName = isNonEmptyString(chapter.newMechanic) ? chapter.newMechanic.trim() : (isRecord(chapter.newMechanic) && isNonEmptyString(chapter.newMechanic.name) ? chapter.newMechanic.name.trim() : '');
      if (mechanicName) {
        if (newMechanicNames.has(mechanicName)) {
          addFinding(findings, 'chapter-repeated-mechanic', 'warning',
            '章节 ' + label + ' 的 newMechanic「' + mechanicName + '」与 ' + newMechanicNames.get(mechanicName) + ' 重复：新机制不能复用描述', entry.file);
        } else {
          newMechanicNames.set(mechanicName, label);
        }
      }
      if (isRecord(chapter.newMechanic) && !isNonEmptyString(chapter.newMechanic.surface) && !isNonEmptyString(chapter.newMechanic.playerVisible)) {
        addFinding(findings, 'chapter-new-mechanic-surface', 'warning',
          label + ' 的 newMechanic 未声明 surface/playerVisible（玩家在哪个界面、第几秒能自己指出来）', entry.file);
      }
    }

    const narrative = chapter.narrative;
    const missingNarrative = [];
    if (!isRecord(narrative)) {
      addFinding(findings, 'chapter-narrative-missing', 'error',
        label + ' 缺少 narrative 对象：{intro, beats[], bossConfrontation, outro}（叙事资产必须接线）', entry.file);
    } else {
      for (const field of ['intro', 'beats', 'bossConfrontation', 'outro']) {
        if (!isFilled(narrative[field])) missingNarrative.push(field);
      }
      if (missingNarrative.length > 0) {
        addFinding(findings, 'chapter-narrative-missing', 'error', label + ' 的 narrative 缺字段：' + missingNarrative.join('/') + '（叙事资产不可为空）', entry.file);
      }
      const refs = [narrative.storyScenes, chapter.storyScenes, chapter.storyRefs]
        .find((value) => Array.isArray(value) && value.length > 0) || [];
      if (refs.length > 0) {
        storyRefs += refs.length;
        for (const ref of refs) {
          if (!isNonEmptyString(ref)) {
            addFinding(findings, 'story-scene-missing', 'error', label + ' 的 storyScenes 含非法场次引用：' + JSON.stringify(ref), entry.file);
          } else if (hasStoryData && !storyIds.has(ref.trim())) {
            addFinding(findings, 'story-scene-missing', 'error', label + ' 引用的 story 场次不存在：' + ref + '（已定义场次：' + [...storyIds].slice(0, 12).join('/') + (storyIds.size > 12 ? '…' : '') + '）', entry.file);
          }
        }
      } else if (isRecord(narrative)) {
        addFinding(findings, 'narrative-no-story-ref', 'warning',
          label + ' 有叙事文本但没声明 storyScenes：叙事资产可能只弹字不演出（垂直切片早期允许，接演出前必须补）', entry.file);
      }
    }

    if (!isNonEmptyString(chapter.bgm)) {
      addFinding(findings, 'chapter-bgm-missing', 'error', label + ' 缺少 bgm（每章必须有 BGM 曲目 id，与 project/audio/music.json 对齐）', entry.file);
    }
    if (!isNonEmptyString(chapter.objective)) {
      addFinding(findings, 'chapter-objective-missing', 'warning', label + ' 缺少 objective（玩家目标一句话）', entry.file);
    }
    if (!Array.isArray(chapter.enemies) || chapter.enemies.length === 0) {
      addFinding(findings, 'chapter-enemies-missing', 'warning', label + ' 缺少 enemies 数组（至少 1 个敌人/障碍 id）', entry.file);
    }
    if (!isFilled(chapter.boss)) {
      addFinding(findings, 'chapter-boss-missing', 'warning', label + ' 声明章节无 Boss（若确实无 Boss 可忽略；有对峙演出则必须填 boss）', entry.file);
    } else if (isNonEmptyString(chapter.boss) && sink.bosses.length > 0 && !bossIds.has(chapter.boss.trim())) {
      addFinding(findings, 'boss-missing', 'error', label + ' 引用的 boss 不存在：' + chapter.boss, entry.file);
    } else if (isRecord(chapter.boss) && !Array.isArray(chapter.boss.phases)) {
      addFinding(findings, 'boss-phases-missing', 'warning', label + ' 内联 boss 对象缺少 phases：优先用 BOSSES 注册后按 id 引用', entry.file);
    }
  });

  if (!hasStoryData && sink.chapters.length > 0) {
    const suffix = storyRefs > 0 ? '（共 ' + storyRefs + ' 处场次引用未校验）' : '';
    addFinding(findings, 'story-data-missing', 'warning',
      '未找到 story 数据（src/content/story*.js 或 story.json）：跳过 story 场次存在性检查' + suffix + '，垂直切片早期允许', [...storyFiles][0]);
  }

  // Boss storyRef 引用
  if (hasStoryData) {
    for (const entry of sink.bosses) {
      const boss = entry.value;
      if (isNonEmptyString(boss.storyRef) && !storyIds.has(boss.storyRef.trim())) {
        addFinding(findings, 'boss-story-ref-missing', 'error',
          (isNonEmptyString(boss.id) ? boss.id : 'Boss') + ' 的 storyRef 场次不存在：' + boss.storyRef, entry.file);
      }
    }
  }

  // ---------- 成长 ----------
  const growth = collectGrowthDimensions(sink);
  const dimensions = growth.dimensions;
  const dimensionIds = new Set(dimensions.map(({ value }) => (isNonEmptyString(value.id) ? value.id.trim() : '')).filter(Boolean));
  if (dimensions.length === 0) {
    addFinding(findings, 'growth-missing', 'error',
      '未找到成长数据：src/content/growth.js 应导出 GROWTH = {dimensions:[...], unlock:[...]}（≥3 维度）', CONTENT_DIR);
  } else {
    if (dimensions.length < 3) {
      addFinding(findings, 'growth-dimensions-low', 'error',
        '成长维度 ' + dimensions.length + ' < 3：至少 3 个维度（局内构筑/局外养成/角色联动/挑战/收集），参考 docs/EXPERIENCE-ACCEPTANCE.md R4');
    }
    const visible = dimensions.filter(({ value }) => value.visibility !== 'hidden');
    if (visible.length < 2) {
      addFinding(findings, 'growth-visible-low', 'error',
        '可见成长维度 ' + visible.length + ' < 2：至少 2 个维度对玩家可见（visibility 非 hidden），否则玩家感知不到成长');
    }
    const unlockFilled = growth.unlock.length > 0 || dimensions.some(({ value }) => isFilled(value.unlock));
    if (!unlockFilled) {
      addFinding(findings, 'growth-unlock-missing', 'warning', '成长未声明 unlock 曲线：补 GROWTH.unlock 或每个维度 unlock（何时解锁/提升）');
    }
    for (const entry of dimensions) {
      const dimension = entry.value;
      const label = isNonEmptyString(dimension.id) ? dimension.id.trim() : '未命名维度';
      if (!isNonEmptyString(dimension.id)) addFinding(findings, 'growth-dimension-invalid', 'error', label + ' 缺少 id', entry.file);
      const type = isNonEmptyString(dimension.type) ? dimension.type.trim().toLowerCase().replace(/[_-]/g, '') : '';
      if (!['ingame', 'meta'].includes(type)) {
        addFinding(findings, 'growth-dimension-invalid', 'error', label + ' 的 type 必须是 in-game 或 meta（当前 ' + JSON.stringify(dimension.type) + '）', entry.file);
      }
    }
  }

  // 英雄 growthHook 指向成长维度
  if (dimensionIds.size > 0) {
    for (const entry of sink.heroes) {
      const hook = entry.value.growthHook;
      if (!isRecord(hook) || !isNonEmptyString(hook.dimension)) continue;
      if (!dimensionIds.has(hook.dimension.trim())) {
        addFinding(findings, 'hero-growth-hook-dangling', 'error',
          (isNonEmptyString(entry.value.id) ? entry.value.id : '英雄') + ' 的 growthHook.dimension 不存在：' + hook.dimension + '（成长维度 id：' + [...dimensionIds].join('/') + '）', entry.file);
      }
    }
  }

  // ---------- 音频引用 ----------
  // 优先真实清单 project/audio/music.json；尚无清单时回退到音频计划 tools/media-sources.json（垂直切片早期）。
  const audioManifest = findFirst(root, ['project/audio/music.json', 'assets/audio/music.json', 'project/audio/manifest.json', 'assets/audio/manifest.json']);
  const audioPlan = findFirst(root, ['tools/media-sources.json', 'tools/audio-sources.json']);
  const audioIds = new Set();
  let audioSource = null;
  const audioFile = audioManifest || audioPlan;
  if (audioFile) {
    const parsed = readJsonFile(audioFile.path);
    if (!parsed.ok) {
      addFinding(findings, 'audio-manifest-invalid', 'error', '音频清单不是合法 JSON：' + parsed.error, audioFile.rel);
    } else {
      for (const id of trackIdsFrom(parsed.value)) audioIds.add(id);
      collectAudioIdsDeep(parsed.value, audioIds);
      if (audioIds.size === 0) {
        addFinding(findings, 'audio-manifest-invalid', 'warning', '音频清单里没有可识别的 track id（tracks[].id）', audioFile.rel);
      } else {
        audioSource = audioFile.rel;
      }
    }
  }
  for (const entry of sink.audio) {
    for (const id of trackIdsFrom(entry.value)) audioIds.add(id);
    collectAudioIdsDeep(entry.value, audioIds);
  }
  if (audioIds.size === 0 && sink.chapters.length > 0) {
    addFinding(findings, 'audio-manifest-missing', 'warning',
      '未找到音频清单（project/audio/music.json）或音频计划（tools/media-sources.json）：跳过 BGM/环境音存在性检查，垂直切片早期允许；接音频后必须补');
  } else if (audioManifest === null && audioSource) {
    addFinding(findings, 'audio-manifest-missing', 'warning',
      'project/audio/music.json 尚未生成，按音频计划 ' + audioSource + ' 校验引用（media-ingest 生成清单后以清单为准）', audioSource);
  }
  if (audioIds.size > 0) {
    for (const entry of sink.chapters) {
      const chapter = entry.value;
      const label = isNonEmptyString(chapter.id) ? chapter.id.trim() : '章节';
      for (const field of ['bgm', 'ambience']) {
        const value = chapter[field];
        if (isNonEmptyString(value) && !audioIds.has(value.trim())) {
          addFinding(findings, 'audio-track-missing', 'error',
            label + ' 的 ' + field + ' 曲目不存在：' + value + '（' + audioSource + ' 共 ' + audioIds.size + ' 首；新曲目先登记音频计划/清单）', entry.file);
        }
      }
    }
  }

  // ---------- atlas 引用 ----------
  const atlas = findFirst(root, ['assets/dist/atlas.json', 'project/assets/atlas.json']);
  const atlasRefs = [];
  for (const entry of sink.heroes) collectAtlasRefs(entry.value, atlasRefs, entry.file);
  for (const entry of sink.chapters) collectAtlasRefs(entry.value, atlasRefs, entry.file);
  for (const entry of sink.bosses) collectAtlasRefs(entry.value, atlasRefs, entry.file);
  if (!atlas) {
    if (atlasRefs.length > 0) {
      addFinding(findings, 'atlas-manifest-missing', 'warning',
        '未找到 atlas（assets/dist/atlas.json）：跳过 ' + atlasRefs.length + ' 处美术键存在性检查，垂直切片早期允许', 'assets/dist/atlas.json');
    }
  } else {
    const parsed = readJsonFile(atlas.path);
    if (!parsed.ok) {
      addFinding(findings, 'atlas-manifest-invalid', 'error', 'atlas 不是合法 JSON：' + parsed.error, atlas.rel);
    } else {
      const atlasKeys = new Set();
      for (const bucket of ['images', 'frames', 'atlas', 'sprites']) {
        const group = parsed.value && parsed.value[bucket];
        if (isRecord(group)) for (const key of Object.keys(group)) atlasKeys.add(key);
      }
      for (const group of Object.values(parsed.value || {})) {
        if (isRecord(group) && !Array.isArray(group)) {
          // 只把看起来像资源桶的对象并进来（排除 version 等标量）
          const keys = Object.keys(group);
          if (keys.length > 0 && keys.every((key) => typeof group[key] === 'object')) {
            for (const key of keys) atlasKeys.add(key);
          }
        }
      }
      for (const ref of atlasRefs) {
        if (!atlasKeys.has(ref.key)) {
          addFinding(findings, 'atlas-key-missing', 'error', '内容引用的 atlas 键不存在：' + ref.key, ref.file);
        }
      }
    }
  }

  // ---------- PROVENANCE：占位符不得交付 ----------
  const provenance = findFirst(root, ['project/assets/PROVENANCE.json', 'assets/PROVENANCE.json']);
  if (!provenance) {
    addFinding(findings, 'provenance-missing', 'warning',
      '未找到 project/assets/PROVENANCE.json：美术来源未登记，交付前必须补（占位符不得进入交付）', 'project/assets/PROVENANCE.json');
  } else {
    const parsed = readJsonFile(provenance.path);
    if (!parsed.ok) {
      addFinding(findings, 'provenance-invalid', 'error', 'PROVENANCE 不是合法 JSON：' + parsed.error, provenance.rel);
    } else if (!Array.isArray(parsed.value.assets)) {
      addFinding(findings, 'provenance-invalid', 'error', 'PROVENANCE 缺少 assets 数组（见 artkit/provenance.mjs 的 schema）', provenance.rel);
    } else {
      const undelivered = [];
      for (const asset of parsed.value.assets) {
        if (!isRecord(asset)) continue;
        if (asset.sourceType === 'procedural-placeholder' && asset.delivered === true) {
          addFinding(findings, 'provenance-placeholder-delivered', 'error',
            '占位美术被标记为已交付：' + (isNonEmptyString(asset.id) ? asset.id : '未命名资产') + '（procedural-placeholder 不得 delivered=true，玩家第一眼就会判定低成本）', provenance.rel);
        }
        if (asset.delivered === false) undelivered.push(isNonEmptyString(asset.id) ? asset.id : '未命名资产');
      }
      if (undelivered.length > 0) {
        addFinding(findings, 'provenance-undelivered', 'warning',
          '仍有 ' + undelivered.length + ' 个资产 delivered=false（' + undelivered.slice(0, 8).join('/') + (undelivered.length > 8 ? '…' : '') + '）：交付前必须清零或替换为真实美术', provenance.rel);
      }
    }
  }

  findings.sort((a, b) => {
    const order = { error: 0, warning: 1 };
    if (order[a.severity] !== order[b.severity]) return order[a.severity] - order[b.severity];
    if (a.id !== b.id) return a.id < b.id ? -1 : 1;
    return a.message < b.message ? -1 : a.message > b.message ? 1 : 0;
  });
  const summary = {
    error: findings.filter((finding) => finding.severity === 'error').length,
    warning: findings.filter((finding) => finding.severity === 'warning').length,
  };
  const content = {
    heroes: sink.heroes.length,
    chapters: sink.chapters.length,
    bosses: sink.bosses.length,
    growthDimensions: dimensions.length,
    storyScenes: storyIds.size,
    audioTracks: audioIds.size,
  };
  return {
    schemaVersion: CONTENT_CHECK_VERSION,
    tool: 'content-check',
    root,
    ok: summary.error === 0,
    summary,
    content,
    findings,
    sources: {
      contentFiles: loaded.files.map((file) => relative(root, file)),
      audio: audioSource || null,
      atlas: atlas ? atlas.rel : null,
      provenance: provenance ? provenance.rel : null,
    },
  };
}

function humanLines(report, options) {
  const lines = [];
  lines.push('[content] 内容契约校验 · ' + report.root);
  lines.push('[content] 英雄 ' + report.content.heroes + ' · 章节 ' + report.content.chapters + ' · Boss ' + report.content.bosses
    + ' · 成长维度 ' + report.content.growthDimensions + ' · story 场次 ' + report.content.storyScenes + ' · 音频曲目 ' + report.content.audioTracks);
  for (const finding of report.findings) {
    const mark = finding.severity === 'error' ? 'x' : '!';
    lines.push('[content] ' + mark + ' [' + finding.id + '] ' + finding.message + (finding.file ? '（' + finding.file + '）' : ''));
  }
  const result = report.ok ? '通过' : '未通过';
  lines.push('[content] 结果：error ' + report.summary.error + ' · warning ' + report.summary.warning + ' → ' + result);
  if (report.ok) {
    lines.push('[content] 下一步：垂直切片继续跑 docs/EXPERIENCE-ACCEPTANCE.md 的 validation 证据；warning 在交付前清零。');
  } else {
    lines.push('[content] 先修 error 再交付；字段与 finding 清单见 docs/CONTENT-SCHEMA.md。');
  }
  if (!options.strict && report.ok && report.summary.warning > 0) lines.push('[content] 提示：--strict 可把 warning 也当失败（发布前用）。');
  return lines;
}

async function main(argv) {
  const options = parseArgs(argv);
  if (options.help) {
    console.log(HELP);
    return 0;
  }
  const gameDir = resolve(options.dir || process.cwd());
  if (!existsSync(gameDir) || !statSync(gameDir).isDirectory()) {
    fail('游戏目录不存在：' + gameDir);
  }
  const report = await checkProject(gameDir);
  const ok = options.strict ? report.summary.error === 0 && report.summary.warning === 0 : report.ok;
  if (options.json) {
    console.log(JSON.stringify({ ...report, ok }, null, 2));
  } else {
    for (const line of humanLines(report, options)) console.log(line);
    if (options.strict && report.ok && report.summary.warning > 0) {
      console.log('[content] --strict：warning 视为失败（' + report.summary.warning + ' 条）');
    }
  }
  return ok ? 0 : 1;
}

const isDirectRun = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    console.error('[content] 失败：' + message);
    if (process.env.CONTENT_CHECK_DEBUG === '1' && error && error.stack) console.error(error.stack);
    process.exitCode = 1;
  }
}
