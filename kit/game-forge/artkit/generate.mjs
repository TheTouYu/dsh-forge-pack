// artkit/generate.mjs — 生成适配器契约（后续接图模型 API）+ 一图多素材 prompt 模板。
//
// 设计取舍：
//   - 现在只做「接口 + mock + 通用 HTTP provider」，不内置任何厂商 SDK、不落 key、不写日志；
//   - 真正的生成统一收敛为 buildSheetRequest → provider.generate → generateSheet，
//     请求里始终带 sheetSpec，保证「一张图多个素材」可被 sheet.mjs 稳定切开；
//   - API key 只从参数 / 环境变量（ARTGEN_API_KEY、GAME_FORGE_ART_API_KEY）读取，保存在闭包里，
//     不出现在返回值、JSON.stringify 或错误信息中。
import { ArtkitError, fail } from './errors.mjs';
import { normalizeSheetSpec, resolveSheetImage } from './sheet.mjs';

export const GENERATE_SCHEMA_VERSION = 1;

export const DEFAULT_AI_LICENSE = 'AI 生成输出；交付前人工确认模型服务条款允许商用，并保留 model/prompt/seed 记录';

export const DEFAULT_STYLE = [
  '16-bit pixel art',
  'ink outline',
  'limited palette',
  'chibi proportion (head:body = 1:2)',
  'side-scrolling action game asset',
  'clean silhouette',
  'hard edges (no anti-aliasing)',
];

export const DEFAULT_NEGATIVE = [
  '文字', '水印', '签名', '多余角色', '跨格', '网格线', '边框', '3D 渲染', '写实厚涂', '抗锯齿渐变', '高饱和杂色',
];

/** 预置 sheetSpec：prompt 与切图共用同一份网格定义，避免「生成时没网格、切图时对不上」。 */
export const SHEET_PRESETS = {
  turnaround: {
    cols: 3, rows: 1, cell: { w: 128, h: 128 }, margin: 16, gap: 16, keyColor: '#FF00FF',
    cells: [{ name: 'front', kind: 'turnaround-front' }, { name: 'side', kind: 'turnaround-side' }, { name: 'back', kind: 'turnaround-back' }],
  },
  action: {
    cols: 4, rows: 1, cell: { w: 128, h: 128 }, margin: 16, gap: 16, keyColor: '#FF00FF',
    cells: [{ name: 'idle', kind: 'action-idle' }, { name: 'run-1', kind: 'action-run' }, { name: 'run-2', kind: 'action-run' }, { name: 'hit', kind: 'action-hit' }],
  },
  portrait: {
    cols: 2, rows: 2, cell: { w: 128, h: 128 }, margin: 16, gap: 16, keyColor: '#FF00FF',
    cells: [{ name: 'calm', kind: 'expression' }, { name: 'smile', kind: 'expression' }, { name: 'hurt', kind: 'expression' }, { name: 'angry', kind: 'expression' }],
  },
  expression: {
    cols: 2, rows: 2, cell: { w: 128, h: 128 }, margin: 16, gap: 16, keyColor: '#FF00FF',
    cells: [{ name: 'calm', kind: 'expression' }, { name: 'smile', kind: 'expression' }, { name: 'hurt', kind: 'expression' }, { name: 'angry', kind: 'expression' }],
  },
  'scene-layers': {
    cols: 1, rows: 4, cell: { w: 512, h: 128 }, margin: 0, gap: 16, keyColor: '#FF00FF',
    cells: [{ name: 'sky', kind: 'layer-sky' }, { name: 'far', kind: 'layer-far' }, { name: 'mid', kind: 'layer-mid' }, { name: 'near', kind: 'layer-near' }],
  },
  'ui-icons': {
    cols: 4, rows: 2, cell: { w: 64, h: 64 }, margin: 8, gap: 8, keyColor: '#FF00FF',
    cells: [
      { name: 'sword', kind: 'ui-icon' }, { name: 'potion', kind: 'ui-icon' },
      { name: 'scroll', kind: 'ui-icon' }, { name: 'coin', kind: 'ui-icon' },
      { name: 'heart', kind: 'ui-icon' }, { name: 'shield', kind: 'ui-icon' },
      { name: 'map', kind: 'ui-icon' }, { name: 'gear', kind: 'ui-icon' },
    ],
  },
  generic: {
    cols: 1, rows: 1, cell: { w: 256, h: 256 }, margin: 0, gap: 0, keyColor: '#FF00FF', cells: [],
  },
};

const KIND_TEXT = {
  turnaround: '角色三视图设定：同一角色的正面 / 侧面 / 背面，三格在发型、服饰、配色、比例上完全一致。',
  action: '同一角色的动作序列：待机 / 迈步 / 冲刺 / 受击，每格同一画布与比例，帧间剪影差异清晰。',
  portrait: '同一角色的半身立绘表情差分：平静 / 微笑 / 受伤 / 愤怒，发型与服饰完全一致，只改变表情。',
  expression: '同一角色的半身立绘表情差分：平静 / 微笑 / 受伤 / 愤怒，发型与服饰完全一致，只改变表情。',
  'scene-layers': '同一地点、同一光照的横版场景分层：天空 / 远景 / 中景 / 近景，每层在水平方向可无缝平铺，各层可叠加。',
  'ui-icons': '同一套视觉语言的游戏 UI 图标：长剑 / 药瓶 / 秘籍 / 铜钱 / 生命 / 护符 / 地图 / 设置，统一 1px 描边与视角。',
  generic: '按网格排布的一组独立素材，每格一个主体。',
};

/** sheetSpec 可以是：预置名（'turnaround'）、{preset:'turnaround', keyColor:'#00FF00'} 或完整 spec。 */
export function resolveSheetSpec(input) {
  if (input == null) return normalizeSheetSpec(SHEET_PRESETS.generic);
  if (typeof input === 'string') {
    const preset = SHEET_PRESETS[input];
    if (!preset) fail('未知的 sheetSpec 预置 "' + input + '"，可选：' + Object.keys(SHEET_PRESETS).join(' / '));
    return normalizeSheetSpec(JSON.parse(JSON.stringify(preset)));
  }
  if (typeof input === 'object' && input.preset != null) {
    const preset = SHEET_PRESETS[input.preset];
    if (!preset) fail('未知的 sheetSpec.preset "' + input.preset + '"，可选：' + Object.keys(SHEET_PRESETS).join(' / '));
    const merged = Object.assign({}, JSON.parse(JSON.stringify(preset)), input);
    if (input.cell && preset.cell) merged.cell = Object.assign({}, preset.cell, input.cell);
    delete merged.preset;
    return normalizeSheetSpec(merged);
  }
  return normalizeSheetSpec(input);
}

/* ------------------------------ prompt 模板 ------------------------------ */
const SUBJECT_LABELS = {
  name: '名称', description: '描述', role: '身份', weapon: '武器', mainColor: '主色',
  outfit: '服饰', proportions: '比例', features: '造型特征', palette: '色板',
  scene: '场景', time: '时间', lighting: '光照', props: '关键道具', items: '图标清单',
  style: '风格', note: '备注', reference: '参考',
};

/** 把 characterSpec / subject 对象翻译成中文描述句（字符串原样使用）。 */
export function describeSubject(characterSpec) {
  if (characterSpec == null) return '';
  if (typeof characterSpec === 'string') return characterSpec.trim();
  if (typeof characterSpec !== 'object' || Array.isArray(characterSpec)) {
    fail('characterSpec 必须是字符串或对象');
  }
  const parts = [];
  for (const [key, value] of Object.entries(characterSpec)) {
    if (value == null || value === '') continue;
    const label = SUBJECT_LABELS[key] || key;
    const text = Array.isArray(value) ? value.filter((item) => item != null && item !== '').join('、') : String(value);
    if (text) parts.push(label + '：' + text);
  }
  return parts.join('；');
}

function normalizeStyle(style) {
  const list = [];
  const push = (value) => {
    if (value == null) return;
    if (Array.isArray(value)) {
      for (const item of value) push(item);
      return;
    }
    const text = String(value).trim();
    if (text && !list.includes(text)) list.push(text);
  };
  push(DEFAULT_STYLE);
  if (typeof style === 'string' || Array.isArray(style)) push(style);
  else if (style && typeof style === 'object') {
    push(style.keywords);
    if (Array.isArray(style.palette)) push(style.palette.map((hex) => 'palette ' + hex));
    else if (typeof style.palette === 'string') push('palette ' + style.palette);
    push(style.suffix);
  }
  return list;
}

function normalizeNegative(negative) {
  const list = [];
  const push = (value) => {
    if (value == null) return;
    if (Array.isArray(value)) {
      for (const item of value) push(item);
      return;
    }
    for (const piece of String(value).split(/[;；,，]/)) {
      const text = piece.trim();
      if (text && !list.includes(text)) list.push(text);
    }
  };
  push(DEFAULT_NEGATIVE);
  push(negative);
  return list.join('，');
}

/**
 * 组装「一张图多个素材」的统一 prompt：主体/用途 + 网格 + 阅读顺序 + 背景 + 风格 + 禁忌。
 * @returns {{prompt: string, negativePrompt: string, style: string[]}}
 */
export function composeSheetPrompt({ kind = 'generic', characterSpec, sheetSpec, style, negative } = {}) {
  const spec = resolveSheetSpec(sheetSpec == null ? (SHEET_PRESETS[kind] ? kind : 'generic') : sheetSpec);
  const styleKeywords = normalizeStyle(style);
  const negativePrompt = normalizeNegative(negative);
  const subject = describeSubject(characterSpec);
  const kindText = KIND_TEXT[kind] || KIND_TEXT.generic;
  const named = spec.cells.filter((cell) => cell.name && !cell.skip).map((cell) => cell.name);
  const lines = [];
  if (subject) lines.push('主体：' + subject);
  lines.push('用途：' + kindText);
  lines.push(
    '画面布局：单张图片，' + spec.cols + ' 列 × ' + spec.rows + ' 行 等分网格；每格画布 ' + spec.cell.w + '×' + spec.cell.h +
    ' 像素；格间距 ' + spec.gap + ' 像素；画面外边距 ' + spec.margin + ' 像素。',
  );
  if (named.length === spec.cols * spec.rows) {
    lines.push('阅读顺序：按从左到右、从上到下依次为 ' + named.join(' / ') + '；每格只出现一个居中主体，不跨格、不重叠、不添加格线。');
  } else {
    lines.push('阅读顺序：按从左到右、从上到下填满网格；每格只出现一个居中主体，不跨格、不重叠、不添加格线。');
  }
  if (spec.keyColor) {
    lines.push('背景：整张图统一铺纯色 ' + spec.keyColor + '（品红），无渐变、无纹理、无投影、无边框；主体轮廓与背景边界清晰。');
  } else {
    lines.push('背景：纯色或透明背景；切图阶段按 sheetSpec.keyColor 去背。');
  }
  lines.push('风格：' + styleKeywords.join('，') + '。');
  lines.push('禁止：' + negativePrompt + '。');
  return { prompt: lines.join('\n'), negativePrompt, style: styleKeywords };
}

/**
 * 统一生成请求：provider 无关，可直接存成 art-requests.json 交给 generateSheet。
 * @param args {{id?, kind?, characterSpec, sheetSpec?, style?, negative?, model?, seed?, output?, note?, providerOptions?}}
 */
export function buildSheetRequest(args = {}) {
  if (typeof args !== 'object' || args === null || Array.isArray(args)) fail('buildSheetRequest: 需要对象参数');
  const kind = typeof args.kind === 'string' && args.kind ? args.kind : 'generic';
  const sheetSpec = resolveSheetSpec(args.sheetSpec == null ? (SHEET_PRESETS[kind] ? kind : 'generic') : args.sheetSpec);
  const composed = composeSheetPrompt({ kind, characterSpec: args.characterSpec, sheetSpec, style: args.style, negative: args.negative });
  const request = {
    schemaVersion: GENERATE_SCHEMA_VERSION,
    id: typeof args.id === 'string' && args.id ? args.id : null,
    kind,
    model: typeof args.model === 'string' && args.model ? args.model : null,
    prompt: composed.prompt,
    negativePrompt: composed.negativePrompt,
    style: composed.style,
    seed: args.seed == null ? null : args.seed,
    output: typeof args.output === 'string' && args.output ? args.output : null,
    note: typeof args.note === 'string' && args.note ? args.note : null,
    sheetSpec,
    providerOptions: args.providerOptions && typeof args.providerOptions === 'object' ? Object.assign({}, args.providerOptions) : null,
  };
  return request;
}

/** 从 ART-BIBLE.md 抽风格关键词与禁用元素（找不到就返回空数组，由调用方回退默认）。 */
export function extractStyleFromBible(markdown) {
  const text = typeof markdown === 'string' ? markdown : '';
  const lines = text.split(/\r?\n/);
  const findSection = (matcher) => {
    const start = lines.findIndex((line) => matcher.test(line));
    if (start < 0) return null;
    let end = lines.length;
    for (let index = start + 1; index < lines.length; index += 1) {
      if (/^##\s/.test(lines[index])) {
        end = index;
        break;
      }
    }
    return lines.slice(start + 1, end);
  };
  const styleLines = findSection(/^##\s*2[.、\s]/) || findSection(/风格关键词/);
  const negativeLines = findSection(/^##\s*6[.、\s]/) || findSection(/禁用元素/);
  const styleKeywords = [];
  for (const line of styleLines || []) {
    const matches = line.match(/`([^`\n]{1,80})`/g) || [];
    for (const token of matches) {
      const value = token.slice(1, -1).trim();
      if (value && !styleKeywords.includes(value)) styleKeywords.push(value);
    }
  }
  const negatives = [];
  for (const line of negativeLines || []) {
    const match = line.match(/^-\s+(.+)$/);
    if (!match) continue;
    const value = match[1].replace(/[。；;：:]+$/, '').trim();
    if (value && !negatives.includes(value)) negatives.push(value);
  }
  return {
    styleKeywords,
    negatives: negatives.slice(0, 8),
    sectionsFound: { style: styleLines != null, negative: negativeLines != null },
  };
}

/* ------------------------------ PNG 工具 ------------------------------ */
function toBuffer(data) {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof Uint8Array) return Buffer.from(data);
  return null;
}

function decodeBase64String(value, where) {
  const text = String(value).trim();
  const dataUrl = text.match(/^data:image\/[a-z0-9.+-]+;base64,(.*)$/is);
  const body = (dataUrl ? dataUrl[1] : text).replace(/\s+/g, '');
  if (!body || !/^[A-Za-z0-9+/]+={0,2}$/.test(body)) fail(where + ' 不是合法 base64');
  return Buffer.from(body, 'base64');
}

/** 只读 IHDR 取 PNG 宽高；非 PNG 明确报错（避免把 JPEG/HTML 当结果切）。 */
export function readPngSize(input) {
  const buffer = toBuffer(input);
  if (!buffer) fail('readPngSize: 需要 Buffer');
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (buffer.length < 33 || signature.some((byte, index) => buffer[index] !== byte)) {
    fail('生成结果不是合法 PNG（' + buffer.length + ' 字节）');
  }
  const type = buffer.toString('ascii', 12, 16);
  if (type !== 'IHDR') fail('生成结果 PNG 缺少 IHDR');
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  if (!width || !height) fail('生成结果 PNG 宽高为 0');
  return { width, height };
}

function extractPngFromResponse(response) {
  const direct = toBuffer(response);
  if (direct) return direct;
  if (typeof response === 'string') return decodeBase64String(response, '响应字符串');
  if (!response || typeof response !== 'object') fail('生成响应既不是 Buffer 也不是对象');
  const embedded = toBuffer(response.png) || toBuffer(response.image);
  if (embedded) return embedded;
  const candidates = [
    response.image_base64, response.b64_json, response.base64,
    response.data && response.data[0] && response.data[0].b64_json,
    response.data && response.data[0] && response.data[0].image_base64,
    response.images && response.images[0] && (response.images[0].base64 || response.images[0].b64_json),
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate) return decodeBase64String(candidate, '响应图片字段');
  }
  fail('生成响应里找不到图片：支持 { image_base64 } / { b64_json } / { data:[{ b64_json }] } / { image_url }');
}

/* ------------------------------ providers ------------------------------ */
/**
 * 测试用 mock provider。
 * @param args {{ responses?: Array|Function|any, name?: string }}
 *   responses 为数组时按顺序消费；为函数时每次调用 request => 响应；单个对象则重复返回。
 */
export function createMockProvider(args = {}) {
  const responses = args.responses;
  const queue = Array.isArray(responses) ? responses.slice() : null;
  const single = Array.isArray(responses) ? undefined : responses;
  const fn = typeof responses === 'function' ? responses : null;
  if (queue && queue.length === 0) fail('createMockProvider: responses 不能是空数组');
  if (queue == null && single === undefined && fn == null) fail('createMockProvider: 需要 responses');
  const provider = {
    name: typeof args.name === 'string' && args.name ? args.name : 'mock',
    calls: [],
    async generate(request) {
      provider.calls.push(request);
      if (fn) return fn(request);
      if (queue) {
        if (queue.length === 0) fail('mock provider 的响应已用尽（调用 ' + provider.calls.length + ' 次）');
        return queue.shift();
      }
      return single;
    },
  };
  return provider;
}

function pickApiKey(apiKey, env) {
  if (typeof apiKey === 'string' && apiKey) return apiKey;
  const names = ['ARTGEN_API_KEY', 'GAME_FORGE_ART_API_KEY'].concat(Array.isArray(env) ? env : []);
  for (const name of names) {
    const value = process.env[name];
    if (typeof value === 'string' && value) return value;
  }
  return null;
}

function redact(message, secret) {
  const text = String(message == null ? '' : message);
  if (!secret) return text;
  return text.split(secret).join('[redacted]');
}

/**
 * 通用 HTTP 生成 provider：内置 fetch，POST JSON；响应支持 base64 或 image_url。
 * API key 只来自参数或环境变量，保存在闭包，不落盘、不出现在错误/字符串化结果中。
 * @param args {{ endpoint:string, apiKey?:string, model?:string, headers?:object, timeoutMs?:number,
 *                fetchImpl?:Function, apiKeyEnv?:string[] }}
 */
export function createHttpProvider(args = {}) {
  const endpoint = typeof args.endpoint === 'string' ? args.endpoint.trim() : '';
  if (!endpoint) fail('createHttpProvider: 缺少 endpoint');
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    fail('createHttpProvider: endpoint 不是合法 URL："' + endpoint + '"');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') fail('createHttpProvider: endpoint 必须是 http(s)');
  const apiKey = pickApiKey(args.apiKey, args.apiKeyEnv);
  const model = typeof args.model === 'string' && args.model ? args.model : null;
  const timeoutMs = Number.isInteger(args.timeoutMs) && args.timeoutMs > 0 ? args.timeoutMs : 60000;
  const fetchImpl = typeof args.fetchImpl === 'function' ? args.fetchImpl : globalThis.fetch;
  if (typeof fetchImpl !== 'function') fail('createHttpProvider: 当前环境没有 fetch，请传入 fetchImpl');
  const customHeaders = args.headers && typeof args.headers === 'object' ? Object.assign({}, args.headers) : {};
  const hasAuthHeader = Object.keys(customHeaders).some((key) => /^(authorization|x-api-key)$/i.test(key));
  const headers = Object.assign({ 'content-type': 'application/json' }, customHeaders);
  if (apiKey && !hasAuthHeader) headers.authorization = 'Bearer ' + apiKey;

  const provider = {
    name: 'http',
    model,
    endpoint,
    async generate(request) {
      const body = {
        model: request.model || model || undefined,
        prompt: request.prompt,
        negative_prompt: request.negativePrompt || undefined,
        ...(request.providerOptions && typeof request.providerOptions === 'object' ? request.providerOptions : {}),
      };
      for (const key of Object.keys(body)) if (body[key] === undefined) delete body[key];
      let response;
      try {
        response = await fetchImpl(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        const name = error && error.name;
        if (name === 'TimeoutError' || name === 'AbortError') fail('生成服务超时（' + timeoutMs + 'ms）');
        fail(redact('生成服务请求失败：' + (error && error.message ? error.message : error), apiKey));
      }
      if (!response || !response.ok) {
        const status = response ? response.status : '?';
        let detail = '';
        try {
          detail = response && typeof response.text === 'function' ? (await response.text()).slice(0, 300) : '';
        } catch {
          detail = '';
        }
        fail(redact('生成服务返回 HTTP ' + status + (detail ? '：' + detail : ''), apiKey));
      }
      let json;
      try {
        json = await response.json();
      } catch {
        fail('生成服务响应不是 JSON（POST ' + endpoint + '）');
      }
      const meta = {
        requestId: (json && (json.id || json.request_id)) || null,
        model: (json && (json.model || (json.data && json.data[0] && json.data[0].model))) || model || null,
      };
      const imageUrl =
        (json && (json.image_url || json.url)) ||
        (json && json.data && json.data[0] && json.data[0].url) ||
        null;
      try {
        if (typeof imageUrl === 'string' && imageUrl) {
          const imageResponse = await fetchImpl(imageUrl, { signal: AbortSignal.timeout(timeoutMs) });
          if (!imageResponse || !imageResponse.ok) fail('下载生成图失败：HTTP ' + (imageResponse ? imageResponse.status : '?'));
          const arrayBuffer = await imageResponse.arrayBuffer();
          return { png: Buffer.from(arrayBuffer), meta };
        }
        return { png: extractPngFromResponse(json), meta };
      } catch (error) {
        if (error instanceof ArtkitError) throw error;
        fail(redact('解析生成图失败：' + (error && error.message ? error.message : error), apiKey));
      }
    },
  };
  return provider;
}

/* ------------------------------ generateSheet ------------------------------ */
/**
 * 调用 provider 生成一张 sheet。
 * @returns {Promise<{png: Buffer, meta: {provider, model, prompt, negativePrompt, kind, seed, requestId, createdAt, width, height, sheetSpec, output}}>}
 */
export async function generateSheet(provider, request) {
  if (!provider || typeof provider.generate !== 'function') fail('generateSheet: provider 必须有 generate(request) 方法');
  if (!request || typeof request !== 'object') fail('generateSheet: request 必须是对象');
  if (typeof request.prompt !== 'string' || !request.prompt.trim()) fail('generateSheet: request.prompt 必须是非空字符串');
  let response;
  try {
    response = await provider.generate(request);
  } catch (error) {
    if (error instanceof ArtkitError) throw error;
    fail('生成失败：' + (error && error.message ? error.message : error));
  }
  const png = extractPngFromResponse(response);
  const size = readPngSize(png);
  const responseMeta = response && typeof response === 'object' && response.meta && typeof response.meta === 'object' ? response.meta : {};
  const createdAt = typeof responseMeta.createdAt === 'string' && !Number.isNaN(Date.parse(responseMeta.createdAt))
    ? new Date(responseMeta.createdAt).toISOString()
    : new Date().toISOString();
  const meta = {
    provider: typeof provider.name === 'string' && provider.name ? provider.name : 'unknown',
    model: responseMeta.model || request.model || (typeof provider.model === 'string' ? provider.model : null),
    prompt: request.prompt,
    negativePrompt: typeof request.negativePrompt === 'string' ? request.negativePrompt : null,
    kind: typeof request.kind === 'string' ? request.kind : null,
    seed: responseMeta.seed != null ? responseMeta.seed : request.seed != null ? request.seed : null,
    requestId: responseMeta.requestId != null ? responseMeta.requestId : null,
    createdAt,
    width: size.width,
    height: size.height,
    sheetSpec: request.sheetSpec || null,
    output: request.output || null,
  };
  return { png, meta };
}

/**
 * 生成结果 → PROVENANCE 条目（每帧一条，便于人工逐帧筛选与盲测）。
 * @param args {{ request, meta, frames?, sheetPath, license?, delivered?, note? }}
 */
export function buildGenerationProvenance(args = {}) {
  const { request = {}, meta = {}, frames = null } = args;
  const sheetPath = typeof args.sheetPath === 'string' && args.sheetPath ? args.sheetPath : request.output || null;
  if (!sheetPath) fail('buildGenerationProvenance: 缺少 sheetPath / request.output（来源图路径必须可追溯）');
  const baseId = (typeof request.id === 'string' && request.id) || (typeof request.kind === 'string' && request.kind) || 'sheet';
  const license = typeof args.license === 'string' && args.license ? args.license : DEFAULT_AI_LICENSE;
  const delivered = args.delivered === true;
  const common = {
    sourceType: 'ai-generated',
    sourcePath: sheetPath,
    license,
    model: meta.model || request.model || null,
    prompt: meta.prompt || request.prompt || null,
    seed: meta.seed != null ? meta.seed : request.seed != null ? request.seed : null,
    createdAt: meta.createdAt || null,
    delivered,
  };
  if (Array.isArray(frames) && frames.length > 0) {
    return frames.map((frame) => ({
      ...common,
      id: baseId + '/' + frame.name,
      note: (args.note ? args.note + '；' : '') + '单元格 ' + frame.name + '（' + frame.w + 'x' + frame.h + '）来源 ' + sheetPath,
    }));
  }
  return [{ ...common, id: baseId, note: args.note || '整张生成图来源 ' + sheetPath }];
}

export { ArtkitError };
