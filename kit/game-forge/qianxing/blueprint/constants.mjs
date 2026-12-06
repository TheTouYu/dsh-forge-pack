// qianxing/blueprint/constants.mjs — 千星适配蓝图契约常量（零依赖）
// 单一事实来源：蓝图 schema（contracts/qianxing-blueprint.schema.json）+ 官方文档锚点。
// 官方文档 URL 模板：https://act.mihoyo.com/ys/ugc/tutorial/detail/<docId>
// 本文件不引入任何平台数值假设；数值型限制来自 qianxing/knowledge/limits.json。

export const CONTRACT_VERSION = "0.1.0";
export const SCHEMA_VERSION = 1;
export const CONTRACT_SCHEMA_ID = "https://game-forge.local/qianxing-blueprint.schema.json";

// 官方文档锚点（docId 均可在官方教程站按 URL 模板打开）
export const OFFICIAL_DOCS = {
  entry: "mh29wpicgvh0", // 读前须知（模式/玩家数/总览）
  clientApi: "mhtakr07vej4", // 客户端控件 API 文档（生命周期/API/11 类控件/31 缓动）
  clientControlsTutorial: "mhbgxf0nynww", // 客户端控件和客户端脚本
  clientContainer: "mhlz2lrly3dq", // 客户端控件容器
  clientContainerNode: "mh3qqq9xc102", // 容器节点控件
  clientTextWindow: "mhv38jig94kk", // 文本视窗控件
  clientPresetButton: "mhdbkf04v6y8", // 预设按钮控件
  clientKeyHint: "mh265urgupye", // 按键提示控件
  clientCursorArea: "mhd4fxr5v6la", // 光标检测区域控件
  clientGrid: "mhfkrr0i7gds", // 网格视窗控件
  clientReference: "mhucb6reudwm", // 模板引用控件
  entityRole: "mh3ecor1x5cm", // 角色
  entityCreation: "mhufqo0c0tqw", // 造物
  entityComplexCreation: "mhb8nl0w8cao", // 复杂造物
  entityLevel: "mh3pgiraqkiu", // 关卡
  entityWhitebox: "mhs4glrkbr32", // 白盒物件
  entityLayoutGroup: "mhqmrlr6h58e", // 实体布设组
  componentBasicAttributes: "mhvyqz9xwu0q", // 基础战斗属性
  componentAbilityUnit: "mh0ucw9e76f6", // 能力单元
  componentUnitState: "mh2xoxrop0la", // 单位状态组件
  componentAggro: "mhw9ut96q96y", // 仇恨配置
  componentHitBox: "mhvg40rc5w9i", // 受击盒设置
  componentBasicMotion: "mhnmcmipncrg", // 基础运动器
  componentPathBlock: "mh6c3uri84h2", // 寻路阻挡
  skill: "mho81frl33im", // 技能
  skillResource: "mh6ate95agb6", // 技能资源
  class: "mhodlcrpht3q", // 职业
  unitState: "mhd7nxrfa8im", // 单位状态
  nodeGraph: "mhjwjrr5n73i", // 节点图
  levelResult: "mhx1du08nhwo", // 关卡结算
  qianxingQuest: "mhv1zh9x9nbe", // 奇域任务
  achievement: "mh65jrr2yj3i", // 成就
  ranking: "mho2rt9ir6ay", // 排行榜
  giftBox: "mhjdhpi4sd10", // 奇域礼盒
  item: "mhbgx0rspbqu", // 道具
  equipment: "mhkl2yin0cxo", // 装备
  inventory: "mhogfq9bf86q", // 背包
  loot: "mh63ox06afy8", // 战利品
  shop: "mhi9s7isvp50", // 商店
  save: "mhzcw29qjjma", // 局内存档
  localization: "mhk59aiqtwyk", // 多语言文本
  textBubble: "mhwtz297kp6a", // 文本气泡
  bgm: "mhq9b601kh9k", // 背景音乐
  uiControlSystem: "mhnapxrumtzy", // 界面控件
  uiAnimation: "mh2iyk9fa4gy", // 界面动效控件
  fullscreenAnimation: "mhbn4i09l5ns", // 全屏界面动效控件
  stateDisplay: "mh4ve00q4j14", // 状态显示区控件
  uiGroupManagement: "mhewyi0fjfvs", // 界面控件组管理
  uiLayout: "mhozt0r74ng6", // 界面布局
};

// 客户端脚本生命周期回调（官方按固定名称调用）——来源 mhtakr07vej4 §1
export const CLIENT_LIFECYCLE = [
  "OnInit",
  "OnStart",
  "OnEnable",
  "OnDisable",
  "OnUpdate",
  "OnLevelUpdate",
  "OnDestroy",
];

// 7.1 客户端控件 11 类（类名/中文名/code/文档锚点）
// 来源：mhtakr07vej4 §12 继承关系 + mhbgxf0nynww 控件清单 + 客户端控件各详情页
export const CLIENT_CONTROLS = [
  { className: "ClientUIContainerControl", name: "容器节点", kind: "client-container-node", code: 91, doc: "mh3qqq9xc102" },
  { className: "ClientUITextBoxControl", name: "文本框", kind: "client-textbox", code: 84, doc: "mhtakr07vej4" },
  { className: "ClientUITextWindowControl", name: "文本视窗", kind: "client-textwindow", code: 94, doc: "mhv38jig94kk" },
  { className: "ClientUIImageControl", name: "图片", kind: "client-image", code: 96, doc: "mhtakr07vej4" },
  { className: "ClientUIAnimationControl", name: "界面动效", kind: "client-animation", code: 98, doc: "mhtakr07vej4" },
  { className: "ClientUIFullscreenAnimationControl", name: "全屏界面动效", kind: "client-fullscreen-animation", code: 99, doc: "mhtakr07vej4" },
  { className: "ClientUIPresetButtonControl", name: "预设按钮", kind: "client-button", code: 93, doc: "mhdbkf04v6y8" },
  { className: "ClientUIKeyHintControl", name: "按键提示", kind: "client-keyhint", code: 95, doc: "mh265urgupye" },
  { className: "ClientUICursorEventAreaControl", name: "光标检测区域", kind: "client-cursor-area", code: 85, doc: "mhd4fxr5v6la" },
  { className: "ClientUIGridScrollerControl", name: "网格视窗", kind: "client-grid", code: 92, doc: "mhfkrr0i7gds" },
  { className: "ClientUIReferenceControl", name: "模板引用控件", kind: "client-reference", code: 89, doc: "mhucb6reudwm" },
];

export const LEGAL_CLIENT_CONTROL_TYPES = CLIENT_CONTROLS.map((c) => c.className);
export const CLIENT_CONTROL_BASE = "ClientUIBaseControl";
export const CLIENT_CONTROL_ROOT = "ClientUIContainerControl";

// 放置面（对照 xgenshin-ts ui/DESIGN.md 的 Surface 模型）
export const SURFACES = ["layout", "floating-page", "library", "container"];
export const SURFACE_NOTES = {
  layout: "布局面：客户端控件容器（服务器控件）放在这里承载客户端控件",
  "floating-page": "悬浮页实体面（服务器控件体系）",
  library: "界面控件组库容器面",
  container: "悬浮页内容器面",
};

// 节点图挂载类型（与 schema enum 一致；知识库 graphTypes 含括注，用 normalizeGraphKind 归一）
export const NODE_GRAPH_KINDS = [
  "实体节点图",
  "单位状态节点图",
  "职业节点图",
  "道具节点图",
  "技能节点图",
  "造物状态节点图",
  "本地过滤器节点图",
  "造物状态决策节点图",
  "角色操控技能节点图",
];

export const ENTITY_CATEGORIES = ["物件", "造物", "角色", "玩家", "本地投射物", "关卡"];

export const VARIABLE_TYPES = ["布尔的", "整数", "浮点数", "字符串", "三维向量", "实体", "GUID"];

export const ABILITY_KINDS = ["攻击", "治疗", "状态施加", "其它"];

export const SKILL_OWNER_TYPES = ["角色", "造物"];

export const ASSET_KINDS = ["模型", "图标", "贴图", "特效", "音效", "动画", "其它"];

export const ASSET_STATUSES = ["ready", "todo", "manual", "dropped"];

// 覆盖评分权重：supported=1 / approximated=0.6 / unsupported=0
export const COVERAGE_WEIGHTS = { supported: 1, approximated: 0.6, unsupported: 0 };

// 官方模式玩家数上限（依据 limits.json known.players / 官方 mh29wpicgvh0）
export const LIMIT_DEFAULT_PLAYERS = { 超限模式: 8, 经典模式: 4 };

// 客户端 Lua 公共 API 兜底清单（官方 mhtakr07vej4；知识库缺失时用于容忍校验）
export const CLIENT_API_FALLBACK = [
  "game.InstantiateClientUIControl",
  "game.DestroyClientUIControl",
  "game.GetClientUIControl",
  "game.FindClientUIRoot",
  "game.GetClientUIRoots",
  "game.GetUICanvasSize",
  "game.GetCursorUIPos",
  "game.GetDevice",
  "game.SetControllerFocus",
  "game.GetControllerFocus",
  "game.GetControllerLeftStickAxis",
  "game.GetControllerRightStickAxis",
  "game.Tween",
  "game.TweenSequence",
  "game.ServerSignal",
  "game.GetGlobalCustomVariableValue",
  "game.PauseLevelTime",
  "game.IsLevelTimePaused",
  "game.PlayAudio2D",
  "game.StopAudio",
  "game.IsAudioAlive",
  "game.GetLanguageType",
  "game.GetStageMode",
  "game.IsTestPlay",
  "game.GetText",
  "game.PrintClientUITree",
  "script.GetParam",
  "script.Invoke",
  "script.EnableUpdate",
  "script.RegisterServerSignalHandler",
  "script.UnregisterServerSignalHandler",
  "script.RegisterCustomVariableChangedHandler",
  "script.UnregisterCustomVariableChangedHandler",
  "Tween.SetEase",
  "Tween.SetRelative",
  "Tween.Play",
  "Tween.Pause",
  "Tween.Resume",
  "Tween.Restart",
  "Tween.Complete",
  "Tween.Kill",
  "Tween.SetOnComplete",
  "Tween.SetOnStepComplete",
  "Tween.SetLoops",
  "TweenSequence.Append",
  "TweenSequence.AppendInterval",
  "TweenSequence.AppendCallback",
  "TweenSequence.Join",
  "TweenSequence.Insert",
  "TweenSequence.InsertCallback",
  "TweenSequence.Play",
  "TweenSequence.SetOnComplete",
];

// 31 种缓动（Enum.EaseType，官方 mhtakr07vej4 §11(1)）
export const EASE_TYPES = [
  "Linear",
  "InSine", "OutSine", "InOutSine",
  "InQuad", "OutQuad", "InOutQuad",
  "InCubic", "OutCubic", "InOutCubic",
  "InQuart", "OutQuart", "InOutQuart",
  "InQuint", "OutQuint", "InOutQuint",
  "InExpo", "OutExpo", "InOutExpo",
  "InCirc", "OutCirc", "InOutCirc",
  "InBack", "OutBack", "InOutBack",
  "InElastic", "OutElastic", "InOutElastic",
  "InBounce", "OutBounce", "InOutBounce",
];

export function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

// 节点图挂载类型归一：知识库 graphTypes 形如「技能节点图（角色/造物）」
export function normalizeGraphKind(kind) {
  if (typeof kind !== "string") return "";
  return kind.replace(/（[^）]*）/g, "").replace(/\([^)]*\)/g, "").trim();
}

// 覆盖评分（唯一实现；validate 与 convert/report 共用）
// 规则：supported 1 分 / approximated 0.6 分 / unsupported 0 分；score = 加权/考虑数*100，保留 1 位小数。
export function scoreCoverage(coverage) {
  const supported = Array.isArray(coverage?.supported)
    ? coverage.supported.filter(isNonEmptyString)
    : [];
  const approximated = Array.isArray(coverage?.approximated)
    ? coverage.approximated.filter((item) => isNonEmptyString(item?.feature))
    : [];
  const unsupported = Array.isArray(coverage?.unsupported)
    ? coverage.unsupported.filter((item) => isNonEmptyString(item?.feature))
    : [];
  const considered = supported.length + approximated.length + unsupported.length;
  const weighted = supported.length * COVERAGE_WEIGHTS.supported
    + approximated.length * COVERAGE_WEIGHTS.approximated
    + unsupported.length * COVERAGE_WEIGHTS.unsupported;
  const score = considered === 0 ? 0 : Math.round((weighted / considered) * 1000) / 10;
  return {
    considered,
    supported: supported.length,
    approximated: approximated.length,
    unsupported: unsupported.length,
    weighted: Math.round(weighted * 100) / 100,
    score,
  };
}
