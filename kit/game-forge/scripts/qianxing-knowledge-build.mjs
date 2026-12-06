#!/usr/bin/env node
// scripts/qianxing-knowledge-build.mjs — 从官方文档镜像 + 节点机器数据生成千星能力知识库
// 用法：node scripts/qianxing-knowledge-build.mjs [--corpus <dir>] [--nodes <data.json>] [--out <dir>]
// 产物：qianxing/knowledge/{capabilities,limits,nodes,client-api,ui-controls,lua-recipes}.json
//
// ⚠ 重生成会覆盖 Q1 手工升级（能力分类重排/模式差异矩阵/editItemLimits/适配预算等）。
//   重跑本脚本后必须按 qianxing/knowledge/README.md §5.2 的 6 条后处理规则重新应用；
//   Q2/Q3 的 nodes/client-api/ui-controls/lua-recipes 升级同理（见各自 task 报告与 knowledge/README.md）。
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const FENCE = String.fromCharCode(96).repeat(3);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
function arg(name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}
const CORPUS = resolve(arg("--corpus", "/root/workspace/research/qianxing-docs"));
const NODE_DATA = resolve(arg("--nodes", "/tmp/gia-nodes/utils/node_data/data.json"));
const OUT = resolve(arg("--out", join(ROOT, "qianxing/knowledge")));
const MIRROR_SHA = "0973567aa4b517cba51a4141decc0cb053c9dfad";
const EDITOR_VERSION = "7.2（2026-11-04 更新）";
const URL_BASE = "https://act.mihoyo.com/ys/ugc/tutorial/detail/";
const docUrl = (id) => URL_BASE + id;
const SOURCE = {
  official: "https://act.mihoyo.com/ys/ugc/tutorial",
  entryDocId: "mh29wpicgvh0",
  clientApiDocId: "mhtakr07vej4",
  corpus: "Miliastra-knowledge community mirror",
  mirrorSha: MIRROR_SHA,
  editorVersion: EDITOR_VERSION,
};

function readText(p) { return readFileSync(p, "utf8"); }
function listMd(dir) {
  const abs = join(CORPUS, dir);
  if (!existsSync(abs)) return [];
  return readdirSync(abs).filter((n) => n.endsWith(".md")).map((n) => join(dir, n));
}
function frontmatter(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n/);
  const out = {};
  if (!m) return out;
  for (const line of m[1].split("\n")) {
    const i = line.indexOf(":");
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}
function titleFromFile(p) {
  const base = p.split("/").pop().replace(/\.md$/, "");
  const m = base.match(/^(mh[a-z0-9]+)_(.*)$/);
  return m ? { id: m[1], title: m[2] } : { id: null, title: base };
}
const norm = (s) => String(s || "").replace(/[（(].*?[)）]/g, "").replace(/[\s·・、，,。:：/／|｜+\-—_]/g, "");

// 1. 文档索引
const docIndex = [];
for (const dir of ["official/guide", "official/tutorial", "official/faq", "client", "bbs"]) {
  for (const rel of listMd(dir)) {
    const text = readText(join(CORPUS, rel));
    const fm = frontmatter(text);
    const guess = titleFromFile(rel);
    docIndex.push({ id: fm.id || guess.id, title: fm.title || guess.title, scope: fm.scope || dir.split("/")[1], file: rel });
  }
}
const docByNorm = new Map();
for (const d of docIndex) {
  if (!d.id) continue;
  docByNorm.set(norm(d.title), d);
  const stripped = d.title.replace(/^[0-9.]+/, "");
  if (!docByNorm.has(norm(stripped))) docByNorm.set(norm(stripped), d);
}
function findDoc(title) {
  for (const c of [title, title.replace(/^[0-9.]+/, ""), title.replace(/[（(].*?[)）]/g, "")]) {
    const hit = docByNorm.get(norm(c));
    if (hit) return hit;
  }
  for (const d of docIndex) {
    if (!d.id) continue;
    if (norm(d.title).startsWith(norm(title)) || norm(title).startsWith(norm(d.title))) return d;
  }
  return null;
}

// 2. capabilities.json（从 AGENTS.md 索引派生）
const guideIndex = readText(join(CORPUS, "AGENTS.md"));
const entries = [];
let major = "";
let section = "";
for (const rawLine of guideIndex.split("\n")) {
  const line = rawLine.trim();
  if (line.startsWith("## ")) { major = line.slice(3).trim(); section = major; continue; }
  if (line.startsWith("### ")) { section = line.slice(4).trim(); continue; }
  if (!line.startsWith("- ")) continue;
  const body = line.slice(2);
  const m = body.match(/^(.+?)：(.*?)(?:\s*\|\s*(.*))?$/);
  if (!m) continue;
  const name = m[1].trim();
  const summary = (m[2] || "").trim();
  const keywords = (m[3] || "").split(/[、,，]/).map((s) => s.trim()).filter(Boolean);
  const doc = findDoc(name);
  const scope = major.includes("faq") ? "faq" : major.includes("tutorial") ? "tutorial" : "guide";
  entries.push({ id: doc?.id ?? null, name, category: section, scope, summary, keywords, doc: doc?.id ?? null, url: doc?.id ? docUrl(doc.id) : null });
}
const withDoc = entries.filter((e) => e.doc);
const modes = {
  超限模式: {
    doc: "mh29wpicgvh0",
    playerRange: "1-8 名玩家",
    summary: "玩家使用奇偶进入关卡，所有数据可由奇匠在关卡内定义；支持职业/角色技能/自定义仇恨/负载优化/护盾/奇域礼盒/角色等级/扫描标签/主镜头管理/技能资源管理/局内存档管理/角色扰动装置，可新建阵营并动态修改。",
    exclusiveFeatures: ["职业", "角色技能", "自定义仇恨", "负载优化", "护盾", "奇域礼盒", "角色等级", "扫描标签", "主镜头管理", "技能资源管理", "局内存档管理", "角色扰动装置", "阵营新建/动态修改"],
  },
  经典模式: {
    doc: "mh29wpicgvh0",
    playerRange: "1-4 名玩家",
    summary: "玩家使用提瓦特角色进入关卡，保留角色属性/技能/天赋/武器/圣遗物/命座等数据，创作者不可修改；不含超限模式专属能力，不允许新建阵营、阵营不能动态修改。",
    exclusiveFeatures: [],
  },
};
const workflow = [
  { step: 1, name: "新建关卡与模式选择", doc: "mhcegrr5omvi", detail: "局内编辑器创建关卡；选择超限/经典模式（影响可用能力面）。" },
  { step: 2, name: "地形与实体布设", doc: "mhwe1n94b1x6", detail: "地形层/地块/笔刷/材质；实体摆放与元件库；白盒物件做原型。" },
  { step: 3, name: "战斗预设", doc: "mhexhcr1qjh2", detail: "玩家/角色/职业/技能/单位状态/本地投射物/特效器/能力单元配置。" },
  { step: 4, name: "节点图逻辑", doc: "mhjwjrr5n73i", detail: "服务端/客户端节点图类型与挂载；或用 xgenshin-ts 编译注入 .gia。" },
  { step: 5, name: "界面控件与客户端脚本", doc: "mhtakr07vej4", detail: "服务器控件体系 + 7.1 客户端控件容器 11 类 + 客户端 Lua 脚本。" },
  { step: 6, name: "内容与外围", doc: "mh65jrr2yj3i", detail: "道具/装备/商店/背包/战利品/成就/奇域任务/排行榜/局内存档/多语言。" },
  { step: 7, name: "试玩与风险检查", doc: "mh0xm3ryh9hq", detail: "单机/多人试玩、模拟延迟；风险检查与负载计算/优化。" },
  { step: 8, name: "发布与协作", doc: "mhb3ho0k5l2w", detail: "协作编辑/协作存档、资产导入导出（.gia）、发布流程。" },
];
const capabilities = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  source: SOURCE,
  editorVersion: EDITOR_VERSION,
  counts: {
    docEntries: entries.length,
    withDocId: withDoc.length,
    guide: withDoc.filter((e) => e.scope === "guide").length,
    tutorial: withDoc.filter((e) => e.scope === "tutorial").length,
    faq: withDoc.filter((e) => e.scope === "faq").length,
    client: withDoc.filter((e) => e.scope === "client").length,
    bbs: withDoc.filter((e) => e.scope === "bbs").length,
  },
  modes,
  workflow,
  entityTypes: withDoc.filter((e) => /核心实体概念|实体属性/.test(e.category)),
  components: withDoc.filter((e) => /战斗系统|信息展示组件|界面控件系统|技能系统|物品经济系统|外围系统/.test(e.category)),
  editorFeatures: withDoc.filter((e) => /导读与界面|编辑与排障|其他|7\.2/.test(e.category)),
  logicSystem: withDoc.filter((e) => /节点图系统|高级概念与数据结构/.test(e.category)),
  entries: withDoc,
  knownGaps: [
    { id: "GAP-CLIENT-UI", name: "7.1 客户端控件容器（11 类）", status: "宿主部分支持", detail: "xgenshin-ts master 已有 assets:ui create --type client-<kind> 与 client-container；控件属性覆盖/批量/模板内创建仍需核对。", doc: "mhtakr07vej4" },
    { id: "GAP-CLIENT-LUA", name: "客户端 Lua 脚本资产", status: "宿主部分支持", detail: "宿主 assets:scripts register/update 可登记与直写 lua；缺游戏设计→Lua 生成与校验（本模块补）。", doc: "mhtakr07vej4" },
    { id: "GAP-TWEEN", name: "补间动画 / 动画序列 / 31 缓动", status: "本模块补", detail: "Tween/TweenSequence 属客户端 Lua API；宿主不生成，由本模块 Lua 生成器产出。", doc: "mhtakr07vej4" },
    { id: "GAP-7.1-NODES", name: "7.1 新增节点", status: "待正式服 definitions 重生成", detail: "发送脚本信号/发送客户端脚本信号/是否暴击/能力单元所属实体/单位状态禁止移动/复杂造物浮空/镜头忽略碰撞。", doc: "mh29wpicgvh0" },
  ],
};

// 3. limits.json
const limitPattern = /(最多支持|最多|上限|不超过|不能超过|至多|至少|限制为|上限为|最大|最小|不可超过|不得超过)/;
const limitRules = [];
const limitAreas = (t) => {
  if (/玩家|人数|多人/.test(t)) return "players";
  if (/节点图|节点/.test(t)) return "nodegraph";
  if (/界面|控件/.test(t)) return "ui";
  if (/负载|优化|性能/.test(t)) return "load";
  if (/文本|语言|字/.test(t)) return "text";
  if (/技能|能力单元|单位状态|护盾/.test(t)) return "combat";
  if (/地形|物件|实体|造物|单位/.test(t)) return "entity";
  return "general";
};
for (const rel of listMd("official/guide")) {
  const text = readText(join(CORPUS, rel));
  const guess = titleFromFile(rel);
  const id = frontmatter(text).id || guess.id;
  const area = limitAreas(guess.title);
  const seen = new Set();
  for (const line of text.split("\n")) {
    const clean = line.replace(/^[#>*\-\s|]+/, "").replace(/\*\*/g, "").trim();
    if (clean.length < 6 || clean.length > 260) continue;
    if (clean.includes("|")) continue;
    if ((clean.match(/[\u4e00-\u9fa5]/g) || []).length < 5) continue;
    if (/^(出参|入参|参数|返回|字段|方法|名称|说明)$/.test(clean)) continue;
    if (!limitPattern.test(clean)) continue;
    if (seen.has(clean)) continue;
    seen.add(clean);
    limitRules.push({ area, doc: id, url: id ? docUrl(id) : null, statement: clean });
  }
}
const byArea = limitRules.reduce((acc, r) => { acc[r.area] = (acc[r.area] || 0) + 1; return acc; }, {});
const limits = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  source: SOURCE,
  known: {
    players: { 超限模式: 8, 经典模式: 4, doc: "mh29wpicgvh0" },
    modes,
    note: "以下规则为官方文档中带限制语义的原句抽取（未做数值归并）；适配时按 area 检索并回源核对。",
  },
  rules: limitRules.slice(0, 200),
  counts: { rules: Math.min(limitRules.length, 200), byArea },
};

// 4. nodes.json
let nodesJson;
if (existsSync(NODE_DATA)) {
  const data = JSON.parse(readText(NODE_DATA));
  const nodes = (data.Nodes || []).map((n) => ({
    key: (n.Alias && n.Alias[0]) || String(n.Identifier || "").split(".").pop(),
    identifier: n.Identifier,
    id: n.ID,
    name: n.InGameName?.["zh-Hans"] || n.InGameName?.en || "",
    category: n.Domain || "Other",
    side: String(n.System || "").toLowerCase() === "client" ? "client" : String(n.System || "").toLowerCase() === "both" ? "both" : "server",
    type: n.Type || null,
    ref: n.__ref_id || null,
    summary: (n.Description?.["zh-Hans"] || "").split("\n")[0],
    pins: {
      flowIn: (n.FlowPins || []).filter((p) => p.Direction === "In").map((p) => p.Identifier),
      flowOut: (n.FlowPins || []).filter((p) => p.Direction === "Out").map((p) => p.Identifier),
      inputs: (n.DataPins || []).filter((p) => p.Direction === "In").map((p) => ({ identifier: p.Identifier, type: p.Type, label: p.Label?.["zh-Hans"] || p.Label?.en || "" })),
      outputs: (n.DataPins || []).filter((p) => p.Direction === "Out").map((p) => ({ identifier: p.Identifier, type: p.Type, label: p.Label?.["zh-Hans"] || p.Label?.en || "" })),
    },
  }));
  const enums = (data.Enums || []).map((e) => ({ identifier: e.Identifier, id: e.ID, category: e.Category, name: e.InGameName?.["zh-Hans"] || e.InGameName?.en || "", aliases: e.Alias || [] }));
  const enumGroups = {};
  for (const e of enums) { (enumGroups[e.category] ||= []).push(e); }
  nodesJson = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    source: {
      machine: "/root/workspace/research/qianxing-gia-reference/utils/node_data/data.json（节点图参考实现机器数据）",
      reference: "https://github.com/Wu-Yijun/Genshin-Impact-Miliastra-Wonderland-Code-Node-Editor-Pack (MIT)",
      docs: "Miliastra-knowledge mirror + 官方节点文档",
      version: data.Version || data.GameVersion || null,
    },
    counts: { nodes: nodes.length, enums: enums.length, enumGroups: Object.keys(enumGroups).length },
    graphTypes: [
      { id: "实体节点图", side: "server", mount: "实体/元件-节点图配置页签", doc: "mhjwjrr5n73i" },
      { id: "单位状态节点图", side: "server", mount: "单位状态详情-通用信息-状态节点图", doc: "mhjwjrr5n73i" },
      { id: "职业节点图", side: "server", mount: "职业详情-节点图页签（仅超限模式）", doc: "mhjwjrr5n73i" },
      { id: "道具节点图", side: "server", mount: "战斗预设-道具-基础设置", doc: "mhjwjrr5n73i" },
      { id: "技能节点图（角色/造物）", side: "client", mount: "自定义技能-动画编辑-时间轴节点图事件轨道", doc: "mhjwjrr5n73i" },
      { id: "造物状态节点图", side: "client", mount: "造物状态决策节点图-切换自身执行状态-状态节点图配置ID", doc: "mhjwjrr5n73i" },
      { id: "本地过滤器节点图（布尔/整数）", side: "client", mount: "命中检测/选项卡等组件的本地过滤器", doc: "mhjwjrr5n73i" },
      { id: "造物状态决策节点图", side: "client", mount: "复杂造物-特化配置-造物状态决策节点图", doc: "mhjwjrr5n73i" },
      { id: "角色操控技能节点图", side: "client", mount: "角色操控技能编辑-时间轴", doc: "mhjwjrr5n73i" },
    ],
    variableKinds: [
      { kind: "自定义变量", scope: "实体", doc: "mh0pppib5eyc", note: "浮点精度 0.0001；有组件时设置不存在的变量会创建变量" },
      { kind: "节点图变量", scope: "节点图", doc: "mhjwjrr5n73i" },
      { kind: "技能变量", scope: "技能", doc: "mh6ate95agb6" },
      { kind: "全局计时器", scope: "关卡", doc: "mh2xoxrop0la" },
      { kind: "信号", scope: "关卡/实体", doc: "mhjwjrr5n73i" },
    ],
    bridgeNodes: [
      { name: "发送脚本信号", side: "server", status: "pending-7.1", note: "服务器→客户端脚本" },
      { name: "发送客户端脚本信号", side: "client", status: "pending-7.1", note: "客户端脚本→服务器" },
    ],
    nodes,
    enums,
  };
} else {
  nodesJson = { schemaVersion: 1, generatedAt: new Date().toISOString(), source: SOURCE, nodes: [], enums: [], warning: "缺少参考节点机器数据：" + NODE_DATA };
}

// 5. client-api.json / ui-controls.json
const clientApiMd = readText(join(CORPUS, "client/mhtakr07vej4_客户端控件API文档.md"));
const mdLines = clientApiMd.split("\n");
const sections = [];
let current = { level: 0, title: "前言", body: [] };
for (const line of mdLines) {
  const h = line.match(/^(#{1,4})\s+(.*)$/);
  if (h) { sections.push(current); current = { level: h[1].length, title: h[2].trim(), body: [] }; continue; }
  current.body.push(line);
}
sections.push(current);
function parseTable(block) {
  const rows = block.filter((l) => l.trim().startsWith("|")).map((l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim()));
  if (rows.length < 2) return null;
  const header = rows[0];
  const body = rows.slice(1).filter((r) => !r.every((c) => /^-+$/.test(c)));
  return { header, rows: body };
}
function parseCode(block) {
  const code = [];
  let inFence = false;
  let buf = [];
  for (const l of block) {
    if (l.trim().startsWith(FENCE)) { if (inFence) { code.push(buf.join("\n")); buf = []; } inFence = !inFence; continue; }
    if (inFence) buf.push(l);
  }
  return code;
}
const parsedSections = [];
for (const s of sections) {
  if (!s.title || s.title === "前言") continue;
  const tables = [];
  const codeBlocks = parseCode(s.body);
  for (let i = 0; i < s.body.length; i += 1) {
    if (!s.body[i].trim().startsWith("|")) continue;
    let j = i;
    while (j < s.body.length && (s.body[j].trim().startsWith("|") || !s.body[j].trim())) j += 1;
    const t = parseTable(s.body.slice(i, j));
    if (t) tables.push(t);
    i = j;
  }
  parsedSections.push({
    level: s.level,
    title: s.title,
    summary: s.body.find((l) => l.trim() && !l.trim().startsWith("|") && !l.trim().startsWith(FENCE))?.trim().slice(0, 200) || "",
    tables,
    code: codeBlocks,
  });
}
const controlClassNames = [
  "ClientUIBaseControl", "ClientUIImageControl", "ClientUITextBoxControl", "ClientUITextWindowControl",
  "ClientUIPresetButtonControl", "ClientUICursorEventAreaControl", "ClientUIGridScrollerControl",
  "ClientUIKeyHintControl", "ClientUIAnimationControl", "ClientUIFullscreenAnimationControl",
  "ClientUIContainerControl", "ClientUIReferenceControl",
];
const controls = [];
for (let index = 0; index < parsedSections.length; index += 1) {
  const s = parsedSections[index];
  const hit = controlClassNames.find((c) => s.title.includes(c));
  if (!hit) continue;
  const blocks = [s];
  for (let j = index + 1; j < parsedSections.length; j += 1) {
    if (parsedSections[j].level <= s.level) break;
    blocks.push(parsedSections[j]);
  }
  const fields = [];
  const methods = [];
  const notes = [];
  for (const block of blocks) {
    for (const t of block.tables) {
      const header = t.header.map((h) => h.replace(/\*\*/g, ""));
      const isMethod = header.some((h) => /函数|方法|签名|参数|返回值/.test(h));
      for (const row of t.rows) {
        const name = (row[0] || "").replace(/[\`"]/g, "").replace(/\*\*/g, "").trim();
        if (!name || /^(字段|方法|名称|说明)$/.test(name)) continue;
        const summary = row[row.length - 1].replace(/\*\*/g, "").trim();
        (isMethod ? methods : fields).push({ name, summary, group: block.title });
      }
    }
    if (block.summary) notes.push(block.summary);
  }
  controls.push({
    className: hit,
    title: s.title,
    level: s.level,
    fields: fields.slice(0, 120),
    methods: methods.slice(0, 120),
    notes: notes.slice(0, 12),
    summary: s.summary,
    doc: "mhtakr07vej4",
  });
}
const enums = [];
for (const s of parsedSections) {
  const m = s.title.match(/^\(\d+\)\s*Enum\.(.+)$/);
  if (!m) continue;
  const values = [];
  for (const t of s.tables) {
    for (const row of t.rows) {
      const name = (row[0] || "").replace(/[" + FENCE + "]/g, "").replace(/\x60/g, "").trim();
      if (name) values.push({ name, summary: (row[row.length - 1] || "").trim() });
    }
  }
  enums.push({ enum: m[1].trim(), values, doc: "mhtakr07vej4" });
}
const tweenSection = parsedSections.find((s) => s.title.includes("Tween"));
const tweenSeqSection = parsedSections.find((s) => s.title.includes("TweenSequence"));
const clientApi = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  source: { ...SOURCE, note: "由官方客户端 API 文档（web 全文镜像）解析；API 名以此为准" },
  runtime: {
    luaVersion: "5.3",
    unavailable: ["string.dump", "io.*", "coroutine.*", "除 os.time/os.date/os.clock/os.difftime 外的 os.*", "除 debug.traceback 外的 debug.*"],
    additions: ["math.isnan(n)", "math.isinf(n)"],
    doc: "mhtakr07vej4",
  },
  lifecycle: [
    { name: "OnInit", args: "无", when: "脚本初始化时调用", doc: "mhtakr07vej4" },
    { name: "OnStart", args: "无", when: "脚本启动时调用", doc: "mhtakr07vej4" },
    { name: "OnEnable", args: "无", when: "脚本启用时调用", doc: "mhtakr07vej4" },
    { name: "OnDisable", args: "无", when: "脚本停用时调用", doc: "mhtakr07vej4" },
    { name: "OnUpdate", args: "dt(秒)", when: "每帧调用（需先启用逐帧更新）", doc: "mhtakr07vej4" },
    { name: "OnLevelUpdate", args: "dt(秒)", when: "关卡帧更新（受时停影响）", doc: "mhtakr07vej4" },
    { name: "OnDestroy", args: "无", when: "脚本销毁时调用", doc: "mhtakr07vej4" },
  ],
  controls,
  enums,
  tween: {
    create: tweenSection?.summary || "Tween(control, targetTable, durationSeconds, easing?)",
    sequence: tweenSeqSection?.summary || "TweenSequence：append 顺序加入、play、等待与完成回调",
    tweenable: ["anchorPositionX", "anchorPositionY", "localScaleX", "localScaleY", "sizeDeltaX", "sizeDeltaY", "localRotationZ", "imageColor(RGBA 0-255)", "fillAmount"],
    easingEnum: "Enum.EaseType（31 种，含 linear/easeIn/easeOut/easeInOut/回弹/弹性；回弹与弹性可能越过目标值）",
    doc: "mhtakr07vej4",
  },
  sections: parsedSections.map((s) => ({ level: s.level, title: s.title, summary: s.summary, tables: s.tables.length, code: s.code.length })),
};

const clientControlCatalogue = [
  { kind: "client-container-node", className: "ClientUIContainerControl", name: "容器节点", code: 91, usage: "父子层级/整体移动缩放隐藏/划分交互范围/控制事件穿透" },
  { kind: "client-textbox", className: "ClientUITextBoxControl", name: "文本框", code: 84, usage: "标题/数值/提示；脚本改文字字号颜色背景对齐；计数/逐字出现" },
  { kind: "client-textwindow", className: "ClientUITextWindowControl", name: "文本视窗", code: 94, usage: "任务说明/日志/长故事内容" },
  { kind: "client-image", className: "ClientUIImageControl", name: "图片", code: 96, usage: "显示图片资源/颜色透明度/填充遮罩进度；静态引用图片资产" },
  { kind: "client-animation", className: "ClientUIAnimationControl", name: "界面动效", code: 98, usage: "播放预配置动效资源；脚本控制播放/停止/层级" },
  { kind: "client-fullscreen-animation", className: "ClientUIFullscreenAnimationControl", name: "全屏动效", code: 99, usage: "章节开启/场景转场/挑战完成" },
  { kind: "client-button", className: "ClientUIPresetButtonControl", name: "预设按钮", code: 93, usage: "统一外观与三态交互；脚本控制可点击" },
  { kind: "client-keyhint", className: "ClientUIKeyHintControl", name: "按键提示", code: 95, usage: "键鼠/手柄提示；交互菜单/技能说明" },
  { kind: "client-cursor-area", className: "ClientUICursorEventAreaControl", name: "光标检测区域", code: 85, usage: "光标进入/离开/按下/抬起/点击/拖拽；多点触控" },
  { kind: "client-grid", className: "ClientUIGridScrollerControl", name: "网格视窗", code: 92, usage: "规律列表/收藏；滚动/滚动条/跳转/回顶部" },
  { kind: "client-reference", className: "ClientUIReferenceControl", name: "模板引用控件", code: 89, usage: "复用界面模块；可查询子节点" },
];
const serverUiCatalogue = [
  { name: "界面控件组", note: "服务器控件体系：布局/悬浮交互页/素材组；与客户端控件平行" },
  { name: "交互按钮", note: "按键映射/交互事件/键鼠/外接设备/样式" },
  { name: "文本框", note: "自定义变量显示/实时更新" },
  { name: "图片", note: "静态/动态引用（道具/状态/技能/单位状态）" },
  { name: "弹窗", note: "确认/取消/标题/内容/逻辑触发" },
  { name: "进度条", note: "横/纵/圆环；变量范围" },
  { name: "计分板", note: "个人/阵营；排序" },
  { name: "道具展示", note: "装备/模板道具/背包道具" },
  { name: "计时器", note: "正/倒计时；关联全局计时器" },
  { name: "自定义按钮", note: "预设/自定义三态素材" },
  { name: "自定义开关", note: "开/关六状态；映射布尔变量" },
  { name: "特殊数字", note: "技能冷却/次数/资源/可用状态" },
  { name: "消息队列", note: "结构体整体推送" },
  { name: "卡牌选择器", note: "已知/未知卡牌/决策面板" },
  { name: "悬浮交互页", note: "页签/单选项视窗/形式变量/固有容器" },
  { name: "图文输入框", note: "图文混排" },
  { name: "状态显示区", note: "单位状态展示" },
  { name: "界面布局", note: "唯一生效布局/设备适配/九宫格锚点" },
  { name: "界面控件组库", note: "激活/未激活；表现开启/关闭/隐藏" },
  { name: "素材库", note: "素材组=控件模板组合" },
];
const uiControls = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  source: { ...SOURCE, note: "客户端 11 类 + 服务器 20 类；字段/方法以 client-api.json 为准" },
  clientControls: clientControlCatalogue.map((c, i) => ({ ...c, indexHint: "控件索引 id 由客户端控件模板分配（编辑器内控件详情可查），Lua 以索引 id 引用", doc: "mhtakr07vej4", order: i + 1 })),
  serverControls: serverUiCatalogue.map((c, i) => ({ ...c, doc: "mhnapxrumtzy", order: i + 1 })),
  distinction: "7.1 客户端控件容器是服务器控件模板内承载客户端逻辑的平行体系；客户端控件必须通过服务器控件中的客户端控件容器生效（官方口径）。",
};

// 6. lua-recipes.json
const luaRecipes = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  source: { ...SOURCE, note: "以官方 API 文档为准；生成器按 recipe 组合产出 Lua" },
  recipes: [
    { id: "lifecycle-bootstrap", title: "生命周期引导", doc: "mhtakr07vej4", code: "local root\n\nfunction OnInit()\n  root = script.object\nend\n\nfunction OnStart()\nend\n\nfunction OnUpdate(dt)\nend", notes: ["OnInit 初始化缓存", "OnStart 时子控件已可查找", "OnUpdate 需启用逐帧"] },
    { id: "find-control", title: "按索引 id 找控件", doc: "mhtakr07vej4", code: "local btn = game.ui.FindControl(buttonIndexId)\nif btn ~= nil then\n  btn.visible = true\nend", notes: ["索引 id 来自客户端控件模板详情", "找不到时返回 nil，必须判空"] },
    { id: "button-three-states", title: "预设按钮三态", doc: "mhtakr07vej4", code: "btn:SetImageState(1, normalId, hoverId, pressId)\nbtn.enable = true", notes: ["状态素材需先导入", "点击回调用事件接口而非轮询"] },
    { id: "fill-progress", title: "填充/进度（水位/进度环）", doc: "mhtakr07vej4", code: "bar:SetFillVertical(Enum.ImageFillVerticalType.Bottom, 0.62)\n-- 之后只改进度：bar.fillAmount = 0.62（fillAmount 可补间；fillType 非 Tweenable）", notes: ["官方一次性方法 SetFill*：先定方向再定进度", "字段散写 fillType→fillAmount 顺序易错，本仓库不采用（CONTRACT §1 静态门 lua-fill-oneshot）", "水位=竖向填充；进度环=Radial360"] },
    { id: "tween-basic", title: "补间动画", doc: "mhtakr07vej4", code: "local t = game.tween.Tween(panel, { anchorPositionX = 640 }, 0.25, Enum.EaseType.EaseOut)\nt:play()", notes: ["目标字段必须 tweenable", "控制实例而非模板", "回弹/弹性可能越过目标值"] },
    { id: "tween-sequence", title: "动画序列编排", doc: "mhtakr07vej4", code: "local seq = TweenSequence.new()\nseq:append(t1)\nseq:append(t2)\nseq:onComplete(function() end)\nseq:play()", notes: ["顺序总时长=各段相加", "支持并行组"] },
    { id: "cursor-drag", title: "光标拖拽", doc: "mhtakr07vej4", code: "area:OnCursorEvent(Enum.CursorEventType.Drag, function(data)\n  local x, y = data:GetPosition()\n  img.anchorPositionX = x\n  img.anchorPositionY = y\nend)", notes: ["光标检测区域支持多点触控", "拖拽/点击/进入/离开分别回调"] },
    { id: "grid-refresh", title: "网格视窗列表刷新", doc: "mhtakr07vej4", code: "grid:SetItemCount(#items)\ngrid:OnItemRender(function(index, itemCtrl)\n  itemCtrl:FindChild(1).text = items[index].name\nend)", notes: ["列表项按数据刷新", "跳转指定项/回顶部 API 见文档"] },
    { id: "signal-bridge", title: "客户端↔服务器信号桥", doc: "mhtakr07vej4", code: "-- 客户端脚本→服务器：发送客户端脚本信号\n-- 服务器→客户端：发送脚本信号（7.1 新节点），客户端 onSignal 接收", notes: ["客户端无存档能力，结算/存档必须走服务器", "信号节点名以官方/宿主 definitions 为准"] },
    { id: "i18n-text", title: "多语言文本", doc: "mhtakr07vej4", code: "local lang = game.localization.GetCurrentLanguage()\nlocal text = game.localization.GetText(\"ui_start\")\ntb.text = text", notes: ["文本 key 来自多语言文本工具"] },
    { id: "log-debug", title: "日志与调试", doc: "mhtakr07vej4", code: "print(\"[hud] score=\" .. tostring(score))", notes: ["避免每帧 print 刷屏", "真机调试以客户端脚本日志面板为准"] },
  ],
};

// 7. 落盘
mkdirSync(OUT, { recursive: true });
function writeJson(name, value) {
  writeFileSync(join(OUT, name), JSON.stringify(value, null, 2) + "\n");
  return name;
}
// Q3 手工升级（client-api/ui-controls/lua-recipes）已冻结为权威数据：默认不重生成，
// 避免旧解析器覆盖 v2（枚举名/字段/18 recipes）。确需重建时加 --regenerate-client。
const REGENERATE_CLIENT = args.includes("--regenerate-client");
const FROZEN_CLIENT = ["client-api.json", "ui-controls.json", "lua-recipes.json"];
const written = [
  writeJson("capabilities.json", capabilities),
  writeJson("limits.json", limits),
  writeJson("nodes.json", nodesJson),
  ...(REGENERATE_CLIENT
    ? [writeJson("client-api.json", clientApi), writeJson("ui-controls.json", uiControls), writeJson("lua-recipes.json", luaRecipes)]
    : FROZEN_CLIENT.map((name) => { console.log("[frozen] 跳过 " + name + "（Q3 v2 权威；--regenerate-client 强制重建）"); return "skipped:" + name; })),
];
console.log(JSON.stringify({
  out: OUT,
  written,
  counts: {
    capabilities: { entries: capabilities.entries.length, withDocId: capabilities.counts.withDocId, entityTypes: capabilities.entityTypes.length, components: capabilities.components.length, editorFeatures: capabilities.editorFeatures.length, logic: capabilities.logicSystem.length },
    limits: limits.counts,
    nodes: nodesJson.counts,
    clientApi: { sections: clientApi.sections.length, controls: clientApi.controls.length, enums: clientApi.enums.length, lifecycle: clientApi.lifecycle.length },
    uiControls: { client: uiControls.clientControls.length, server: uiControls.serverControls.length },
    luaRecipes: luaRecipes.recipes.length,
  },
}, null, 2));
