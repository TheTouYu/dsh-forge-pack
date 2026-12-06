// qianxing/assets/cli.mjs — 千星资源目录：搜索 / 预览 / 选型清单 / 引用产出
//
// 用法：
//   node qianxing/assets/cli.mjs status [--json]
//   node qianxing/assets/cli.mjs search --query <词> [--kind sound|effect|bgm] [--limit 15] [--exclude id,id] [--json]
//   node qianxing/assets/cli.mjs show --id <resourceId|数字id> [--json]
//   node qianxing/assets/cli.mjs pick --selection <file> --id <resourceId> --slot <slot> [--purpose s] [--rationale s] [--verified] [--json]
//   node qianxing/assets/cli.mjs pick --selection <file> --kind image --asset-id 100002 --slot <slot> --purpose s --rationale s [--json]
//   node qianxing/assets/cli.mjs emit --selection <file> --out <dir> [--module ASSET_REFS] [--json]
//   node qianxing/assets/cli.mjs validate --selection <file> [--json]
//
// 退出码：0 成功 · 1 校验/运行失败 · 2 用法错误 · 3 目录缓存缺失（需 sync）。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  defaultCatalogPath,
  getAsset,
  KIND_LABELS,
  KINDS,
  loadCatalog,
  readCatalogStatus,
  searchAssets,
  toAssetCard,
} from "./catalog.mjs";
import {
  buildAssetRefs,
  emptySelection,
  integrationNotes,
  loadSelection,
  pickFromAsset,
  pickManualImage,
  renderLuaRefs,
  renderRefsMarkdown,
  SELECTION_SCHEMA,
  upsertPick,
  validateSelection,
} from "./selection.mjs";

export const ASSETS_VERSION = "0.1.0";

export const ASSETS_USAGE = [
  "assets — 千星资源目录：搜索 / 预览 / 选型清单 / 生成器引用",
  "",
  "用法：node qianxing/assets/cli.mjs <子命令> [选项]（也可 forge qianxing assets <子命令>）",
  "",
  "  status [--json]",
  "      目录缓存状态（路径/大小/release/各类型数量/needsSync）。缺失时提示用 miliastra_assets sync。",
  "  search --query <关键词> [--kind sound|effect|bgm] [--limit 15] [--exclude id,id] [--json]",
  "      本地目录关键词搜索；输出卡片（标题/描述/关键词/时长/预览链接/href）。",
  "  show --id <resourceId|数字id> [--json]",
  "      单条资产详情。",
  "  pick --selection <file> (--id <resourceId> | --kind image --asset-id <n>) --slot <slot>",
  "       [--purpose <用途>] [--rationale <依据>] [--verified] [--json]",
  "      把资产加入选型清单（清单不存在则新建；同 slot 覆盖）。",
  "  emit --selection <file> --out <dir> [--module ASSET_REFS] [--json]",
  "      产出 asset-refs.json / asset-refs.lua / asset-refs.md（生成器与 Lua 消费的稳定引用）。",
  "  validate --selection <file> [--json]",
  "      校验清单 schema（槽位/kind/assetId/依据）。",
  "",
  "目录来源：DSH 插件 ugc-asset-search-dsh-plugin 的本地缓存（%USERPROFILE%\\.cache\\ugc-asset-search-v1\\catalog.json）；",
  "预览媒体 URL 由缓存推导，仅供挑选；运行时映射（PlayAudio2D/动效 id/音乐配置）需编辑器或真机确认。",
  "退出码：0 成功 · 1 校验失败 · 2 用法错误 · 3 目录缺失（先 sync）",
].join("\n");

function parseArgs(argv) {
  const parsed = { _: [], json: false, help: false, verified: false };
  const valueFlags = new Set(["--query", "--kind", "--limit", "--exclude", "--id", "--slot", "--purpose", "--rationale", "--selection", "--out", "--module", "--asset-id", "--catalog"]);
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "-h" || token === "--help") parsed.help = true;
    else if (token === "--json") parsed.json = true;
    else if (token === "--verified") parsed.verified = true;
    else if (valueFlags.has(token)) {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) throw Object.assign(new Error(token + " 需要一个值"), { exitCode: 2 });
      parsed[token.slice(2)] = value;
      index += 1;
    } else if (token.startsWith("--")) {
      throw Object.assign(new Error("未知选项：" + token), { exitCode: 2 });
    } else parsed._.push(token);
  }
  return parsed;
}

function catalogOptions(parsed) {
  return parsed.catalog ? { cachePath: parsed.catalog } : {};
}

function writeSelectionFile(file, selection) {
  const target = resolve(file);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, JSON.stringify(selection, null, 2) + "\n");
  return target;
}

function readSelectionFile(file) {
  const target = resolve(file);
  if (!existsSync(target)) throw Object.assign(new Error("selection 文件不存在：" + target), { exitCode: 1 });
  return JSON.parse(readFileSync(target, "utf8"));
}

function printCards(out, cards, { title = "搜索结果" } = {}) {
  out(title + "（" + cards.length + " 条）");
  for (const card of cards) {
    out("- " + card.resourceId + " · " + card.title + " · " + (KIND_LABELS[card.kind] || card.kind) +
      (card.duration !== null && card.duration !== undefined ? " · " + card.duration + "s" : "") +
      (card.hasAudio === false ? " · 无声" : ""));
    if (card.description) out("    描述：" + card.description);
    if (card.keywords && card.keywords.length) out("    关键词：" + card.keywords.join("、"));
    if (card.href) out("    预览：" + card.href);
    if (card.media && Object.keys(card.media).length) out("    媒体：" + JSON.stringify(card.media));
    if (card.score !== undefined) out("    score=" + card.score);
  }
}

export async function main(argv = [], io = {}) {
  const out = io.out || ((text) => process.stdout.write(String(text) + "\n"));
  const jsonOut = io.jsonOut || ((value) => process.stdout.write(JSON.stringify(value) + "\n"));
  const writeErr = io.writeErr || ((text) => process.stderr.write(String(text)));
  const printable = (value) => { if (parsedJson) jsonOut(value); else out(typeof value === "string" ? value : JSON.stringify(value, null, 2)); };
  let parsed;
  let parsedJson = false;
  try {
    parsed = parseArgs(argv);
    parsedJson = parsed.json;
  } catch (error) {
    writeErr("assets: " + error.message + "\n");
    return error.exitCode || 2;
  }
  if (parsed.help || parsed._.length === 0) {
    out(ASSETS_USAGE);
    return parsed._.length === 0 && !parsed.help ? 2 : 0;
  }
  const [command, ...rest] = parsed._;
  if (rest.length) {
    writeErr("assets " + command + ": 多余参数 " + rest.join(" ") + "（选项请用 --name 形式）\n");
    return 2;
  }

  try {
    if (command === "status") {
      const status = readCatalogStatus(catalogOptions(parsed));
      if (parsedJson) {
        jsonOut({ tool: "qianxing-assets", version: ASSETS_VERSION, ...status, defaults: { catalogPath: defaultCatalogPath() } });
      } else {
        out("资源目录 · v" + ASSETS_VERSION);
        out("  缓存：" + status.cachePath + (status.exists ? "（" + Math.round(status.bytes / 1024 / 1024) + " MB）" : "（不存在）"));
        if (status.exists) {
          out("  release：" + (status.release || "-"));
          out("  数量：" + JSON.stringify(status.counts));
        }
        if (status.needsSync) out("  ! 需要同步：用 DSH 工具 miliastra_assets action=sync（≈54MB）");
      }
      return status.exists ? 0 : 3;
    }

    if (command === "search") {
      if (!parsed.query) { writeErr("assets search: 需要 --query <关键词>\n"); return 2; }
      const catalog = loadCatalog(catalogOptions(parsed));
      const excludeIds = parsed.exclude ? String(parsed.exclude).split(",").map((s) => s.trim()).filter(Boolean) : [];
      const results = searchAssets(catalog, parsed.query, {
        kind: parsed.kind || null,
        limit: parsed.limit ? Number(parsed.limit) : 15,
        excludeIds,
      });
      if (parsedJson) jsonOut({ catalog: { release: catalog.release, indexVersion: catalog.indexVersion, counts: catalog.counts }, query: parsed.query, kind: parsed.kind || null, results: results.map(toAssetCard) });
      else printCards(out, results.map(toAssetCard), { title: "搜索结果 · " + parsed.query + (parsed.kind ? " · " + parsed.kind : "") + " · catalog " + (catalog.release || "-") });
      return 0;
    }

    if (command === "show") {
      if (!parsed.id) { writeErr("assets show: 需要 --id\n"); return 2; }
      const catalog = loadCatalog(catalogOptions(parsed));
      const asset = getAsset(catalog, parsed.id);
      if (!asset) { writeErr("assets show: 未找到 " + parsed.id + "\n"); return 1; }
      if (parsedJson) jsonOut(toAssetCard(asset));
      else printCards(out, [toAssetCard(asset)], { title: "资产详情" });
      return 0;
    }

    if (command === "pick") {
      if (!parsed.selection) { writeErr("assets pick: 需要 --selection <file>\n"); return 2; }
      if (!parsed.slot) { writeErr("assets pick: 需要 --slot <slot>\n"); return 2; }
      if (!parsed.rationale) { writeErr("assets pick: 需要 --rationale（写明名称/描述/关键词/试听依据）\n"); return 2; }
      let selection;
      let pick;
      if (parsed.id) {
        const catalog = loadCatalog(catalogOptions(parsed));
        const asset = getAsset(catalog, parsed.id);
        if (!asset) { writeErr("assets pick: 目录中未找到 " + parsed.id + "\n"); return 1; }
        if (existsSync(resolve(parsed.selection))) selection = readSelectionFile(parsed.selection);
        else selection = emptySelection({ name: parsed.selection.replace(/\\/g, "/").split("/").pop().replace(/\.json$/, ""), catalog });
        if (!selection.catalog || !selection.catalog.release) selection.catalog = { release: catalog.release, indexVersion: catalog.indexVersion, cachePath: catalog.cachePath, counts: catalog.counts };
        pick = pickFromAsset(asset, { slot: parsed.slot, purpose: parsed.purpose || "", rationale: parsed.rationale, verified: parsed.verified });
      } else if (parsed.kind === "image") {
        if (!parsed["asset-id"]) { writeErr("assets pick --kind image: 需要 --asset-id <数字id>\n"); return 2; }
        selection = existsSync(resolve(parsed.selection)) ? readSelectionFile(parsed.selection) : emptySelection({ name: parsed.selection.replace(/\\/g, "/").split("/").pop().replace(/\.json$/, "") });
        pick = pickManualImage({ slot: parsed.slot, assetId: Number(parsed["asset-id"]), title: parsed.purpose || "", purpose: parsed.purpose || "", rationale: parsed.rationale, verified: parsed.verified });
      } else {
        writeErr("assets pick: 需要 --id <resourceId>，或 --kind image --asset-id <id>\n");
        return 2;
      }
      selection = upsertPick(selection, pick);
      const validated = validateSelection(selection);
      if (!validated.ok) { writeErr("assets pick: 清单校验失败：" + validated.errors.join("；") + "\n"); return 1; }
      const file = writeSelectionFile(parsed.selection, validated.selection);
      if (parsedJson) jsonOut({ ok: true, file, pick });
      else out("已加入清单：" + file + " · " + pick.slot + " → " + pick.kind + " " + pick.assetId);
      return 0;
    }

    if (command === "emit") {
      if (!parsed.selection || !parsed.out) { writeErr("assets emit: 需要 --selection <file> 与 --out <dir>\n"); return 2; }
      const loaded = loadSelection(resolve(parsed.selection));
      if (!loaded.ok) { writeErr("assets emit: 清单无效：" + loaded.errors.join("；") + "\n"); return 1; }
      const refs = buildAssetRefs(loaded.selection);
      const outDir = resolve(parsed.out);
      mkdirSync(outDir, { recursive: true });
      const files = [];
      const jsonPath = join(outDir, "asset-refs.json");
      const luaPath = join(outDir, "asset-refs.lua");
      const mdPath = join(outDir, "asset-refs.md");
      writeFileSync(jsonPath, JSON.stringify(refs, null, 2) + "\n");
      writeFileSync(luaPath, renderLuaRefs(refs, { moduleName: parsed.module || "ASSET_REFS" }));
      writeFileSync(mdPath, renderRefsMarkdown(refs));
      files.push(jsonPath, luaPath, mdPath);
      if (parsedJson) jsonOut({ ok: true, files, refs });
      else {
        out("引用已产出（" + refs.picks.length + " 条）：");
        for (const file of files) out("  - " + file);
        out("运行时映射：");
        for (const [kind, note] of Object.entries(integrationNotes())) out("  " + kind + "：" + note);
      }
      return 0;
    }

    if (command === "validate") {
      if (!parsed.selection) { writeErr("assets validate: 需要 --selection <file>\n"); return 2; }
      const loaded = loadSelection(resolve(parsed.selection));
      if (parsedJson) jsonOut({ ok: loaded.ok, errors: loaded.errors, file: resolve(parsed.selection) });
      else {
        out("清单校验：" + (loaded.ok ? "通过" : "失败") + "（" + resolve(parsed.selection) + "）");
        for (const error of loaded.errors) out("  ✗ " + error);
      }
      return loaded.ok ? 0 : 1;
    }

    writeErr("assets: 未知子命令：" + command + "（--help 查看用法）\n");
    return 2;
  } catch (error) {
    if (error && error.code === "CATALOG_MISSING") {
      writeErr("assets: " + error.message + "\n");
      return 3;
    }
    writeErr("assets " + command + ": " + String(error && error.message ? error.message : error) + "\n");
    return error && error.exitCode ? error.exitCode : 1;
  }
}

// 直接执行（node qianxing/assets/cli.mjs ...）时运行 main；被 import 时只暴露函数。
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const code = await main(process.argv.slice(2));
  process.exitCode = code;
}
