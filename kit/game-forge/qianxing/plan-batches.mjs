// qianxing/plan-batches.mjs — 三批接入：world / resources / bindings（M8）
//
// 为什么单独成文件：plan.mjs 是冻结契约入口（ADR-0004），三批接入是**增量**；
// 单独模块便于逐批对照真实宿主语法，也避免 plan.mjs 继续膨胀成不可读的 1800 行。
//
// 每条步骤四元组照旧：命令 + 前置断言 + 回读断言 + 回滚文本。
// 新增约定（M8）：step.meta 携带**机器可断言的期望值**（名字/id/键值/矩形），
// apply 的 readback 评估器按 meta 断言，不再从中文 expect 文本反推。
// step.payload 携带需要落盘的规格文件（{path, json}），执行器在跑命令前幂等写入。
//
// 宿主语法来源：<hostRoot>/src/cli/assets_*.ts 的 usage()（--help 只显示全局选项）；宿主根由 host-tools 解析。
// 未闭合的能力显式 supported:false + reason，不静默跳过。

import { clientGraphKindOf } from "./client-graph-kinds.mjs";
import { skillTemplateIdOf } from "./runtime-nodes.mjs";

const isNonEmptyString = (value) => typeof value === "string" && value.trim().length > 0;
const asArray = (value) => (Array.isArray(value) ? value : []);

/** 关卡实体常量（与 plan.mjs 的 LEVEL_ENTITY_ID 一致；此处避免循环 import）。 */
export const LEVEL_ENTITY_ID = 1094713345;

function numberList(value) {
  const list = Array.isArray(value) ? value : isNonEmptyString(value) ? String(value).split(",") : [];
  return list.map((item) => Number(item)).filter((item) => Number.isFinite(item));
}

/** 自定义变量编码：a=1;b=[x,y];d:dict=k1=[a,b]&k2=3（宿主 assets:custom-variables --vars 语法）。 */
export function encodeCustomVars(vars) {
  const parts = [];
  for (const [key, value] of Object.entries(vars || {})) {
    if (Array.isArray(value)) parts.push(key + "=[" + value.map((item) => String(item)).join(",") + "]");
    else if (value && typeof value === "object") {
      const dict = Object.entries(value).map(([k, v]) => k + "=" + (Array.isArray(v) ? "[" + v.join(",") + "]" : String(v)));
      parts.push(key + ":dict=" + dict.join("&"));
    } else if (typeof value === "boolean") parts.push(key + "=" + (value ? "true" : "false"));
    else parts.push(key + "=" + String(value));
  }
  return parts.join(";");
}

function buildWorldSteps(blueprint, api) {
  const { step, precondition, readback } = api;
  const world = blueprint?.world ?? {};
  const steps = [];

  const entities = asArray(world.entities).filter((entity) => entity && (isNonEmptyString(entity.name) || Number(entity.id) > 0));
  if (entities.length > 0) {
    const ready = entities.filter((entity) => Number(entity.definitionId) > 0 || Number(entity.sourceDefinitionId) > 0);
    const missing = entities.length - ready.length;
    steps.push(
      step({
        id: "world.entities",
        stage: "world",
        title: "摆放场景实体（" + entities.length + " 个）",
        command: ["gsts", "assets:entities", "import", "--entities", "{outDir}/world/entities.json", "--gil", "{gil}", "--write"],
        payload: {
          path: "{outDir}/world/entities.json",
          json: {
            schemaVersion: 1,
            entities: entities.map((entity) => ({
              ...(Number(entity.id) > 0 ? { id: Number(entity.id) } : {}),
              ...(Number(entity.definitionId) > 0 ? { definitionId: Number(entity.definitionId) } : {}),
              ...(Number(entity.sourceDefinitionId) > 0 ? { sourceDefinitionId: Number(entity.sourceDefinitionId) } : {}),
              name: isNonEmptyString(entity.name) ? entity.name : undefined,
              ...(Array.isArray(entity.position) ? { position: entity.position } : {}),
              ...(Array.isArray(entity.rotation) ? { rotation: entity.rotation } : {}),
              ...(Array.isArray(entity.scale) ? { scale: entity.scale } : {}),
              ...(Array.isArray(entity.components) ? { components: entity.components } : {}),
            })),
          },
        },
        preconditions: [
          precondition("host.built", "宿主已构建"),
          precondition("map.exists", "目标 .gil 可写"),
          precondition("map.ready", "地图阶段已确认"),
        ],
        readback: [
          readback(
            ["gsts", "assets:entities", "--gil", "{gil}", "--format", "json"],
            "导出列表包含 " + entities.map((entity) => entity.name || "#" + entity.id).join("、") + "，且 definitionId 与蓝图一致",
          ),
        ],
        meta: {
          kind: "entities",
          entities: entities.map((entity) => ({
            name: isNonEmptyString(entity.name) ? entity.name : null,
            id: Number(entity.id) > 0 ? Number(entity.id) : null,
            definitionId: Number(entity.definitionId || entity.sourceDefinitionId) || null,
          })),
        },
        rollback: ".gsts/backups 恢复导入前 .gil",
        note: missing > 0 ? missing + " 个实体缺 definitionId：导入会被宿主拒绝（显式失败，不猜模板）" : "id 缺省时由宿主分配下一个空闲 GUID",
      }),
    );
  }

  for (const prefab of asArray(world.prefabs)) {
    const base = Number(prefab?.base);
    const id = Number(prefab?.id);
    if (!(base > 0) || !(id > 0)) {
      const label = isNonEmptyString(prefab?.name) ? prefab.name : String(prefab?.id ?? "unknown").replace(/[^A-Za-z0-9._-]/g, "_");
      steps.push(
        step({
          id: "world.prefab." + label,
          stage: "world",
          title: "创建元件「" + (prefab?.name ?? "?") + "」",
          supported: false,
          blocking: true,
          reason: "PREFAB_ID_REQUIRED",
          note: "assets:prefabs create 必须显式给 --base（官方资源 id）与 --id（>= 1077936129）：两者都不会被猜",
        }),
      );
      continue;
    }
    const args = ["gsts", "assets:prefabs", "create", "--base", String(base), "--id", String(id)];
    if (isNonEmptyString(prefab.name)) args.push("--name", prefab.name);
    if (prefab.static === true) args.push("--static");
    if (Array.isArray(prefab.position)) args.push("--position", prefab.position.join(","));
    args.push("--gil", "{gil}", "--write", "--format", "json");
    steps.push(
      step({
        id: "world.prefab." + id,
        stage: "world",
        title: "创建元件 " + id + "（base " + base + "）",
        command: args,
        preconditions: [precondition("host.built", "宿主已构建"), precondition("map.exists", "目标 .gil 可写")],
        readback: [readback(["gsts", "assets:resources", "list", "--gil", "{gil}", "--format", "json"], "元件定义 " + id + " 出现在 prefabs 列表")],
        meta: { kind: "prefabs", prefabs: [{ id: id, name: isNonEmptyString(prefab.name) ? prefab.name : null }] },
        rollback: ".gsts/backups 恢复",
      }),
    );
  }

  const terrain = world.terrain && typeof world.terrain === "object" ? world.terrain : null;
  if (terrain) {
    const rect = {
      colMin: Number(terrain.colMin),
      colMax: Number(terrain.colMax),
      rowMin: Number(terrain.rowMin),
      rowMax: Number(terrain.rowMax),
    };
    const complete = Object.values(rect).every((value) => Number.isInteger(value));
    if (!complete) {
      steps.push(
        step({
          id: "world.terrain",
          stage: "world",
          title: "设置地形矩形",
          supported: false,
          blocking: true,
          reason: "TERRAIN_RECT_REQUIRED",
          note: "world.terrain 需要 colMin/colMax/rowMin/rowMax 四个整数（宿主 set-range 是闭区间）",
        }),
      );
    } else {
      steps.push(
        step({
          id: "world.terrain",
          stage: "world",
          title: "设置地形 " + rect.colMin + ".." + rect.colMax + " × " + rect.rowMin + ".." + rect.rowMax,
          command: [
            "gsts", "assets:terrain", "set-range",
            "--col-min", String(rect.colMin), "--col-max", String(rect.colMax),
            "--row-min", String(rect.rowMin), "--row-max", String(rect.rowMax),
            "--gil", "{gil}", "--write", "--format", "json",
          ],
          preconditions: [precondition("host.built", "宿主已构建"), precondition("map.exists", "目标 .gil 可写")],
          readback: [readback(["gsts", "assets:terrain", "list", "--gil", "{gil}", "--format", "json"], "tiles 含矩形四角（闭区间）")],
          meta: { kind: "terrain", rect: rect },
          rollback: ".gsts/backups 恢复",
        }),
      );
    }
  }

  for (const aux of asArray(world.aux)) {
    const host = Number(aux?.host);
    const resource = Number(aux?.resource);
    if (!(host > 0) || !(resource > 0)) {
      steps.push(
        step({
          id: "world.aux." + (aux?.name ?? "unknown"),
          stage: "world",
          title: "挂装饰物「" + (aux?.name ?? "?") + "」",
          supported: false,
          blocking: true,
          reason: "AUX_HOST_REQUIRED",
          note: "assets:aux attach 必须给 --host（实体/元件定义/模型 id）与 --resource（装饰物资源 id）",
        }),
      );
      continue;
    }
    const args = ["gsts", "assets:aux", "attach", "--host", String(host), "--resource", String(resource)];
    if (isNonEmptyString(aux.name)) args.push("--name", aux.name);
    args.push("--gil", "{gil}", "--write", "--format", "json");
    steps.push(
      step({
        id: "world.aux." + host + "." + resource,
        stage: "world",
        title: "挂装饰物 " + resource + " → 宿主 " + host,
        command: args,
        preconditions: [precondition("host.built", "宿主已构建"), precondition("map.exists", "目标 .gil 可写")],
        readback: [readback(["gsts", "assets:entities", "--gil", "{gil}", "--format", "json"], "宿主实体 auxIds 非空且含新装饰物")],
        meta: { kind: "aux", host: host },
        rollback: ".gsts/backups 恢复",
      }),
    );
  }

  const staticAssemblies = asArray(world.staticAssemblies);
  if (staticAssemblies.length > 0) {
    const config = staticAssemblies[0]?.assetConfig;
    steps.push(
      step({
        id: "world.staticAssemblies",
        stage: "world",
        title: "静态元件拼装（" + staticAssemblies.length + " 组）",
        supported: Boolean(isNonEmptyString(config)),
        blocking: false,
        reason: isNonEmptyString(config) ? null : "STATIC_ASSEMBLY_CONFIG_REQUIRED",
        command: isNonEmptyString(config) ? ["gsts", "assets:static-assemblies", "--asset-config", String(config), "--gil", "{gil}", "--write"] : undefined,
        note: "宿主自带 gsts.config.ts 的 assets 不是对象（实测报错），必须用蓝图 world.staticAssemblies[0].assetConfig 指向真实资产配置",
      }),
    );
  }

  const creations = asArray(world.creations);
  if (creations.length > 0) {
    const withTemplate = creations.filter((item) => item && isNonEmptyString(item.template));
    steps.push(
      step({
        id: "world.creations",
        stage: "world",
        title: "复杂造物（" + creations.length + " 个）",
        supported: withTemplate.length === creations.length,
        blocking: false,
        reason: withTemplate.length === creations.length ? null : "CREATION_TEMPLATE_REQUIRED",
        command:
          withTemplate.length === creations.length
            ? ["gsts", "assets:creations", "create", "--template", String(creations[0].template), "--gil", "{gil}", "--write", "--format", "json"]
            : undefined,
        note: "宿主只走字节透传克隆：模板必须是编辑器产出的干净造物 JSON（CLI 组件白名单不含造物特化槽）",
      }),
    );
  }

  return steps;
}

function buildResourceAssetSteps(blueprint, api) {
  const { step, precondition, readback } = api;
  const resources = blueprint?.resources ?? {};
  const steps = [];

  for (const group of asArray(resources.customVariables)) {
    const entity = Number(group?.entity) > 0 ? Number(group.entity) : LEVEL_ENTITY_ID;
    const vars = group && typeof group.vars === "object" ? group.vars : {};
    const keys = Object.keys(vars);
    if (keys.length === 0) continue;
    steps.push(
      step({
        id: "resources.customVariables." + entity,
        stage: "resources",
        title: "实体变量 " + keys.length + " 个 → " + entity,
        command: [
          "gsts", "assets:custom-variables",
          "--config", "{hostProject}/gsts.config.ts",
          "--gil", "{gil}", "--entity", String(entity),
          "--vars", encodeCustomVars(vars),
          "--write", "--format", "json",
        ],
        preconditions: [
          precondition("map.exists", "目标 .gil 可写"),
          precondition("hostProject.exists", "生成工程 gsts.config.ts 存在（模块级 --config 必需，全局 -c 会掉 usage）"),
        ],
        readback: [
          readback(
            ["gsts", "assets:custom-variables", "--config", "{hostProject}/gsts.config.ts", "--gil", "{gil}", "--entity", String(entity), "--list", "--format", "json"],
            "实体变量列表包含 " + keys.join("、") + " 且值一致",
          ),
        ],
        meta: { kind: "custom-variables", entity: entity, vars: vars },
        rollback: ".gsts/backups 恢复",
        note: "集合值语法 a=[x,y]、字典 a:dict=k1=v1&k2=v2；无变量时 --list 输出空串，必须 --format json",
      }),
    );
  }

  const achievements = resources.achievements;
  const normal = asArray(achievements?.normal ?? achievements);
  if (normal.length > 0) {
    // 宿主 apply 要求 extreme.name 必填（实测：[error] extreme achievement name is required）
    const spec = {
      extreme: achievements?.extreme && isNonEmptyString(achievements.extreme.name)
        ? achievements.extreme
        : { id: 1, name: "极致成就" },
      normal: normal.map((item, index) => ({
        id: Number(item.id) > 0 ? Number(item.id) : index + 2,
        name: item.name ?? "成就" + (index + 1),
        ...(item.desc !== undefined ? { desc: String(item.desc) } : {}),
        ...(item.count !== undefined ? { count: Number(item.count) } : {}),
        ...(item.rarity !== undefined ? { rarity: String(item.rarity) } : {}),
        ...(item.hidden !== undefined ? { hidden: Boolean(item.hidden) } : {}),
      })),
    };
    steps.push(
      step({
        id: "resources.achievements",
        stage: "resources",
        title: "成就表 " + normal.length + " 条",
        command: ["gsts", "assets:achievements", "apply", "--spec", "{outDir}/resources/achievements-spec.json", "--gil", "{gil}", "--write"],
        payload: { path: "{outDir}/resources/achievements-spec.json", json: spec },
        preconditions: [precondition("map.exists", "目标 .gil 可写")],
        readback: [readback(["gsts", "assets:achievements", "list", "--gil", "{gil}"], "成就表文本含 " + normal.map((item) => item.name).join("、"))],
        meta: { kind: "achievements", names: normal.map((item) => String(item.name ?? "")) },
        rollback: ".gsts/backups 恢复",
        note: "list --format json 在真机崩溃（canonical JSON does not support undefined），只认文本读数",
      }),
    );
  }

  for (const item of asArray(resources.factions)) {
    const target = Number(item?.target);
    const faction = item?.faction === 0 ? 0 : Number(item?.faction);
    if (!(target > 0) || !Number.isFinite(faction)) {
      steps.push(
        step({
          id: "resources.faction." + (item?.target ?? "unknown"),
          stage: "resources",
          title: "设置阵营 " + (item?.target ?? "?"),
          supported: false,
          blocking: true,
          reason: "FACTION_TARGET_REQUIRED",
          note: "factions set 需要 --target（root5 记录 id 或 root8 实例）与 --faction（0=默认）",
        }),
      );
      continue;
    }
    const layer = item.layer === "instance" ? "instance" : "entity";
    steps.push(
      step({
        id: "resources.faction." + target,
        stage: "resources",
        title: "阵营 " + target + " → " + faction,
        command: [
          "gsts", "assets:factions", "set", "--target", String(target), "--faction", String(faction),
          "--layer", layer, "--gil", "{gil}", "--write",
        ],
        preconditions: [precondition("map.exists", "目标 .gil 可写")],
        readback: [
          readback(
            ["gsts", "assets:factions", "get", "--target", String(target), "--layer", layer, "--gil", "{gil}", "--format", "json"],
            "record=" + target + " faction=" + faction,
          ),
        ],
        meta: { kind: "faction", target: target, faction: faction, layer: layer },
        rollback: ".gsts/backups 恢复",
        note: "factions 忽略 --format json，get 会先在文本行后打印 JSON；断言用文本 faction=<n>",
      }),
    );
  }

  for (const item of asArray(resources.structs)) {
    const name = isNonEmptyString(item?.name) ? item.name : null;
    const members = numberMembers(item);
    if (!name || members.length === 0) {
      steps.push(
        step({
          id: "resources.struct." + (name ?? "unknown"),
          stage: "resources",
          title: "结构体 " + (name ?? "?"),
          supported: false,
          blocking: true,
          reason: "STRUCT_MEMBER_REQUIRED",
          note: "assets:structs create 需要 --name 与至少一个 --member 名:类型（字典写作 d:dict<str,int>）",
        }),
      );
      continue;
    }
    const args = ["gsts", "assets:structs", "create", "--name", name];
    for (const member of members) args.push("--member", member);
    if (item.archived === true) args.push("--archived");
    args.push("--gil", "{gil}", "--write", "--json");
    steps.push(
      step({
        id: "resources.struct." + name,
        stage: "resources",
        title: "结构体「" + name + "」(" + members.length + " 成员)",
        command: args,
        preconditions: [precondition("map.exists", "目标 .gil 可写")],
        readback: [readback(["gsts", "assets:structs", "list", "--gil", "{gil}", "--json"], "structs 含 name=" + name)],
        meta: { kind: "struct", name: name },
        rollback: ".gsts/backups 恢复",
      }),
    );
  }

  for (const item of asArray(resources.globalTimers)) {
    const name = isNonEmptyString(item?.name) ? item.name : null;
    if (!name) {
      steps.push(
        step({
          id: "resources.timer.unknown",
          stage: "resources",
          title: "全局计时器",
          supported: false,
          blocking: true,
          reason: "TIMER_NAME_REQUIRED",
          note: "assets:global-timers create 需要 --name",
        }),
      );
      continue;
    }
    const args = ["gsts", "assets:global-timers", "create", "--name", name];
    if (Number.isFinite(Number(item.duration))) args.push("--duration", String(Number(item.duration)));
    if (item.countdown === true) args.push("--countdown");
    else if (item.positive === true) args.push("--positive");
    args.push("--gil", "{gil}", "--write", "--json");
    steps.push(
      step({
        id: "resources.timer." + name,
        stage: "resources",
        title: "全局计时器「" + name + "」",
        command: args,
        preconditions: [precondition("map.exists", "目标 .gil 可写")],
        readback: [readback(["gsts", "assets:global-timers", "list", "--gil", "{gil}", "--json"], "timers 含 name=" + name)],
        meta: { kind: "timer", name: name },
        rollback: ".gsts/backups 恢复",
      }),
    );
    if (Number(item.attachTo) > 0) {
      steps.push(
        step({
          id: "resources.timer." + name + ".attach",
          stage: "resources",
          title: "计时器 " + name + " 挂到实体 " + Number(item.attachTo),
          command: ["gsts", "assets:global-timers", "attach", "--entity", String(Number(item.attachTo)), "--name", name, "--gil", "{gil}", "--write"],
          preconditions: [precondition("map.exists", "目标 .gil 可写")],
          readback: [readback(["gsts", "assets:entities", "--gil", "{gil}", "--format", "json"], "实体 " + Number(item.attachTo) + " components 含 GlobalTimer(type 16)")],
          meta: { kind: "timer-attach", entity: Number(item.attachTo), name: name },
          rollback: ".gsts/backups 恢复",
        }),
      );
    }
  }

  return steps;
}

function numberMembers(item) {
  const raw = item && item.members;
  if (Array.isArray(raw)) return raw.filter(isNonEmptyString);
  if (typeof raw === "string" && raw.trim()) return raw.split(",").map((value) => value.trim()).filter(Boolean);
  return [];
}

/** 蓝图里是否声明了造物链（28 技能配置 / 20007 / 20009 / 20008 任一）。 */
function hasCreationChain(blueprint) {
  const configs = asArray(blueprint?.bindings?.skillConfigs);
  if (configs.some((item) => skillTemplateIdOf(item?.template) === 28)) return true;
  return asArray(blueprint?.nodeGraphs).some((graph) => {
    const kind = clientGraphKindOf(graph);
    return Boolean(kind && (kind.typeId === 20007 || kind.typeId === 20009 || kind.typeId === 20008));
  });
}

function buildBindingSteps(blueprint, api) {
  const { step, precondition, readback } = api;
  const bindings = blueprint?.bindings ?? {};
  const steps = [];

  for (const item of asArray(bindings.skillConfigs)) {
    const id = Number(item?.id);
    if (!(id > 0)) {
      steps.push(
        step({
          id: "bindings.skillConfig.unknown",
          stage: "bindings",
          title: "技能配置「" + (item?.name ?? "?") + "」",
          supported: false,
          blocking: true,
          reason: "SKILL_CONFIG_ID_REQUIRED",
          note: "assets:skill-config create --id 必须显式（宿主分配规则未闭合，不允许猜）",
        }),
      );
      continue;
    }
    const template = isNonEmptyString(item.template) ? item.template : "普通技能";
    const skillType = isNonEmptyString(item.skillType) ? item.skillType : "普通";
    const templateId = skillTemplateIdOf(template);
    const graphIds = numberList(item.graphIds);
    // 模板 28 自定义造物（宿主 assets_skill_config.ts:525-572）：
    // 78.1.4.f1 只写 graphIds[0]，root20 造物模型容器按「单图克隆条目换 field1」追加；
    // 0 张 = 创建态（配置存在但不随技能触发），≥2 张走 fallback → 容器状态未采样就 fail closed。
    // 所以这里必须是恰好 1 张；不满足就 blocking 阻断，不把炸点留到宿主执行期。
    if (templateId === 28 && graphIds.length !== 1) {
      steps.push(
        step({
          id: "bindings.skillConfig." + id,
          stage: "bindings",
          title: "技能配置 " + id + "（自定义造物）",
          supported: false,
          blocking: true,
          reason: "CREATION_SINGLE_GRAPH_REQUIRED",
          note:
            "模板 28 自定义造物只能绑 1 张 20008 造物技能图（实际 " + graphIds.length + " 张）：" +
            "root20 造物模型容器按单图联动，多图/缺图宿主 fail closed（宿主 assets_skill_config.ts:525-572）。" +
            "补 bindings.skillConfigs[].graphIds 为 [<20008 图 id>] 后重跑 plan。",
          meta: { kind: "skill-config", id: id, graphIds: graphIds, templateId: 28 },
          rollback: "无（本步未执行）",
        }),
      );
      continue;
    }
    const args = ["gsts", "assets:skill-config", "create", "--id", String(id)];
    if (isNonEmptyString(item.name)) args.push("--name", item.name);
    args.push("--template", template, "--skill-type", skillType);
    if (graphIds.length > 0) args.push("--graph-id", graphIds.join(","));
    args.push("--gil", "{gil}", "--write", "--json");
    steps.push(
      step({
        id: "bindings.skillConfig." + id,
        stage: "bindings",
        title: "技能配置 " + id + "（" + template + "/" + skillType + "）",
        command: args,
        preconditions: [precondition("map.exists", "目标 .gil 可写")],
        readback: [readback(["gsts", "assets:skill-config", "list", "--gil", "{gil}", "--json"], "skillConfigs 含 id=" + id + (graphIds.length ? " 且绑定图 " + graphIds.join(",") : ""))],
        meta: { kind: "skill-config", id: id, graphIds: graphIds },
        rollback: ".gsts/backups 恢复",
        note: templateId === 28
          ? "自定义造物(28)：--graph-id 只允许 1 张 20008 图（root20 造物模型容器单图联动）；绑定后还需在编辑器「造物技能管理」引用技能（记序号）并在「特化配置」选 20007 决策图（计划另有 bindings.creationDecision 说明）"
          : "瞬发模板 body f5 可多值；普通模板事件轨道限 1 个图",
      }),
    );
  }

  for (const item of asArray(bindings.unitStatuses)) {
    const id = Number(item?.id);
    const effects = numberList(item?.effects);
    if (!(id > 0) || effects.length === 0) {
      steps.push(
        step({
          id: "bindings.unitStatus." + (item?.name ?? id ?? "unknown"),
          stage: "bindings",
          title: "单位状态「" + (item?.name ?? "?") + "」",
          supported: false,
          blocking: true,
          reason: "UNIT_STATUS_ID_REQUIRED",
          note: "assets:unit-status create 需要 --id 与至少一个 --effects（效果 id 列表）",
        }),
      );
      continue;
    }
    steps.push(
      step({
        id: "bindings.unitStatus." + id,
        stage: "bindings",
        title: "单位状态 " + id + "（效果 " + effects.join(",") + "）",
        command: [
          "gsts", "assets:unit-status", "create", "--id", String(id),
          "--name", isNonEmptyString(item.name) ? item.name : "单位状态" + id,
          "--effects", effects.join(","), "--gil", "{gil}", "--write", "--json",
        ],
        preconditions: [precondition("map.exists", "目标 .gil 可写")],
        readback: [readback(["gsts", "assets:unit-status", "list", "--gil", "{gil}", "--json"], "unitStatuses 含 id=" + id)],
        meta: { kind: "unit-status", id: id },
        rollback: ".gsts/backups 恢复",
      }),
    );
  }

  for (const item of asArray(bindings.skillVariables)) {
    const id = Number(item?.id);
    if (!(id > 0)) {
      steps.push(
        step({
          id: "bindings.skillVariable.unknown",
          stage: "bindings",
          title: "技能变量「" + (item?.name ?? "?") + "」",
          supported: false,
          blocking: true,
          reason: "SKILL_VARIABLE_ID_REQUIRED",
          note: "assets:skill-variables create --id 必须显式（段起点 1207959553，按创建顺延）",
        }),
      );
      continue;
    }
    const args = ["gsts", "assets:skill-variables", "create", "--id", String(id)];
    if (isNonEmptyString(item.name)) args.push("--name", item.name);
    if (Number(item.count) > 1) args.push("--count", String(Number(item.count)));
    args.push("--gil", "{gil}", "--write", "--json");
    steps.push(
      step({
        id: "bindings.skillVariable." + id,
        stage: "bindings",
        title: "技能变量 " + id + "（" + (item.name ?? "技能变量") + "）",
        command: args,
        preconditions: [precondition("map.exists", "目标 .gil 可写")],
        readback: [readback(["gsts", "assets:skill-variables", "list", "--gil", "{gil}", "--json"], "skillVariables 含 id=" + id)],
        meta: { kind: "skill-variable", id: id },
        rollback: ".gsts/backups 恢复",
      }),
    );
  }

  // 造物状态决策图的「20007 → 复杂造物」绑定没有 CLI 读写面（编辑器 特化配置 独占）。
  // 静默省略 = 用户以为整套都自动化了，实际 f8=0。所以显式出一条非阻断的 EDITOR_ONLY 步骤，
  // 把编辑器 4 项配置和关闭编辑器纪律写在 note 里（宿主 creation-path/README.md §⑦）。
  if (hasCreationChain(blueprint)) {
    steps.push(
      step({
        id: "bindings.creationDecision",
        stage: "bindings",
        title: "造物状态决策图 → 复杂造物（编辑器 4 项配置，套件不自动化）",
        supported: false,
        blocking: false,
        reason: "EDITOR_ONLY",
        note:
          "编辑器 4 项配置（做完必须保存并完全关闭编辑器，编辑器内存会覆盖磁盘写）：" +
          "① 元件库→复杂造物→选小体型模型（带宽=模型：小体型 15~16 次/秒，遗迹守卫 ≈7.5/s）→放出生点附近；" +
          "② 造物技能管理→引用技能（记序号 = executeSkill 参数）→冷却组 0.01s + 勾忽略公共冷却；" +
          "③ 自主逻辑参数→新增 模板_1→初始生效（= switchToSelfExecutionStatus 第三参）；" +
          "④ 特化配置→造物状态决策节点图→选本包 20007 图。" +
          "no CLI read/write surface（20007 绑定只能人工；plan/apply 不写、不假装写）。",
        meta: { kind: "creation-decision", editorOnly: true },
        rollback: "无（编辑器人工步骤）",
      }),
    );
  }

  return steps;
}

export { buildWorldSteps, buildResourceAssetSteps, buildBindingSteps };
