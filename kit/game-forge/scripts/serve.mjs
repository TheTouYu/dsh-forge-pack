#!/usr/bin/env node
// GameForge 零依赖静态服务器（无 npm 依赖，node scripts/serve.mjs 直接跑）。
//
//   npm run serve                  # 默认 http://127.0.0.1:5174/
//   npm run serve -- --port 8080   # 换端口
//   npm run serve -- --host 0.0.0.0 --no-watch
//
// 从仓库根目录提供全部静态文件：/studio/（资产工作室）、/examples/（可玩示例）、
// /assets/、/engine/、/docs/、/skill/。HTML 文件会被注入一小段 SSE 客户端，
// 文件变化时自动刷新浏览器；/__status 返回机器可读状态，便于脚本自检。
import { createServer } from "node:http";
import { createReadStream, existsSync, readFileSync, statSync, watch } from "node:fs";
import { readdir } from "node:fs/promises";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const VERSION = "0.2.0";
const WATCHABLE = /\.(html|htm|js|mjs|css|json|md|png|wav|svg|ico|webmanifest)$/i;
const HIDDEN_SEGMENTS = new Set([".git", "node_modules", ".dsh", ".cache"]);
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".woff2": "font/woff2",
  ".map": "application/json; charset=utf-8",
};

function usage() {
  const lines = [
    "GameForge dev server " + VERSION,
    "",
    "用法: node scripts/serve.mjs [选项]",
    "",
    "  --port <n>     端口，默认 5174（也可用环境变量 PORT）",
    "  --host <h>     绑定地址，默认 127.0.0.1（手机同机访问保持默认即可）",
    "  --no-watch     关闭文件监听，注入的自动刷新脚本也会失效",
    "  --help         显示这段说明",
    "",
    "URL:",
    "  /                      落地页（示例、工作室、文档入口）",
    "  /examples/mini/        可玩迷你示例",
    "  /studio/               资产工作室（studio/ 由资产分支提供）",
    "  /docs/CONTRACT.md      引擎与资产契约",
    "  /__status              机器可读状态 JSON",
    "  /__livereload          实时刷新 SSE 通道",
  ];
  console.log(lines.join("\n"));
}

function parseArgs(argv) {
  const options = {
    port: Number.parseInt(process.env.PORT || "", 10) || 5174,
    host: process.env.HOST || "127.0.0.1",
    watch: true,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--version" || arg === "-v") options.version = true;
    else if (arg === "--no-watch") options.watch = false;
    else if (arg === "--port") {
      options.port = Number.parseInt(argv[++i] || "", 10);
    } else if (arg === "--host") {
      options.host = argv[++i] || options.host;
    } else {
      console.error("[serve] 未知参数: " + arg + "（--help 查看用法）");
      process.exitCode = 2;
      options.help = true;
    }
  }
  if (!options.help && (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535)) {
    console.error("[serve] 端口无效: " + options.port);
    options.help = true;
    process.exitCode = 2;
  }
  return options;
}

const options = parseArgs(process.argv.slice(2));
if (options.version) {
  console.log(VERSION);
  process.exit(0);
}
if (options.help) {
  usage();
  process.exit(process.exitCode || 0);
}

const clients = new Set();
const state = {
  startedAt: Date.now(),
  reloads: 0,
  watching: false,
  lastReload: null,
};

function isHiddenPath(relPath) {
  if (relPath === "examples/tmp" || relPath.startsWith("examples/tmp/")) return true;
  return relPath.split("/").some((segment) => HIDDEN_SEGMENTS.has(segment));
}

function resolveTarget(pathname) {
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch (error) {
    return null;
  }
  if (decoded.indexOf("\0") !== -1) return null;
  const target = resolve(ROOT, "." + decoded);
  if (target !== ROOT && !target.startsWith(ROOT + sep)) return null;
  const relPath = relative(ROOT, target).split(sep).join("/");
  if (relPath && isHiddenPath(relPath)) return null;
  return target;
}

function page(title, body) {
  return [
    "<!doctype html>",
    '<html lang="zh-CN">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="theme-color" content="#070b16">',
    "<title>" + title + "</title>",
    "<style>",
    "  :root { color-scheme: dark; --bg:#05070f; --card:#101a2e; --line:#24304a; --text:#e8f0ff; --dim:#8fa3c8; --cyan:#5ee7ff; --mint:#7df9a8; }",
    "  * { box-sizing: border-box; }",
    "  body { margin:0; min-height:100vh; background:radial-gradient(1200px 700px at 78% -10%, #16224a 0%, transparent 60%), var(--bg); color:var(--text); font:14px/1.65 system-ui, -apple-system, 'Noto Sans SC', sans-serif; padding:40px 20px 60px; }",
    "  main { max-width: 860px; margin: 0 auto; }",
    "  h1 { font-size: 30px; margin: 0 0 4px; letter-spacing: .01em; }",
    "  h1 span { color: var(--cyan); }",
    "  h2 { font-size: 15px; margin: 32px 0 10px; color: var(--dim); font-weight: 600; letter-spacing: .08em; text-transform: uppercase; }",
    "  p.lead { color: var(--dim); margin: 0 0 26px; max-width: 640px; }",
    "  .grid { display:grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 12px; }",
    "  a.card { display:block; padding:16px 18px; background:var(--card); border:1px solid var(--line); border-radius:14px; color:var(--text); text-decoration:none; transition: border-color .15s, transform .15s; }",
    "  a.card:hover { border-color: var(--cyan); transform: translateY(-1px); }",
    "  a.card b { display:block; font-size:16px; margin-bottom:2px; }",
    "  a.card small { color: var(--dim); }",
    "  .muted { color: var(--dim); font-size: 12px; }",
    "  .pill { display:inline-block; margin-left:8px; padding:1px 8px; border-radius:999px; font-size:11px; border:1px solid var(--line); color:var(--dim); vertical-align:2px; }",
    "  .pill.ok { color: var(--mint); border-color: rgba(125,249,168,.4); }",
    "  code, a.plain { color: var(--cyan); }",
    "  a.plain { text-decoration: none; } a.plain:hover { text-decoration: underline; }",
    "  footer { margin-top: 40px; color: var(--dim); font-size: 12px; border-top:1px solid var(--line); padding-top:14px; display:flex; gap:16px; flex-wrap:wrap; }",
    "  li { margin: 4px 0; }",
    "  .dir a { color: var(--text); text-decoration:none; } .dir a:hover { color: var(--cyan); }",
    "</style>",
    "</head>",
    "<body>",
    "<main>",
    body,
    "</main>",
    "</body>",
    "</html>",
  ].join("\n");
}

function readAssetStats() {
  try {
    const manifest = JSON.parse(readFileSync(join(ROOT, "assets", "dist", "atlas.json"), "utf8"));
    return {
      frames: Object.keys(manifest.frames || {}).length,
      audio: Object.keys(manifest.audio || {}).length,
      images: Object.keys(manifest.images || {}).length,
    };
  } catch (error) {
    return null;
  }
}

function landingPage() {
  const stats = readAssetStats();
  const studioReady = existsSync(join(ROOT, "studio", "index.html"));
  const cards = [
    ['<a class="card" href="/examples/mini/">', "<b>星尘小品 · examples/mini</b>", "<small>一关可玩 demo：相机、精灵、粒子、摇杆、HUD</small>", "</a>"].join(""),
    ['<a class="card" href="/studio/">', "<b>资产工作室 · studio</b>", studioReady ? "<small>逐帧看精灵、试听音效、检查锚点</small>" : "<small>等待 studio/ 合并后自动出现（当前分支还没有）</small>", "</a>"].join(""),
    ['<a class="card" href="/docs/ARCHITECTURE.md">', "<b>架构说明</b>", "<small>engine / assetkit / assets / 游戏的分层与数据流</small>", "</a>"].join(""),
    ['<a class="card" href="/docs/ITERATION.md">', "<b>迭代流程</b>", "<small>无头截图 → 看图 → 改 → 再看的最小闭环</small>", "</a>"].join(""),
    ['<a class="card" href="/docs/CONTENT_GUIDE.md">', "<b>内容指南</b>", "<small>敌人、武器、升级、关卡的数据驱动加法</small>", "</a>"].join(""),
    ['<a class="card" href="/skill/game-forge/SKILL.md">', "<b>Agent 技能</b>", "<small>skill/game-forge：给新 Agent 的完整上手说明</small>", "</a>"].join(""),
  ].join("\n");
  const assetLine = stats
    ? stats.frames + " 帧 · " + stats.audio + " 个音效 · " + stats.images + " 张图集，已就绪"
    : "assets/dist 缺失，先跑 npm run assets";
  return page(
    "GameForge · dev server",
    [
      "<h1>Game<span>Forge</span> <span class=\"pill ok\">dev server</span></h1>",
      '<p class="lead">零依赖 Canvas 2D 游戏引擎 + 像素资产套件。本页由 <code>scripts/serve.mjs</code> 提供，改文件后浏览器自动刷新。</p>',
      "<h2>入口</h2>",
      '<div class="grid">',
      cards,
      "</div>",
      "<h2>状态</h2>",
      "<ul>",
      "  <li>资产：" + assetLine + "</li>",
      "  <li>根目录：<code>" + ROOT + "</code></li>",
      '  <li>实时刷新：' + (state.watching ? "已开启（SSE /__livereload）" : "已关闭（--no-watch）") + "</li>",
      '  <li>契约：<a class="plain" href="/docs/CONTRACT.md">docs/CONTRACT.md</a>（冻结 v0.1，改动先找 Lead）</li>',
      "</ul>",
      "<h2>常用命令</h2>",
      "<ul>",
      "  <li><code>npm run serve</code> 起本服务；<code>npm run snapshot:mini</code> 无头截图</li>",
      "  <li><code>npm test</code> 引擎测试；<code>npm run check</code> 文档链接与文件自检</li>",
      "  <li><code>npm run assets</code> 重新生成 assets/dist；<code>npm run skill:install</code> 安装 DSH 技能</li>",
      "</ul>",
      "<footer><span>v" + VERSION + "</span><span>端口 " + options.port + "</span><span><a class=\"plain\" href=\"/__status\">/__status</a></span><span>零依赖 · 手机优先</span></footer>",
    ].join("\n")
  );
}

function errorPage(title, detail) {
  return page(
    title + " · GameForge",
    [
      "<h1>" + title + "</h1>",
      '<p class="lead">' + detail + "</p>",
      '<p><a class="plain" href="/">返回落地页</a></p>',
    ].join("\n")
  );
}

async function directoryPage(dir, pathname) {
  const entries = await readdir(dir, { withFileTypes: true });
  const visible = entries
    .filter((entry) => !entry.name.startsWith(".") && entry.name !== "node_modules")
    .sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1));
  const rows = [];
  if (pathname !== "/") {
    const parent = pathname.replace(/[^/]+\/$/, "") || "/";
    rows.push('<li class="dir"><a href="' + parent + '">../</a></li>');
  }
  for (const entry of visible) {
    const name = entry.name + (entry.isDirectory() ? "/" : "");
    const href = pathname + encodeURIComponent(entry.name) + (entry.isDirectory() ? "/" : "");
    rows.push("<li>" + (entry.isDirectory() ? '<span class="dir">' : "") + '<a href="' + href + '">' + name + "</a>" + (entry.isDirectory() ? "</span>" : "") + "</li>");
  }
  return page(
    pathname + " · GameForge",
    [
      "<h1>目录索引</h1>",
      '<p class="lead">' + pathname + "</p>",
      "<ul>",
      rows.join("\n"),
      "</ul>",
    ].join("\n")
  );
}

const RELOAD_SNIPPET = [
  "<script>",
  "// scripts/serve.mjs 注入：SSE 收到 reload 就刷新，服务重启时自动重连。",
  "(function () {",
  "  if (typeof EventSource === 'undefined') return;",
  "  var source = new EventSource('/__livereload');",
  "  source.onmessage = function (event) {",
  "    if (event.data === 'reload') window.location.reload();",
  "  };",
  "})();",
  "</script>",
].join("\n");

function sendJson(res, status, value) {
  const body = Buffer.from(JSON.stringify(value, null, 2) + "\n");
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": body.length,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(body);
}

function serveFile(req, res, file) {
  const ext = extname(file).toLowerCase();
  const type = MIME[ext] || "application/octet-stream";
  const isHtml = ext === ".html" || ext === ".htm";
  const headers = {
    "Content-Type": type,
    "Cache-Control": isHtml || ext === ".js" || ext === ".mjs" || ext === ".json" ? "no-store" : "no-cache",
    "X-Content-Type-Options": "nosniff",
  };
  if (isHtml) {
    let html = readFileSync(file, "utf8");
    if (state.watching && html.indexOf("</body>") !== -1) {
      html = html.replace("</body>", RELOAD_SNIPPET + "\n</body>");
    }
    const body = Buffer.from(html);
    headers["Content-Length"] = body.length;
    res.writeHead(200, headers);
    if (req.method === "HEAD") res.end();
    else res.end(body);
    return;
  }
  const size = statSync(file).size;
  headers["Content-Length"] = size;
  res.writeHead(200, headers);
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  const stream = createReadStream(file);
  stream.on("error", () => {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
  stream.pipe(res);
}

function handleStatus(req, res) {
  const stats = readAssetStats();
  sendJson(res, 200, {
    ok: true,
    name: "gameforge-dev-server",
    version: VERSION,
    root: ROOT,
    uptimeMs: Date.now() - state.startedAt,
    watching: state.watching,
    reloads: state.reloads,
    lastReload: state.lastReload,
    reloadClients: clients.size,
    routes: {
      landing: "/",
      examples: "/examples/mini/",
      studio: existsSync(join(ROOT, "studio", "index.html")) ? "/studio/" : null,
      contract: "/docs/CONTRACT.md",
      skill: "/skill/game-forge/SKILL.md",
      atlas: "/assets/dist/atlas.json",
    },
    assets: stats,
  });
}

function handleReload(req, res) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-store",
    Connection: "keep-alive",
    "Access-Control-Allow-Origin": "*",
  });
  res.write("retry: 1000\n\n");
  clients.add(res);
  const ping = setInterval(() => {
    try {
      res.write(": ping\n\n");
    } catch (error) {
      clearInterval(ping);
      clients.delete(res);
    }
  }, 25000);
  req.on("close", () => {
    clearInterval(ping);
    clients.delete(res);
  });
}

function broadcastReload() {
  state.reloads += 1;
  for (const client of clients) {
    try {
      client.write("data: reload\n\n");
    } catch (error) {
      clients.delete(client);
    }
  }
}

async function handleRequest(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { Allow: "GET, HEAD" });
    res.end("Method Not Allowed");
    return;
  }
  let url;
  try {
    url = new URL(req.url, "http://" + (req.headers.host || "localhost"));
  } catch (error) {
    res.writeHead(400);
    res.end("Bad Request");
    return;
  }
  const pathname = url.pathname;

  if (pathname === "/__livereload") return handleReload(req, res);
  if (pathname === "/__status") return handleStatus(req, res);
  if (pathname === "/") {
    const landing = Buffer.from(landingPage());
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Length": landing.length,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(req.method === "HEAD" ? undefined : landing);
    return;
  }
  if (pathname === "/favicon.ico") {
    res.writeHead(204, { "Cache-Control": "public, max-age=86400" });
    res.end();
    return;
  }

  const target = resolveTarget(pathname);
  if (!target) {
    const body = Buffer.from(errorPage("403 · 路径不允许", "只能访问仓库内的公开文件。"));
    res.writeHead(403, { "Content-Type": "text/html; charset=utf-8", "Content-Length": body.length });
    res.end(body);
    return;
  }

  let stats;
  try {
    stats = statSync(target);
  } catch (error) {
    const body = Buffer.from(
      errorPage("404 · 没有这个文件", "找不到 <code>" + pathname.replace(/[<>&"]/g, "") + "</code>，从落地页找一个入口。")
    );
    res.writeHead(404, { "Content-Type": "text/html; charset=utf-8", "Content-Length": body.length });
    res.end(body);
    return;
  }

  if (stats.isDirectory()) {
    if (!pathname.endsWith("/")) {
      res.writeHead(301, { Location: pathname + "/" });
      res.end();
      return;
    }
    const index = join(target, "index.html");
    if (existsSync(index)) return serveFile(req, res, index);
    const listing = Buffer.from(await directoryPage(target, pathname));
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Content-Length": listing.length });
    res.end(req.method === "HEAD" ? undefined : listing);
    return;
  }

  if (!stats.isFile()) {
    res.writeHead(404);
    res.end("Not Found");
    return;
  }
  return serveFile(req, res, target);
}

function startWatching() {
  if (!options.watch) {
    console.log("[serve] --no-watch：文件监听与自动刷新已关闭");
    return false;
  }
  let pending = null;
  try {
    watch(ROOT, { recursive: true }, (eventType, filename) => {
      if (!filename) return;
      const relPath = filename.split(sep).join("/");
      if (isHiddenPath(relPath) || !WATCHABLE.test(relPath)) return;
      if (pending) {
        pending.files.add(relPath);
        return;
      }
      pending = { files: new Set([relPath]) };
      setTimeout(() => {
        const changed = Array.from(pending.files);
        pending = null;
        state.lastReload = changed;
        console.log("[reload] " + changed.slice(0, 3).join(", ") + (changed.length > 3 ? " 等 " + changed.length + " 个文件" : ""));
        broadcastReload();
      }, 90);
    });
  } catch (error) {
    console.warn("[serve] 文件监听不可用，自动刷新关闭：" + error.message);
    return false;
  }
  return true;
}

const server = createServer((req, res) => {
  handleRequest(req, res).catch((error) => {
    console.error("[serve] 处理请求失败：" + (error && error.stack ? error.stack : error));
    if (!res.headersSent) res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Internal Server Error");
  });
});

server.on("clientError", (error, socket) => {
  if (socket.writable) socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
});

server.on("error", (error) => {
  if (error && error.code === "EADDRINUSE") {
    console.error("[serve] 端口 " + options.port + " 已被占用：换一个 --port，或关掉占用进程。");
  } else {
    console.error("[serve] 启动失败：" + (error && error.message ? error.message : error));
  }
  process.exit(1);
});

server.listen(options.port, options.host, () => {
  state.watching = startWatching();
  const base = "http://" + (options.host === "0.0.0.0" ? "127.0.0.1" : options.host) + ":" + options.port;
  const stats = readAssetStats();
  console.log("");
  console.log("  GameForge dev server v" + VERSION);
  console.log("  ---------------------------------------------");
  console.log("  落地页    " + base + "/");
  console.log("  迷你示例  " + base + "/examples/mini/");
  console.log("  资产工作室 " + (existsSync(join(ROOT, "studio", "index.html")) ? base + "/studio/" : "(studio/ 未合并，暂缺)"));
  console.log("  契约文档  " + base + "/docs/CONTRACT.md");
  console.log("  状态接口  " + base + "/__status");
  console.log("  资产      " + (stats ? stats.frames + " 帧 / " + stats.audio + " 音效" : "缺失，先 npm run assets"));
  console.log("  实时刷新  " + (state.watching ? "开（保存文件后浏览器自动刷新）" : "关"));
  console.log("  ---------------------------------------------");
  console.log("  Ctrl+C 停止");
  console.log("");
});

function shutdown(signal) {
  console.log("\n[serve] 收到 " + signal + "，关闭中…");
  for (const client of clients) {
    try {
      client.end();
    } catch (error) {
      /* ignore */
    }
  }
  clients.clear();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
