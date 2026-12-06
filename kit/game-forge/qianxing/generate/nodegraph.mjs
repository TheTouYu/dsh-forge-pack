// qianxing/generate/nodegraph.mjs — 节点图逻辑规格（人读 DSL）→ project.mjs 的 TS 映射
//
// 节点图本身由 xgenshin-ts 编译注入（.gia/.gil），本模块只生成可读逻辑规格与 TS 映射计划：
// - nodegraph/<id>.dsl.md：节点/连线/变量/挂载/校验（可 diff）
// - nodegraph/logic-plan.json：给 project.mjs 生成 host-project/src/game.ts 用的中间契约
// 节点知识来源：qianxing/knowledge/nodes.json（存在则校验 identifier；缺失容忍）。
import {
  FENCE,
  asObject,
  asString,
  ensureArray,
  mdTable,
  sanitizeId,
} from "./util.mjs";

export const NODEGRAPH_DOC = { entry: "mh29wpicgvh0", host: "xgenshin-ts" };

function graphSlug(graph, index) {
  return sanitizeId(graph.id ?? graph.name, "graph-" + (index + 1));
}

function graphMount(graph) {
  const host = asObject(graph.host);
  if (host.mount) return asString(host.mount);
  const parts = [];
  if (host.entityRef) parts.push("实体 " + host.entityRef);
  if (host.unitStateRef) parts.push("单位状态 " + host.unitStateRef);
  if (host.skillRef) parts.push("技能 " + host.skillRef);
  if (host.classRef) parts.push("职业 " + host.classRef);
  return parts.length > 0 ? parts.join(" / ") : "待挂载（实体节点图挂实体；单位状态/技能节点图挂对应资源）";
}

function variableRows(graph) {
  return ensureArray(graph.variables).map((variable) => [
    asString(variable.name),
    asString(variable.type),
    variable.value === undefined ? "-" : JSON.stringify(variable.value),
    variable.exposed ? "是" : "否",
  ]);
}

function nodeRows(graph) {
  return ensureArray(graph.nodes).map((node, index) => [
    index + 1,
    asString(node.key),
    asString(node.identifier),
    node.id === undefined ? "-" : String(node.id),
    asString(node.constraints, "-"),
    node.position ? node.position.x + "," + node.position.y : "-",
  ]);
}

function connectionLines(graph) {
  const lines = [];
  const flow = [];
  const data = [];
  for (const connection of ensureArray(graph.connections)) {
    const from = asString(asObject(connection.from).node) + "[" + asString(asObject(connection.from).pin, "?") + "]";
    const to = asString(asObject(connection.to).node) + "[" + asString(asObject(connection.to).pin, "?") + "]";
    if (asString(connection.kind) === "data") data.push(from + " --data--> " + to);
    else flow.push(from + " --flow--> " + to);
  }
  lines.push("### flow 连线");
  lines.push("");
  if (flow.length === 0) lines.push("- （无）");
  else for (const item of flow) lines.push("- " + item);
  lines.push("");
  lines.push("### data 连线");
  lines.push("");
  if (data.length === 0) lines.push("- （无）");
  else for (const item of data) lines.push("- " + item);
  return lines;
}

function renderFlowTree(graph) {
  const nodes = ensureArray(graph.nodes);
  const nodeKeys = new Set(nodes.map((node) => asString(node.key)));
  const incoming = new Set();
  const adjacency = new Map();
  for (const connection of ensureArray(graph.connections)) {
    if (asString(connection.kind) === "data") continue;
    const from = asString(asObject(connection.from).node);
    const to = asString(asObject(connection.to).node);
    incoming.add(to);
    if (!adjacency.has(from)) adjacency.set(from, []);
    adjacency.get(from).push(to);
  }
  const roots = nodes.map((node) => asString(node.key)).filter((key) => nodeKeys.has(key) && !incoming.has(key));
  if (roots.length === 0) return ["（连线成环或缺少入口节点；请对照 flow 连线表）"];
  const lines = [];
  const visited = new Set();
  function walk(key, depth, prefix) {
    if (visited.has(key) && depth > 0) {
      lines.push(prefix + "（已访问节点，可能存在循环：" + key + "）");
      return;
    }
    visited.add(key);
    lines.push(prefix + key);
    const children = adjacency.get(key) || [];
    for (const child of children) walk(child, depth + 1, prefix + "  ");
  }
  for (const root of roots) walk(root, 0, "");
  return lines;
}

function validateNodes(graph, knowledgeNodes, ctx) {
  const unknown = [];
  if (!knowledgeNodes) return unknown;
  for (const node of ensureArray(graph.nodes)) {
    const identifier = asString(node.identifier);
    if (identifier && !knowledgeNodes.has(identifier)) unknown.push(identifier);
  }
  if (unknown.length > 0 && ctx) {
    ctx.warn("节点图 " + asString(graph.id) + " 含 knowledge/nodes.json 未收录的 identifier：" + unknown.slice(0, 8).join(", ") + (unknown.length > 8 ? " …" : ""));
  }
  return unknown;
}

export function nodeGraphDsl(blueprint, graph, index, options = {}) {
  const knowledgeNodes = options.knowledgeNodes || null;
  const ctx = options.ctx || null;
  const lines = [];
  lines.push("# 节点图逻辑规格：" + asString(graph.name, asString(graph.id)));
  lines.push("");
  lines.push("> 由 GameForge qianxing 生成（qianxing/generate/nodegraph.mjs）；节点图编译注入由宿主工具链 xgenshin-ts 承担。");
  lines.push("> 官方入口：https://act.mihoyo.com/ys/ugc/tutorial/detail/" + NODEGRAPH_DOC.entry);
  lines.push("");
  lines.push(mdTable(["项", "值"], [
    ["id", asString(graph.id)],
    ["名称", asString(graph.name)],
    ["类型", asString(graph.kind)],
    ["端", asString(graph.side, "server")],
    ["挂载", graphMount(graph)],
    ["逻辑模板", asString(graph.templateRef, "-")],
    ["节点数", ensureArray(graph.nodes).length],
    ["连线数", ensureArray(graph.connections).length],
    ["DSL 文件", "nodegraph/" + graphSlug(graph, index) + ".dsl.md"],
  ]));
  lines.push("");
  const variables = variableRows(graph);
  lines.push("## 变量");
  lines.push("");
  if (variables.length === 0) lines.push("- （无节点图变量）");
  else lines.push(mdTable(["变量名", "类型", "默认值", "对外暴露"], variables));
  lines.push("");
  const nodes = nodeRows(graph);
  lines.push("## 节点");
  lines.push("");
  if (nodes.length === 0) lines.push("- （空图：由宿主编译/编辑器侧补齐节点）");
  else lines.push(mdTable(["#", "key", "identifier", "id", "约束", "位置"], nodes));
  lines.push("");
  lines.push("## 连线");
  lines.push("");
  for (const line of connectionLines(graph)) lines.push(line);
  lines.push("");
  lines.push("## 执行流（自动推导）");
  lines.push("");
  lines.push(FENCE + "text");
  for (const line of renderFlowTree(graph)) lines.push(line);
  lines.push(FENCE);
  lines.push("");
  lines.push("## 引脚值");
  lines.push("");
  const pins = ensureArray(graph.nodes).filter((node) => node.pinValues && Object.keys(node.pinValues).length > 0);
  if (pins.length === 0) lines.push("- （无固定引脚值）");
  for (const node of pins) {
    lines.push("### " + asString(node.key));
    lines.push("");
    lines.push(mdTable(["pin", "value"], Object.keys(node.pinValues).map((pin) => [pin, JSON.stringify(node.pinValues[pin])])));
    lines.push("");
  }
  const unknown = validateNodes(graph, knowledgeNodes, ctx);
  lines.push("## 知识校验");
  lines.push("");
  if (!knowledgeNodes) lines.push("- knowledge/nodes.json 缺失：跳过 identifier 校验（缺失容忍）");
  else if (unknown.length === 0) lines.push("- 全部节点 identifier 已在 qianxing/knowledge/nodes.json 命中");
  else lines.push("- 未命中 identifier（需人工核对或等宿主 definitions 更新）：" + unknown.join(", "));
  lines.push("");
  lines.push("## TS 映射（供 host-project）");
  lines.push("");
  lines.push("- 服务端图：project.mjs 生成 g.server({ id, variables }) 骨架到 host-project/src/game.ts");
  lines.push("- 客户端图：由宿主/编辑器侧处理；客户端逻辑优先用本包 lua/*.lua（7.1 客户端脚本）");
  lines.push("- 编译注入：node <host>/bin/gsts.mjs -c host-project/gsts.config.ts（宿主编译后按手册挂载/注入）");
  lines.push("");
  return lines.join("\n");
}

export function buildLogicPlan(blueprint) {
  const blue = asObject(blueprint);
  const graphs = ensureArray(blue.nodeGraphs).map((graph, index) => {
    const slug = graphSlug(graph, index);
    const side = asString(graph.side, "server");
    const host = asObject(graph.host);
    const declaredId = Number(asObject(graph).numericId);
    const numericId = Number.isSafeInteger(declaredId) && declaredId > 0
      ? declaredId
      : /^\d+$/.test(asString(graph.id))
        ? Number(graph.id)
        : null;
    return {
      id: asString(graph.id),
      slug,
      name: asString(graph.name),
      kind: asString(graph.kind),
      side,
      templateRef: asString(graph.templateRef) || null,
      host,
      mount: graphMount(graph),
      dslFile: "nodegraph/" + slug + ".dsl.md",
      numericId,
      tsSymbol: sanitizeId(asString(graph.id), "graph" + (index + 1)).replace(/-/g, "_"),
      variables: ensureArray(graph.variables).map((variable) => ({
        name: asString(variable.name),
        type: asString(variable.type),
        value: variable.value === undefined ? null : variable.value,
        exposed: Boolean(variable.exposed),
      })),
      nodeCount: ensureArray(graph.nodes).length,
      connectionCount: ensureArray(graph.connections).length,
    };
  });
  return {
    schemaVersion: 1,
    generatedBy: "qianxing/generate/nodegraph.mjs",
    game: { id: asString(asObject(blue.game).id), name: asString(asObject(blue.game).name) },
    graphs,
    counts: {
      graphs: graphs.length,
      server: graphs.filter((graph) => graph.side === "server").length,
      client: graphs.filter((graph) => graph.side === "client").length,
      nodes: graphs.reduce((sum, graph) => sum + graph.nodeCount, 0),
      connections: graphs.reduce((sum, graph) => sum + graph.connectionCount, 0),
    },
  };
}

function logicPlanMarkdown(plan) {
  const lines = [];
  lines.push("# 节点图 → 宿主工程映射");
  lines.push("");
  lines.push("由 qianxing/generate/nodegraph.mjs 生成；TS 骨架见 host-project/src/game.ts。");
  lines.push("");
  lines.push(mdTable(
    ["图 id", "名称", "类型", "端", "挂载", "节点/连线", "DSL", "TS 符号"],
    plan.graphs.map((graph) => [
      graph.id,
      graph.name,
      graph.kind,
      graph.side,
      graph.mount,
      graph.nodeCount + "/" + graph.connectionCount,
      graph.dslFile,
      graph.side === "server" ? graph.tsSymbol : "-（客户端图由宿主/编辑器处理）",
    ])
  ));
  lines.push("");
  lines.push("## 待办");
  lines.push("");
  for (const graph of plan.graphs) {
    if (graph.nodeCount === 0) lines.push("- 图 " + graph.id + " 为空：在宿主编译前补齐节点（参考 DSL）。");
    if (graph.side === "server") lines.push("- 图 " + graph.id + "：按 DSL 执行流把事件节点改写为 g.server(...).on(...) 处理函数。");
    else lines.push("- 图 " + graph.id + "：客户端图不在 TS 骨架内，优先映射到 lua/*.lua 或按宿主客户端图流程处理。");
  }
  lines.push("");
  return lines.join("\n");
}

export function generateNodeGraphs(blueprint, outDir, ctx) {
  const blue = asObject(blueprint);
  const knowledgeNodes = ctx.knowledge && ctx.knowledge.data && ctx.knowledge.data.nodes
    ? new Set(ensureArray(ctx.knowledge.data.nodes.nodes).map((node) => asString(node.identifier)).filter(Boolean))
    : null;
  const files = [];
  const plan = buildLogicPlan(blue);
  ensureArray(blue.nodeGraphs).forEach((graph, index) => {
    const slug = graphSlug(graph, index);
    files.push(ctx.write("nodegraph/" + slug + ".dsl.md", nodeGraphDsl(blue, graph, index, { knowledgeNodes, ctx })));
  });
  files.push(ctx.writeJson("nodegraph/logic-plan.json", plan));
  files.push(ctx.write("nodegraph/README.md", logicPlanMarkdown(plan)));
  ctx.models.nodegraph = { logicPlan: plan, knowledgeNodesPresent: Boolean(knowledgeNodes) };
  return { files, warnings: [], logicPlan: plan };
}
