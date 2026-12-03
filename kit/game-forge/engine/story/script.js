/**
 * engine/story/script.js — 剧本科（story script）数据结构 + 校验。
 *
 * 剧本是纯数据（JSON 或 JS 导出的普通对象），由 CutscenePlayer 解释执行。
 * 本模块不做演出、不依赖 DOM，可作为 CLI/CI 门禁（templates/game/tools/story-check.mjs）。
 *
 * 剧本形状（schemaVersion 1）：
 *   {
 *     schemaVersion: 1,
 *     id: 'chapter-1',
 *     title: '长虹贯日',
 *     chapter: 1,
 *     scenes: [
 *       { id: 'opening', bgm: 'music_loop', beats: [ {...beat}, ... ] },
 *     ],
 *   }
 *
 * 节拍（beat）类型（BEAT_TYPES）：
 *   dialogue  {who, text, portrait?, expression?, speed?, voice?}
 *   wait      {ms}
 *   camera    {x?, y?, zoom?, shake?, duration?, ease?}
 *   fade      {to: 'black'|null, duration?}
 *   letterbox {on}
 *   sfx       {name}
 *   music     {name, volume?, fadeMs?}
 *   portrait  {who, expression, side?}
 *   choice    {options: [{text, next?}]}
 *   qte       {prompt?, windowMs?, keys?}      // 预留：时间窗内响应
 *   video     {src, skippable?}
 *   jump      {scene}
 *   end       （场景/整段结束）
 *
 * 校验约定：
 *   - error  = 结构错误 / 引用不存在，必须修（CLI exit 1）；
 *   - warning = 可演出但质量/资产风险（无 dialogue 的场景、资产缺失、不可达节拍）；
 *   - {assets: {images, audio}} 传入时检查立绘帧名 / 音频名；strictAssets 时缺失升级为 error。
 */
import { EASE } from '../math/ease.js';

export const STORY_SCHEMA_VERSION = 1;

export const BEAT_TYPES = Object.freeze([
  'dialogue',
  'wait',
  'camera',
  'fade',
  'letterbox',
  'sfx',
  'music',
  'portrait',
  'choice',
  'qte',
  'video',
  'jump',
  'end',
]);

const BEAT_TYPE_SET = new Set(BEAT_TYPES);
const SIDES = new Set(['left', 'right', 'center']);
const MAX_LINE_CHARS = 80;

export function isBeatType(type) {
  return typeof type === 'string' && BEAT_TYPE_SET.has(type);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function isNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isPositive(value) {
  return isNumber(value) && value > 0;
}

function isNonNegative(value) {
  return isNumber(value) && value >= 0;
}

function normalizeKeys(table) {
  if (!table) return null;
  if (Array.isArray(table)) return new Set(table);
  if (table instanceof Set) return table;
  if (typeof table === 'object') return new Set(Object.keys(table));
  return null;
}

function safeArray(value) {
  return Array.isArray(value) ? value : [];
}

/**
 * 校验剧本。返回 { ok, errors, warnings, schemaVersion }。
 * errors/warnings 每项 { path, message, code }，path 精确定位到 scenes[0].beats[2].text。
 */
export function validateStoryScript(script, options = {}) {
  const errors = [];
  const warnings = [];
  const assets = options.assets || null;
  const imageKeys = assets && assets.images ? normalizeKeys(assets.images) : null;
  const audioKeys = assets && assets.audio ? normalizeKeys(assets.audio) : null;
  const strictAssets = options.strictAssets === true;
  const fail = (path, message, code) => errors.push({ path, message, code: code || 'invalid' });
  const warn = (path, message, code) => warnings.push({ path, message, code: code || 'quality' });
  const assetWarn = (path, message) => {
    if (strictAssets) errors.push({ path, message, code: 'asset-missing' });
    else warnings.push({ path, message, code: 'asset-missing' });
  };
  const checkImage = (path, name) => {
    if (imageKeys && name && !imageKeys.has(name)) assetWarn(path, '立绘帧不存在：' + name);
  };
  const checkAudio = (path, name) => {
    if (audioKeys && name && !audioKeys.has(name)) assetWarn(path, '音频不存在：' + name);
  };

  if (!isObject(script)) {
    errors.push({ path: 'script', message: '剧本必须是普通对象', code: 'invalid-script' });
    return { ok: false, errors, warnings, schemaVersion: STORY_SCHEMA_VERSION };
  }
  if (script.schemaVersion !== STORY_SCHEMA_VERSION) {
    fail('script.schemaVersion', 'schemaVersion 必须为 ' + STORY_SCHEMA_VERSION + '，收到 ' + JSON.stringify(script.schemaVersion), 'schema-version');
  }
  if (!isNonEmptyString(script.id)) fail('script.id', '缺少剧本 id（非空字符串）', 'missing-id');
  if (!isNonEmptyString(script.title)) fail('script.title', '缺少剧本 title（非空字符串）', 'missing-title');
  if (script.chapter != null && !isNonNegative(script.chapter)) {
    fail('script.chapter', 'chapter 必须是非负数字', 'invalid-chapter');
  }
  if (!Array.isArray(script.scenes) || script.scenes.length === 0) {
    fail('script.scenes', 'scenes 必须是非空数组', 'missing-scenes');
    return { ok: false, errors, warnings, schemaVersion: STORY_SCHEMA_VERSION };
  }

  // 先收集场景 id，供 jump/choice.next 跨场景引用检查。
  const sceneIds = new Set();
  script.scenes.forEach((scene, index) => {
    if (!isObject(scene) || !isNonEmptyString(scene.id)) return;
    if (sceneIds.has(scene.id)) fail('scenes[' + index + '].id', '场景 id 重复：' + scene.id, 'duplicate-scene');
    else sceneIds.add(scene.id);
  });

  let totalBeats = 0;
  let totalDialogues = 0;
  let totalPerformance = 0;

  script.scenes.forEach((scene, sceneIndex) => {
    const scenePath = 'scenes[' + sceneIndex + ']';
    if (!isObject(scene)) {
      fail(scenePath, '场景必须是普通对象', 'invalid-scene');
      return;
    }
    if (!isNonEmptyString(scene.id)) fail(scenePath + '.id', '场景缺少 id（非空字符串）', 'missing-scene-id');
    if (scene.bgm != null) {
      if (!isNonEmptyString(scene.bgm)) fail(scenePath + '.bgm', 'bgm 必须是非空字符串', 'invalid-bgm');
      else checkAudio(scenePath + '.bgm', scene.bgm);
    }
    if (!Array.isArray(scene.beats)) {
      fail(scenePath + '.beats', 'beats 必须是数组', 'missing-beats');
      return;
    }
    if (scene.beats.length === 0) {
      warn(scenePath + '.beats', '场景没有任何节拍（演出为空）', 'empty-scene');
    }

    let sceneDialogues = 0;
    let terminated = false;

    scene.beats.forEach((beat, beatIndex) => {
      const path = scenePath + '.beats[' + beatIndex + ']';
      if (!isObject(beat)) {
        fail(path, '节拍必须是普通对象', 'invalid-beat');
        return;
      }
      const type = beat.type;
      if (!isBeatType(type)) {
        fail(path + '.type', '未知节拍类型 ' + JSON.stringify(type) + '，允许：' + BEAT_TYPES.join(', '), 'invalid-beat-type');
        return;
      }
      if (terminated && type !== 'end') {
        warn(path, '该节拍不可达（前面已有 end/jump 提前结束）', 'unreachable-beat');
      }
      totalBeats += 1;

      switch (type) {
        case 'dialogue': {
          totalDialogues += 1;
          sceneDialogues += 1;
          totalPerformance += 1;
          if (!isNonEmptyString(beat.who)) fail(path + '.who', 'dialogue 缺少 who', 'missing-who');
          if (!isNonEmptyString(beat.text)) fail(path + '.text', 'dialogue 缺少 text', 'missing-text');
          else if (beat.text.length > MAX_LINE_CHARS) {
            warn(path + '.text', '单句台词 ' + beat.text.length + ' 字，建议 <= ' + MAX_LINE_CHARS + ' 字（拆句或分页）', 'long-line');
          }
          if (beat.portrait != null) {
            if (!isNonEmptyString(beat.portrait)) fail(path + '.portrait', 'portrait 必须是帧名字符串或 null', 'invalid-portrait');
            else checkImage(path + '.portrait', beat.portrait);
          }
          if (beat.expression != null && !isNonEmptyString(beat.expression)) {
            fail(path + '.expression', 'expression 必须是非空字符串', 'invalid-expression');
          }
          if (beat.speed != null && !isPositive(beat.speed)) {
            fail(path + '.speed', 'speed（打字机 cps）必须是正数', 'invalid-speed');
          }
          if (beat.voice != null) {
            if (!isNonEmptyString(beat.voice)) fail(path + '.voice', 'voice 必须是非空字符串', 'invalid-voice');
            else checkAudio(path + '.voice', beat.voice);
          }
          break;
        }
        case 'wait': {
          if (!isPositive(beat.ms)) fail(path + '.ms', 'wait 需要正数 ms', 'invalid-wait');
          else if (beat.ms > 8000) warn(path + '.ms', 'wait ' + beat.ms + 'ms 过长，玩家可能以为卡死', 'long-wait');
          break;
        }
        case 'camera': {
          const hasTarget = isNumber(beat.x) || isNumber(beat.y) || isNumber(beat.zoom) || isNumber(beat.shake);
          if (!hasTarget) fail(path, 'camera 至少需要 x / y / zoom / shake 之一', 'empty-camera');
          if (beat.x != null && !isNumber(beat.x)) fail(path + '.x', 'camera.x 必须是数字', 'invalid-camera');
          if (beat.y != null && !isNumber(beat.y)) fail(path + '.y', 'camera.y 必须是数字', 'invalid-camera');
          if (beat.zoom != null && (!isPositive(beat.zoom) || beat.zoom > 20)) {
            fail(path + '.zoom', 'camera.zoom 必须在 (0, 20]', 'invalid-camera');
          }
          if (beat.shake != null && (!isNumber(beat.shake) || beat.shake < 0 || beat.shake > 1)) {
            fail(path + '.shake', 'camera.shake 必须在 [0, 1]', 'invalid-camera');
          }
          if (beat.duration != null && !isNonNegative(beat.duration)) {
            fail(path + '.duration', 'camera.duration 必须是非负秒数', 'invalid-camera');
          }
          if (beat.ease != null && !Object.prototype.hasOwnProperty.call(EASE, beat.ease)) {
            fail(path + '.ease', '未知缓动 ' + JSON.stringify(beat.ease) + '，允许：' + Object.keys(EASE).join(', '), 'invalid-ease');
          }
          break;
        }
        case 'fade': {
          if (beat.to !== null && beat.to !== 'black') {
            fail(path + '.to', "fade.to 只能是 'black' 或 null", 'invalid-fade');
          }
          if (beat.duration != null && !isNonNegative(beat.duration)) {
            fail(path + '.duration', 'fade.duration 必须是非负秒数', 'invalid-fade');
          }
          break;
        }
        case 'letterbox': {
          if (typeof beat.on !== 'boolean') fail(path + '.on', 'letterbox.on 必须是布尔值', 'invalid-letterbox');
          break;
        }
        case 'sfx': {
          if (!isNonEmptyString(beat.name)) fail(path + '.name', 'sfx 缺少 name', 'missing-audio');
          else {
            totalPerformance += 1;
            checkAudio(path + '.name', beat.name);
          }
          break;
        }
        case 'music': {
          if (!isNonEmptyString(beat.name)) fail(path + '.name', 'music 缺少 name', 'missing-audio');
          else checkAudio(path + '.name', beat.name);
          if (beat.volume != null && (!isNumber(beat.volume) || beat.volume < 0 || beat.volume > 1)) {
            fail(path + '.volume', 'music.volume 必须在 [0, 1]', 'invalid-audio');
          }
          if (beat.fadeMs != null && !isNonNegative(beat.fadeMs)) fail(path + '.fadeMs', 'music.fadeMs 必须是非负毫秒', 'invalid-audio');
          break;
        }
        case 'portrait': {
          if (!isNonEmptyString(beat.who)) fail(path + '.who', 'portrait 缺少 who', 'missing-who');
          if (beat.expression != null && !isNonEmptyString(beat.expression)) {
            fail(path + '.expression', 'portrait.expression 必须是非空字符串', 'invalid-expression');
          }
          if (beat.side != null && !SIDES.has(beat.side)) {
            fail(path + '.side', "portrait.side 只能是 left / right / center", 'invalid-side');
          }
          break;
        }
        case 'choice': {
          totalPerformance += 1;
          if (!Array.isArray(beat.options) || beat.options.length === 0) {
            fail(path + '.options', 'choice.options 必须是非空数组', 'missing-options');
            break;
          }
          beat.options.forEach((option, optionIndex) => {
            const optionPath = path + '.options[' + optionIndex + ']';
            if (!isObject(option)) {
              fail(optionPath, '选项必须是普通对象', 'invalid-option');
              return;
            }
            if (!isNonEmptyString(option.text)) fail(optionPath + '.text', '选项缺少 text', 'missing-option-text');
            if (option.next != null) {
              if (!isNonEmptyString(option.next)) fail(optionPath + '.next', '选项 next 必须是非空场景 id', 'invalid-next');
              else if (!sceneIds.has(option.next)) fail(optionPath + '.next', '选项跳转到不存在的场景：' + option.next, 'missing-scene-ref');
            }
          });
          break;
        }
        case 'qte': {
          totalPerformance += 1;
          if (beat.prompt != null && !isNonEmptyString(beat.prompt)) fail(path + '.prompt', 'qte.prompt 必须是非空字符串', 'invalid-qte');
          if (beat.windowMs != null && !isPositive(beat.windowMs)) fail(path + '.windowMs', 'qte.windowMs 必须是正数毫秒', 'invalid-qte');
          if (beat.keys != null && (!Array.isArray(beat.keys) || beat.keys.some((key) => !isNonEmptyString(key)))) {
            fail(path + '.keys', 'qte.keys 必须是非空字符串数组', 'invalid-qte');
          }
          break;
        }
        case 'video': {
          totalPerformance += 1;
          if (!isNonEmptyString(beat.src)) fail(path + '.src', 'video 缺少 src', 'missing-video-src');
          if (beat.skippable != null && typeof beat.skippable !== 'boolean') {
            fail(path + '.skippable', 'video.skippable 必须是布尔值', 'invalid-video');
          }
          break;
        }
        case 'jump': {
          if (!isNonEmptyString(beat.scene)) fail(path + '.scene', 'jump 缺少目标 scene', 'missing-scene-ref');
          else if (!sceneIds.has(beat.scene)) fail(path + '.scene', 'jump 到不存在的场景：' + beat.scene, 'missing-scene-ref');
          terminated = true;
          break;
        }
        case 'end': {
          terminated = true;
          break;
        }
        default:
          break;
      }
    });

    if (scene.beats.length > 0 && sceneDialogues === 0) {
      warn(scenePath + '.beats', '场景 ' + (scene.id || sceneIndex) + ' 没有 dialogue 节拍（纯镜头场请在文档里标注意图）', 'scene-no-dialogue');
    }
  });

  if (script.scenes.length > 0 && totalPerformance === 0) {
    warn('script.scenes', '整章没有任何可演出节拍（dialogue/choice/video/qte）', 'chapter-no-performance');
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    schemaVersion: STORY_SCHEMA_VERSION,
    counts: { scenes: script.scenes.length, beats: totalBeats, dialogues: totalDialogues },
  };
}

/** 收集剧本引用的叙事资产（供 story-check 检查引用率/死代码）。 */
export function collectStoryAssetRefs(script) {
  const images = new Set();
  const audio = new Set();
  const videos = new Set();
  const addAudio = (name) => {
    if (isNonEmptyString(name)) audio.add(name);
  };
  for (const scene of safeArray(script && script.scenes)) {
    if (!isObject(scene)) continue;
    addAudio(scene.bgm);
    for (const beat of safeArray(scene.beats)) {
      if (!isObject(beat)) continue;
      switch (beat.type) {
        case 'dialogue':
          if (isNonEmptyString(beat.portrait)) images.add(beat.portrait);
          addAudio(beat.voice);
          break;
        case 'music':
        case 'sfx':
          addAudio(beat.name);
          break;
        case 'video':
          if (isNonEmptyString(beat.src)) videos.add(beat.src);
          break;
        default:
          break;
      }
    }
  }
  return { images: [...images], audio: [...audio], videos: [...videos] };
}

/** 统计剧本规模/节拍分布/预估时长，供演出覆盖率与文本量验收。 */
export function summarizeStory(script) {
  const byType = {};
  const speakers = [];
  let scenes = 0;
  let beats = 0;
  let dialogueLines = 0;
  let choiceCount = 0;
  let textLength = 0;
  let estimatedMs = 0;
  const noteSpeaker = (who) => {
    if (isNonEmptyString(who) && !speakers.includes(who)) speakers.push(who);
  };
  for (const scene of safeArray(script && script.scenes)) {
    if (!isObject(scene)) continue;
    scenes += 1;
    estimatedMs += 400;
    for (const beat of safeArray(scene.beats)) {
      if (!isObject(beat)) continue;
      beats += 1;
      const type = beat.type || 'unknown';
      byType[type] = (byType[type] || 0) + 1;
      switch (type) {
        case 'dialogue': {
          dialogueLines += 1;
          const text = isNonEmptyString(beat.text) ? beat.text : '';
          textLength += text.length;
          noteSpeaker(beat.who);
          estimatedMs += (text.length / 28) * 1000 + 350;
          break;
        }
        case 'wait':
          if (isPositive(beat.ms)) estimatedMs += beat.ms;
          break;
        case 'camera':
        case 'fade':
          if (isNonNegative(beat.duration)) estimatedMs += beat.duration * 1000;
          break;
        case 'choice':
          choiceCount += 1;
          estimatedMs += 1200;
          break;
        default:
          break;
      }
    }
  }
  return { scenes, beats, dialogueLines, choiceCount, speakers, textLength, estimatedMs, byType };
}
