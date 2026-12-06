// scripts/qianxing-ledger.mjs — 能力账本生成器（确定性、零依赖）
//
// 为什么存在（docs/VERIFICATION-REFLECTION.md §4.1）：
//   272 条能力/23 个 assets 命令的"已支持"长期只是宣称；覆盖率算不出来。
//   本脚本把知识库（capabilities.json）+ 真机证据登记（ledger-evidence.json）+
//   命令目录（command-catalog.json，可选）合成一份可核对的账本：
//   每条能力一行 {id, name, category, tier, status, evidence[], lastVerifiedAt}。
//
// 口径：
//   - 没有证据登记的能力一律 documented（只有文档宣称，覆盖率不算它）；
//   - tier：T0 只读 / T1 临时图写+回读 / T2 行为（进游戏可见）/ T3 玩家可玩通；
//   - status：documented < read-verified < write-verified < behavior-verified < user-verified；
//   - 证据引用必须能在 evidence[] 里找到 id，且 path 存在（生成时校验，缺一条即失败）。
//
// 用法：node scripts/qianxing-ledger.mjs [--out qianxing/knowledge/capability-ledger.json] [--json]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const LEDGER_SCHEMA_VERSION = 1;
export const LEDGER_KIND = "qianxing-capability-ledger";
export const STATUS_ORDER = ["documented", "read-verified", "write-verified", "behavior-verified", "user-verified"];
export const TIER_ORDER = ["T0", "T1", "T2", "T3"];
// 吸收矩阵口径（qianxing/knowledge/host-migration.json）：kind/status 固定集合，统计顺序稳定。
export const ABSORPTION_KINDS = ["skill", "tool", "tool-dir", "knowledge"];
export const ABSORPTION_STATUSES = ["absorbed", "adapted", "covered-by-L0", "host-only", "out"];

export const LEGEND = {
  tier: {
    T0: "只读：命令可执行、输出可解析（不写盘）",
    T1: "临时图写：真机写入后回读断言通过（可丢弃地图）",
    T2: "行为：进游戏/日志/截图能看到该能力生效",
    T3: "玩家：真人可玩通并给出 playerScore",
  },
  status: {
    documented: "只有文档宣称，无真机证据",
    "read-verified": "T0：只读读数与文档一致",
    "write-verified": "T1：写入后可回读",
    "behavior-verified": "T2：行为可见",
    "user-verified": "T3：玩家可玩通",
  },
};

function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

export function loadInputs(root) {
  const knowledge = path.join(root, "qianxing", "knowledge");
  const capabilities = readJson(path.join(knowledge, "capabilities.json"));
  const ledgerEvidence = readJson(path.join(knowledge, "ledger-evidence.json"));
  const catalogPath = path.join(knowledge, "command-catalog.json");
  const catalog = existsSync(catalogPath) ? readJson(catalogPath) : null;
  const host = readJson(path.join(knowledge, "host-capabilities.json"));
  const migrationPath = path.join(knowledge, "host-migration.json");
  const migration = existsSync(migrationPath) ? readJson(migrationPath) : null;
  return { knowledge, capabilities, ledgerEvidence, catalog, host, migration };
}

/**
 * 从迁移矩阵生成吸收汇总（确定性：按固定 kind/status 顺序 + 排序后的缺失 id；无时间戳）。
 * 只对 absorbed/adapted 要求证据可解析（路径存在）；out/host-only 必须有具体 reason。
 */
export function summarizeAbsorption(migration, root = process.cwd()) {
  if (!migration || !Array.isArray(migration.entries)) return null;
  const byKind = Object.fromEntries(ABSORPTION_KINDS.map((kind) => [kind, 0]));
  const byStatus = Object.fromEntries(ABSORPTION_STATUSES.map((status) => [status, 0]));
  const evidenceMissing = [];
  const reasonMissing = [];
  for (const entry of migration.entries) {
    byKind[entry.kind] = (byKind[entry.kind] ?? 0) + 1;
    byStatus[entry.status] = (byStatus[entry.status] ?? 0) + 1;
    if (entry.status === "out" || entry.status === "host-only") {
      if (typeof entry.reason !== "string" || entry.reason.trim().length < 12) reasonMissing.push(entry.id);
    }
    if (entry.status === "absorbed" || entry.status === "adapted") {
      const refs = Array.isArray(entry.evidence) ? entry.evidence : [];
      const resolvable = refs.some((ref) => existsSync(path.resolve(root, String(ref).split(" ")[0])));
      if (!resolvable) evidenceMissing.push(entry.id);
    }
  }
  evidenceMissing.sort();
  reasonMissing.sort();
  return {
    source: "qianxing/knowledge/host-migration.json",
    hostCommit: migration.hostCommit ?? null,
    hostRepoHead: migration.hostRepoHead ?? null,
    total: migration.entries.length,
    byKind,
    byStatus,
    evidenceMissing,
    reasonMissing,
    vendoredTools: migration.entries.filter((entry) => entry.kind === "tool" && entry.status === "absorbed").map((entry) => entry.name).sort(),
    knowledgeTopics: migration.entries.filter((entry) => entry.kind === "knowledge").map((entry) => entry.name).sort(),
  };
}

/** 生成账本（纯函数；不写盘，便于测试）。 */
export function buildLedger(inputs, options = {}) {
  const { capabilities, ledgerEvidence, catalog, host, migration } = inputs;
  const rows = Array.isArray(capabilities.entries) ? capabilities.entries : [];
  const evidenceById = new Map((ledgerEvidence.evidence || []).map((item) => [item.id, item]));
  const verifiedById = new Map((ledgerEvidence.capabilities || []).map((item) => [item.id, item]));
  const problems = [];

  for (const entry of ledgerEvidence.capabilities || []) {
    const doc = rows.find((row) => row.id === entry.id);
    if (!doc) problems.push("证据登记指向不存在的能力：" + entry.id);
    for (const ref of entry.evidence || []) {
      if (!evidenceById.has(ref)) problems.push("证据引用未定义：" + ref + "（能力 " + entry.id + "）");
    }
    if (!TIER_ORDER.includes(entry.tier)) problems.push("tier 非法：" + entry.tier + "（能力 " + entry.id + "）");
    if (!STATUS_ORDER.includes(entry.status)) problems.push("status 非法：" + entry.status + "（能力 " + entry.id + "）");
    const ev = (entry.evidence || []).map((ref) => evidenceById.get(ref)).filter(Boolean);
    for (const item of ev) {
      if (item.path && !existsSync(path.resolve(options.root ?? process.cwd(), item.path))) {
        problems.push("证据文件不存在：" + item.path + "（能力 " + entry.id + "）");
      }
    }
  }

  const seenIds = new Set();
  const ledgerRows = rows
    .map((doc) => {
      const duplicate = seenIds.has(doc.id);
      seenIds.add(doc.id);
      const mark = duplicate ? null : verifiedById.get(doc.id) || null;
      const evidence = mark ? (mark.evidence || []).map((ref) => evidenceById.get(ref)).filter(Boolean) : [];
      return {
        id: doc.id,
        name: doc.name || "",
        category: doc.category || "",
        claim: doc.summary || "",
        tier: mark ? mark.tier : null,
        status: mark ? mark.status : "documented",
        lastVerifiedAt: evidence.length > 0 ? evidence.map((item) => item.at).sort().slice(-1)[0] : null,
        evidence: evidence.map((item) => ({ id: item.id, tier: item.tier, path: item.path, reading: item.reading, reproducible: Boolean(item.reproducible) })),
        note: mark ? mark.note || "" : "",
        duplicateOf: duplicate ? doc.id : null,
      };
    })
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  // 覆盖率按唯一文档 id 算：知识库里有 24 个 id 跨分类重复（272 条记录 / 237 个唯一能力）。
  const primaryRows = ledgerRows.filter((row) => !row.duplicateOf);
  const byStatus = {};
  for (const status of STATUS_ORDER) byStatus[status] = primaryRows.filter((row) => row.status === status).length;
  const byTier = {};
  for (const tier of TIER_ORDER) byTier[tier] = primaryRows.filter((row) => row.tier === tier).length;
  const realVerified = primaryRows.filter((row) => row.status !== "documented").length;

  const commands = catalog && Array.isArray(catalog.commands) ? catalog.commands : [];
  const m8 = (status) => commands.filter((command) => command.m8 && command.m8.status === status).length;
  const commandCoverage = commands.length
    ? {
        total: commands.length,
        connected: commands.filter((command) => command.connected).length,
        notConnected: commands.filter((command) => !command.connected).length,
        m8Integrated: m8("integrated"),
        m8Conditional: m8("conditional"),
        m8Deferred: m8("deferred"),
        t1Verified: commands.filter((command) => command.m8 && command.m8.l1 === "pass").length,
        t1Partial: commands.filter((command) => command.m8 && command.m8.l1 === "partial").length,
        byBatch: commands.reduce((acc, command) => {
          acc[command.batch || "none"] = (acc[command.batch || "none"] || 0) + 1;
          return acc;
        }, {}),
      }
    : { total: host?.host?.assetsCommandCount ?? 23, connected: null, notConnected: null, note: "command-catalog.json 缺失：命令覆盖率未合并" };

  return {
    schemaVersion: LEDGER_SCHEMA_VERSION,
    kind: LEDGER_KIND,
    generatedBy: "scripts/qianxing-ledger.mjs",
    hostCommit: host?.host?.commit ?? capabilities.hostCommit ?? null,
    legend: LEGEND,
    summary: {
      total: ledgerRows.length,
      uniqueCapabilities: primaryRows.length,
      duplicateRows: ledgerRows.length - primaryRows.length,
      realVerified,
      documentedOnly: byStatus.documented,
      capabilityCoveragePct: primaryRows.length ? Number(((realVerified / primaryRows.length) * 100).toFixed(1)) : 0,
      byStatus,
      byTier,
      reproducibleEvidence: (ledgerEvidence.evidence || []).filter((item) => item.reproducible).length,
      evidenceRecords: (ledgerEvidence.evidence || []).length,
      commandCoverage,
    },
    absorption: summarizeAbsorption(migration, options.root ?? process.cwd()),
    evidence: ledgerEvidence.evidence || [],
    capabilities: ledgerRows,
    problems,
  };
}

function main(argv) {
  const root = process.cwd();
  let out = path.join(root, "qianxing", "knowledge", "capability-ledger.json");
  let json = false;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--out") out = path.resolve(argv[++i]);
    else if (argv[i] === "--json") json = true;
  }
  const inputs = loadInputs(root);
  const ledger = buildLedger(inputs, { root });
  if (ledger.problems.length > 0) {
    console.error("账本校验失败：\n  " + ledger.problems.join("\n  "));
    process.exitCode = 1;
    return;
  }
  writeFileSync(out, JSON.stringify(ledger, null, 2) + "\n");
  if (json) {
    console.log(JSON.stringify(ledger.summary, null, 2));
  } else {
    const s = ledger.summary;
    console.log("能力账本 · " + s.total + " 条记录 / " + s.uniqueCapabilities + " 个唯一能力 · 真机验证 " + s.realVerified + " 个（" + s.capabilityCoveragePct + "%）");
    console.log("  T0 只读 " + s.byTier.T0 + " · T1 写入 " + s.byTier.T1 + " · T2 行为 " + s.byTier.T2 + " · T3 玩家 " + s.byTier.T3 + " · 仅文档 " + s.documentedOnly);
    const c = s.commandCoverage;
    console.log(
      "  assets 命令：" +
        (c.connected === null
          ? "目录缺失"
          : c.connected + "/" + c.total + " 原有接入 · 17 清单中 M8 integrated " + c.m8Integrated + " / conditional " + c.m8Conditional + " / deferred " + c.m8Deferred + " · T1 通过 " + c.t1Verified + "（partial " + c.t1Partial + "）"),
    );
    console.log("  证据记录 " + s.evidenceRecords + " 条（可重跑 " + s.reproducibleEvidence + " 条）");
    if (ledger.absorption) {
      const a = ledger.absorption;
      console.log(
        "  吸收矩阵 " + a.total + " 条（skill " + a.byKind.skill + " / tool " + a.byKind.tool + " / tool-dir " + a.byKind["tool-dir"] + " / knowledge " + a.byKind.knowledge + "）· absorbed " + a.byStatus.absorbed + " / adapted " + a.byStatus.adapted + " / covered-by-L0 " + a.byStatus["covered-by-L0"] + " / host-only " + a.byStatus["host-only"] + " / out " + a.byStatus.out + " · 缺失证据 " + a.evidenceMissing.length,
      );
    }
    console.log("  输出：" + path.relative(root, out));
  }
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) main(process.argv.slice(2));
