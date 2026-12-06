#!/usr/bin/env node
// qianxing/lua/tests/api-report.mjs — [qax-test] 日志 → api-report.json/md。
//
// 契约：API-TEST-CONTRACT.md §3 / §7 / §9.3。
// 输入：coverage.json（矩阵成员）+ f23 提取文本（.jsonl 或 .txt，含 [qax-test] 行）。
// 输出：api-report.json + api-report.md。
//
// 关键口径：
//   * 一个 case 只认首条结果，重复结果记 warn；
//   * 未出现 case = coverage-gap，不是 skip；
//   * 只有「矩阵成员已出现且 pass=1」算覆盖，不拿总数冒充；
//   * 能力缺口汇总 missing/partial 被哪些 case 引用（§7.6）。

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

const CASE_RE = /^\[qax-test\] case=(\S+) (pass=1|pass=0|skip=1)(.*)$/;
const SUMMARY_RE = /^\[qax-test\] summary total=(\d+) pass=(\d+) fail=(\d+) skip=(\d+)(?: suite=(\S+))?/;
const PHASE_RE = /^\[qax-test\] phase=(\w+) ready(?: suite=(\S+))?(?: showCursor=(\w+))?/;

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    if (key === "help" || key === "quiet" || key === "strict") {
      out[key] = true;
      continue;
    }
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) throw new Error("option --" + key + " needs a value");
    out[key] = next;
    i += 1;
  }
  return out;
}

function sha256(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function readJson(file, label) {
  const text = fs.readFileSync(file, "utf8");
  try {
    return { text, data: JSON.parse(text) };
  } catch (error) {
    throw new Error(label + " 不是合法 JSON: " + file + " (" + error.message + ")");
  }
}

function walkStrings(value, out) {
  if (typeof value === "string") {
    out.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) walkStrings(item, out);
    return;
  }
  if (value && typeof value === "object") {
    for (const item of Object.values(value)) walkStrings(item, out);
  }
}

function extractQaxLines(text) {
  const lines = [];
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.includes("[qax-test]")) continue;
    const trimmed = raw.trim();
    if (trimmed.startsWith("{")) {
      try {
        const parsed = JSON.parse(trimmed);
        const strings = [];
        walkStrings(parsed, strings);
        const found = strings.filter((item) => item.includes("[qax-test]"));
        if (found.length > 0) {
          for (const item of found) lines.push(item.slice(item.indexOf("[qax-test]")));
          continue;
        }
      } catch {}
    }
    lines.push(trimmed.slice(trimmed.indexOf("[qax-test]")));
  }
  return lines;
}

function parseCaseLine(line) {
  const match = CASE_RE.exec(line);
  if (!match) return null;
  const rest = match[3] || "";
  const expect = /expect=(\S*)/.exec(rest);
  const actual = /actual=(\S*)/.exec(rest);
  const err = /err=(.*)$/.exec(rest);
  const reason = /reason=(\S*)/.exec(rest);
  return {
    id: match[1],
    status: match[2] === "pass=1" ? "pass" : match[2] === "pass=0" ? "fail" : "skip",
    expect: expect ? expect[1] : "",
    actual: actual ? actual[1] : "",
    err: err ? err[1].trim() : "",
    reason: reason ? reason[1] : "",
    raw: line,
  };
}

function loadCoverage(file, warnings) {
  if (!file || !fs.existsSync(file)) {
    warnings.push("coverage 缺失: " + (file || "(none)") + " → 只报告日志 case，不做矩阵缺口");
    return { cases: [], byId: new Map(), path: null, sha: null, counts: null };
  }
  const read = readJson(file, "api-coverage.json");
  const cases = Array.isArray(read.data) ? read.data : read.data.cases || [];
  if (!Array.isArray(cases)) throw new Error("coverage 没有 cases 数组");
  const byId = new Map();
  for (const item of cases) if (item && item.id) byId.set(item.id, item);
  return { cases, byId, path: file, sha: sha256(read.text), counts: read.data.counts || null };
}

function loadCaps(file, warnings) {
  if (!file || !fs.existsSync(file)) {
    warnings.push("api-capabilities.json 缺失 → 能力缺口不可用");
    return [];
  }
  const read = readJson(file, "api-capabilities.json");
  const entries = Array.isArray(read.data) ? read.data : read.data.capabilities;
  if (!Array.isArray(entries)) throw new Error("capabilities 没有数组");
  return entries.map((item) => ({ ...item, status: item.status || "unverified" }));
}

function groupCounts(items, selector) {
  const out = {};
  for (const item of items) {
    const key = selector(item) || "unknown";
    if (!out[key]) out[key] = { total: 0, pass: 0, fail: 0, skip: 0, gap: 0 };
    out[key].total += 1;
    if (item.__status === "pass") out[key].pass += 1;
    else if (item.__status === "fail") out[key].fail += 1;
    else if (item.__status === "skip") out[key].skip += 1;
    else out[key].gap += 1;
  }
  return out;
}

function mdTable(rows, header) {
  const lines = ["| " + header.join(" | ") + " |", "|" + header.map(() => "---").join("|") + "|"];
  for (const row of rows) lines.push("| " + row.join(" | ") + " |");
  return lines;
}

function writeReport(outBase, report) {
  fs.mkdirSync(path.dirname(outBase), { recursive: true });
  const jsonFile = outBase + ".json";
  const mdFile = outBase + ".md";
  fs.writeFileSync(jsonFile, JSON.stringify(report, null, 2) + "\n", "utf8");

  const lines = [];
  lines.push("# QAX 官方 API 测试报告");
  lines.push("");
  lines.push("## 1. 运行信息");
  lines.push("");
  lines.push("- 文本来源：" + (report.source.text || "(none)") + (report.source.textSha ? " sha256=" + report.source.textSha : ""));
  lines.push("- .gia：" + (report.source.gia || "(未提供)"));
  lines.push("- 地图 id：" + (report.source.mapId || "(未提供)"));
  lines.push("- 脚本 sha：" + (report.source.scriptSha || "(未提供)"));
  lines.push("- coverage：" + (report.coverage.path || "(缺失)") + (report.coverage.sha ? " sha256=" + report.coverage.sha : ""));
  lines.push("- 生成时间：" + report.generatedAt);
  lines.push("");
  lines.push("## 2. 总表");
  lines.push("");
  lines.push("- 矩阵 case：" + report.summary.coverageTotal + "；本次出现：" + report.summary.runCases + "；覆盖缺口：" + report.summary.gapCount);
  lines.push("- 日志结果：pass=" + report.counts.pass + " fail=" + report.counts.fail + " skip=" + report.counts.skip + "（total=" + report.counts.total + "）");
  lines.push("- **矩阵成员已出现且 pass=1**：" + report.summary.covered + " / " + report.summary.coverageTotal + " (" + report.summary.coverageRate + "%)");
  if (report.summaries.length > 0) {
    lines.push("- summary：" + report.summaries.map((item) => (item.suite ? item.suite + ":" : "") + "total=" + item.total + " pass=" + item.pass + " fail=" + item.fail + " skip=" + item.skip).join(" · "));
  }
  const groupRows = [];
  for (const [name, value] of Object.entries(report.groups.byTier)) groupRows.push(["tier " + name, value.total, value.pass, value.fail, value.skip, value.gap]);
  for (const [name, value] of Object.entries(report.groups.byKind)) groupRows.push(["kind " + name, value.total, value.pass, value.fail, value.skip, value.gap]);
  for (const [name, value] of Object.entries(report.groups.byOwner)) groupRows.push(["owner " + name, value.total, value.pass, value.fail, value.skip, value.gap]);
  if (groupRows.length > 0) {
    lines.push("");
    lines.push(...mdTable(groupRows, ["分组", "总数", "pass", "fail", "skip", "gap"]));
  }
  lines.push("");
  lines.push("## 3. FAIL 明细");
  lines.push("");
  if (report.failures.length === 0) lines.push("（无）");
  else lines.push(...mdTable(report.failures.map((item) => [item.id, item.expect || "-", item.actual || "-", item.err || "-", item.rec || "-"]), ["id", "expect", "actual", "err", "rec"]));
  lines.push("");
  lines.push("## 4. SKIP 明细");
  lines.push("");
  if (report.skips.length === 0) lines.push("（无）");
  else lines.push(...mdTable(report.skips.map((item) => [item.id, item.reason || "-"]), ["id", "reason"]));
  lines.push("");
  lines.push("## 5. 覆盖缺口（矩阵有 case 但本次未出现）");
  lines.push("");
  if (report.coverageGaps.length === 0) lines.push("（无）");
  else lines.push(...mdTable(report.coverageGaps.slice(0, 200).map((item) => [item.id, item.kind || "-", item.tier || "-", item.owner || "-"]), ["id", "kind", "tier", "owner"]));
  if (report.coverageGaps.length > 200) lines.push("- 另有 " + (report.coverageGaps.length - 200) + " 条见 report.json");
  lines.push("");
  lines.push("## 6. 能力缺口汇总");
  lines.push("");
  if (report.capabilityGaps.length === 0) lines.push("（无 missing/partial 能力被引用）");
  else {
    lines.push(...mdTable(report.capabilityGaps.map((item) => [item.id, item.status, item.neededByCount, item.coveredByCases, item.runCount, item.pass, item.fail, item.skip]), ["能力", "status", "台账 neededBy", "矩阵引用", "本次出现", "pass", "fail", "skip"]));
  }
  lines.push("");
  lines.push("## 7. 口径");
  lines.push("");
  lines.push("- 只有「矩阵成员已出现且 pass=1」算覆盖；未出现是 coverage-gap，不是 skip，也不拿总数冒充。");
  lines.push("- 模拟器结果只证明脚本自洽；真机结论必须来自 .gia 的 f23 日志。");
  lines.push("");
  fs.writeFileSync(mdFile, lines.join("\n"), "utf8");
  return { jsonFile, mdFile };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log("usage: node api-report.mjs --coverage f --text f [--caps f] [--out base] [--gia f] [--map-id id] [--script-sha sha] [--strict]");
    return 0;
  }
  const warnings = [];
  if (!args.text || !fs.existsSync(path.resolve(args.text))) throw new Error("--text 不存在: " + (args.text || "(missing)"));
  const textFile = path.resolve(args.text);
  const textRead = fs.readFileSync(textFile, "utf8");
  const coverage = loadCoverage(args.coverage ? path.resolve(args.coverage) : path.join(HERE, "api-coverage.json"), warnings);
  const caps = loadCaps(args.caps ? path.resolve(args.caps) : path.join(HERE, "api-capabilities.json"), warnings);
  const outBase = path.resolve(args.out || "api-report");

  const lines = extractQaxLines(textRead);
  const cases = [];
  const seen = new Set();
  const duplicates = [];
  const summaries = [];
  const phases = [];
  let notes = 0;
  for (const line of lines) {
    const node = parseCaseLine(line);
    if (node) {
      if (seen.has(node.id)) duplicates.push({ id: node.id, raw: line });
      else {
        seen.add(node.id);
        cases.push(node);
      }
      continue;
    }
    const summary = SUMMARY_RE.exec(line);
    if (summary) {
      summaries.push({ suite: summary[5] || "", total: Number(summary[1]), pass: Number(summary[2]), fail: Number(summary[3]), skip: Number(summary[4]), raw: line });
      continue;
    }
    const phase = PHASE_RE.exec(line);
    if (phase) {
      phases.push({ phase: phase[1], suite: phase[2] || "", showCursor: phase[3] || "", raw: line });
      continue;
    }
    if (line.includes("note case=")) notes += 1;
  }

  const byId = new Map(cases.map((item) => [item.id, item]));
  const coverageGaps = [];
  const matrixRows = [];
  for (const item of coverage.cases) {
    const run = byId.get(item.id);
    const row = { ...item, __status: run ? run.status : "gap", __run: run || null };
    matrixRows.push(row);
    if (!run) coverageGaps.push({ id: item.id, kind: item.kind, tier: item.tier, owner: item.owner, expect: item.expect });
  }
  const unknownRunIds = cases.filter((item) => !coverage.byId.has(item.id)).map((item) => item.id);
  const failures = cases.filter((item) => item.status === "fail").map((item) => ({ ...item, rec: "" }));
  const skips = cases.filter((item) => item.status === "skip");
  const counts = {
    total: cases.length,
    pass: cases.filter((item) => item.status === "pass").length,
    fail: failures.length,
    skip: skips.length,
  };
  const covered = matrixRows.filter((item) => item.__status === "pass").length;
  const groups = {
    byTier: groupCounts(matrixRows, (item) => item.tier),
    byKind: groupCounts(matrixRows, (item) => item.kind),
    byOwner: groupCounts(matrixRows, (item) => item.owner),
  };
  const capabilityGaps = caps
    .filter((cap) => cap.status === "missing" || cap.status === "partial")
    .map((cap) => {
      const referenced = coverage.cases.filter((item) => Array.isArray(item.pre) && item.pre.includes(cap.id));
      const runs = referenced.map((item) => byId.get(item.id)).filter(Boolean);
      return {
        id: cap.id,
        title: cap.title,
        status: cap.status,
        neededByCount: Array.isArray(cap.neededBy) ? cap.neededBy.length : 0,
        coveredByCases: referenced.length,
        runCount: runs.length,
        pass: runs.filter((item) => item.status === "pass").length,
        fail: runs.filter((item) => item.status === "fail").length,
        skip: runs.filter((item) => item.status === "skip").length,
        sampleIds: referenced.slice(0, 12).map((item) => item.id),
      };
    })
    .filter((item) => item.coveredByCases > 0 || item.neededByCount > 0)
    .sort((a, b) => b.coveredByCases - a.coveredByCases);

  const aggregate = {
    seen: summaries.length > 0,
    total: summaries.reduce((sum, item) => sum + item.total, 0),
    pass: summaries.reduce((sum, item) => sum + item.pass, 0),
    fail: summaries.reduce((sum, item) => sum + item.fail, 0),
    skip: summaries.reduce((sum, item) => sum + item.skip, 0),
  };
  const report = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    source: {
      text: textFile,
      textSha: sha256(textRead),
      gia: args.gia || "",
      mapId: args["map-id"] || "",
      scriptSha: args["script-sha"] || "",
    },
    coverage: { path: coverage.path, sha: coverage.sha, declaredCounts: coverage.counts, cases: coverage.cases.length },
    summaries,
    phases,
    notes,
    counts,
    summary: {
      seen: aggregate.seen,
      logTotal: counts.total,
      total: aggregate.total,
      pass: aggregate.pass,
      fail: aggregate.fail,
      skip: aggregate.skip,
      coverageTotal: coverage.cases.length,
      runCases: matrixRows.filter((item) => item.__status !== "gap").length,
      covered,
      coverageRate: coverage.cases.length > 0 ? Number(((covered / coverage.cases.length) * 100).toFixed(2)) : 0,
      gapCount: coverageGaps.length,
    },
    failures,
    skips,
    coverageGaps,
    unknownRunIds,
    duplicates,
    capabilityGaps,
    groups,
    warnings,
  };
  const files = writeReport(outBase, report);
  if (!args.quiet) {
    console.log("[qax-report] cases=" + counts.total + " pass=" + counts.pass + " fail=" + counts.fail + " skip=" + counts.skip + " covered=" + covered + "/" + coverage.cases.length + " gaps=" + coverageGaps.length);
    console.log("[qax-report] out=" + files.jsonFile + " md=" + files.mdFile);
    for (const warning of warnings) console.log("[qax-report] warn " + warning);
  }
  if (args.strict && (counts.fail > 0 || coverageGaps.length > 0)) return 1;
  return 0;
}

try {
  process.exitCode = main();
} catch (error) {
  console.error("[qax-report] " + (error && error.stack ? error.stack : String(error)));
  process.exitCode = 2;
}
