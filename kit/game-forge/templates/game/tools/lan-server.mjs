#!/usr/bin/env node
// tools/lan-server.mjs — 局域网静态服务模板：把 dist/ 提供给同一 Wi-Fi 下的手机/平板/电脑。
// 特性：路径穿越防护、MIME、ETag/304、HTML no-cache、CSP、/__health JSON、dist 缺失 503。
// 默认只读静态文件、无上传、无网络外呼；零依赖（仅 node: 内置模块）。
// opt-in 数据通道：--feedback <file> 开启后，POST /api/feedback 把匿名玩家快照追加到本地 JSONL
//   （默认关闭；只写本地文件、仅局域网、不联网；GET/HEAD 仍只读）。
//
// 用法:
//   node tools/lan-server.mjs [--root dist] [--host 0.0.0.0] [--port 8080] [--feedback data/feedback.jsonl] [--json] [--help]
//
// 退出码: 0 正常启动；1 参数/端口错误（中文说明）。
import { createServer } from 'node:http';
import { appendFileSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { networkInterfaces } from 'node:os';

const HELP = [
  'lan-server — 局域网静态服务模板（零依赖；默认只读，--feedback 可选匿名回传）',
  '',
  '用法: node tools/lan-server.mjs [选项]',
  '',
  '选项:',
  '  --root <dir>        静态根目录（默认 dist，通常是指向 .releases 的符号链接）',
  '  --host <host>       监听地址（默认 0.0.0.0，局域网可见；仅本机可传 127.0.0.1）',
  '  --port <n>          端口（默认 8080；0 = 随机端口，便于测试）',
  '  --feedback <file>   开启 opt-in 匿名反馈通道：POST /api/feedback 追加 JSONL 到该文件',
  '                      （默认关闭；只写本地文件、仅局域网、不联网；上限 512 KB）',
  '  --json              启动完成后输出一行 JSON（含实际端口，供 deploy/测试解析）',
  '  --help              显示本帮助',
  '',
  '接口: /__health → { ok, name, version, head, releases, root, uptimeMs, feedbackCount }；dist 缺失时 503。',
  '      POST /api/feedback → 仅在 --feedback 开启时可用：校验 app/schemaVersion/exportedAt/matches，',
  '      匿名追加一行 { receivedAt, payload } 到本地 JSONL；200 / 400（坏 JSON 或 schema 不符）/ 413（超大）。',
  '安全: 拒绝路径穿越、只接受 GET/HEAD（+ opt-in 的 POST /api/feedback）、HTML 加 CSP、静态资源 ETag 重验证。',
  '隐私: 默认无上传、无网络外呼；开启后数据也只落本机文件，不记录设备标识。',
].join('\n');

class CliError extends Error {}

function fail(message) { throw new CliError(message); }

function parseArgs(argv) {
  const options = { root: 'dist', host: '0.0.0.0', port: 8080, feedback: null, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') { options.help = true; continue; }
    if (arg === '--json') { options.json = true; continue; }
    if (arg === '--feedback') {
      const value = argv[i + 1];
      if (value === undefined || value === '' || value.startsWith('--')) {
        fail('--feedback 需要一个 JSONL 文件路径（如 data/feedback.jsonl；不传 = 关闭反馈通道）');
      }
      options.feedback = value;
      i += 1;
      continue;
    }
    if (arg === '--root' || arg === '--host' || arg === '--port') {
      const value = argv[i + 1];
      if (value === undefined || value === '' || (value.startsWith('--') && arg !== '--host')) fail(arg + ' 需要一个值');
      if (arg === '--root') options.root = value;
      else if (arg === '--host') options.host = value;
      else {
        const port = Number(value);
        if (!Number.isInteger(port) || port < 0 || port > 65535) fail('--port 需要 0~65535 的整数（收到：' + value + '）');
        options.port = port;
      }
      i += 1;
      continue;
    }
    if (arg.startsWith('-')) fail('未知选项：' + arg + '（用 --help 查看帮助）');
    fail('多余的参数：' + arg + '（lan-server 不需要位置参数）');
  }
  return options;
}

const ROOT = resolve(parseRootPath(process.argv.slice(2)));
const NAME = 'game-forge-lan-server';
const STARTED = Date.now();
// opt-in 匿名反馈通道：--feedback <file> 才开启；默认关闭 = 纯只读静态服务。
const FEEDBACK_MAX_BYTES = 512 * 1024;
const FEEDBACK_PATH = parseFeedbackPath(process.argv.slice(2));
let feedbackCount = FEEDBACK_PATH ? countFeedbackLines(FEEDBACK_PATH) : 0;

function parseRootPath(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--root' && argv[i + 1]) return resolve(argv[i + 1]);
  }
  return resolve('dist');
}

/** --feedback <file>：返回解析后的绝对路径；未开启返回 null（默认关闭）。 */
function parseFeedbackPath(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--feedback' && argv[i + 1] && !argv[i + 1].startsWith('--')) return resolve(argv[i + 1]);
  }
  return null;
}

/** 启动时数一遍已有 JSONL 行数（供 /__health 的 feedbackCount）。 */
function countFeedbackLines(file) {
  try {
    if (!existsSync(file)) return 0;
    return readFileSync(file, 'utf8').split('\n').filter((line) => line.trim()).length;
  } catch (error) {
    return 0;
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

const REVALIDATE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.txt']);
const CSP = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' data:; connect-src 'self'";

function safeJoin(base, urlPath) {
  if (typeof urlPath !== 'string' || urlPath.includes('\0')) return null;
  let decoded;
  try { decoded = decodeURIComponent(urlPath.split('?')[0].split('#')[0]); } catch (error) { return null; }
  if (decoded.includes('\0')) return null;
  if (!decoded.startsWith('/')) decoded = '/' + decoded;
  const target = normalize(join(base, decoded));
  if (target === base || target.startsWith(base + sep)) return target;
  return null;
}

function readBuildInfo(rootDir) {
  try {
    const info = JSON.parse(readFileSync(join(rootDir, 'build.json'), 'utf8'));
    if (info && typeof info === 'object') return info;
  } catch (error) {
    // 没有 build.json 时继续用 package.json / 目录推断
  }
  return null;
}

function readPackageVersion(rootDir) {
  try {
    const pkg = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8'));
    if (pkg && typeof pkg.version === 'string') return pkg.version;
  } catch (error) {
    // 无 package.json
  }
  return '0.0.0';
}

function countReleases(rootDir) {
  try {
    const releasesDir = join(dirname(rootDir), '.releases');
    return readdirSync(releasesDir).filter((name) => name.startsWith('v-') || name.startsWith('legacy-')).length;
  } catch (error) {
    return 0;
  }
}

function healthPayload() {
  const missing = !existsSync(ROOT);
  const buildInfo = missing ? null : readBuildInfo(ROOT);
  const version = buildInfo && buildInfo.version ? buildInfo.version : (missing ? '0.0.0' : readPackageVersion(ROOT));
  const head = buildInfo ? (buildInfo.commit || buildInfo.short || null) : null;
  return {
    ok: !missing,
    name: NAME,
    version,
    head,
    releases: countReleases(ROOT),
    root: ROOT,
    uptimeMs: Date.now() - STARTED,
    feedbackCount,
    now: new Date().toISOString(),
    error: missing ? 'dist 缺失：' + ROOT + '（请先跑 node tools/build.mjs / node tools/deploy.mjs）' : undefined,
  };
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function sendText(res, status, text, extraHeaders) {
  const body = text.endsWith('\n') ? text : text + '\n';
  res.writeHead(status, Object.assign({
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  }, extraHeaders || {}));
  res.end(body);
}

function lanUrls(port) {
  const urls = [];
  const nets = networkInterfaces();
  for (const [name, list] of Object.entries(nets)) {
    for (const info of list || []) {
      if (info.family !== 'IPv4' || info.internal) continue;
      if (/^169\.254\./.test(info.address)) continue;
      urls.push({ name, address: info.address, url: 'http://' + info.address + ':' + port + '/' });
    }
  }
  urls.sort((a, b) => {
    const rank = (entry) => (/^192\.168\./.test(entry.address) ? 0 : /^10\./.test(entry.address) ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(entry.address) ? 2 : 3);
    return rank(a) - rank(b);
  });
  return urls;
}

/** 校验匿名玩家快照（逐字段给出可定位的中文错误）；合法返回 null。 */
function validateFeedback(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return 'payload 必须是 JSON 对象';
  if (typeof payload.app !== 'string' || !payload.app.trim()) return '缺少 app 字段（应用名，如 "my-game"）';
  if (payload.schemaVersion !== 1) {
    return 'schemaVersion 必须为 1（收到：' + JSON.stringify(payload.schemaVersion) + '；见 docs/TELEMETRY.md）';
  }
  if (typeof payload.exportedAt !== 'string' || !payload.exportedAt) return '缺少 exportedAt（ISO 8601 导出时间）';
  if (!Array.isArray(payload.matches)) return '缺少 matches 数组（对局记录）';
  return null;
}

/** 追加一行 { receivedAt, payload } 到本地 JSONL；只写本地文件，绝不外发。 */
function storeFeedback(payload) {
  mkdirSync(dirname(FEEDBACK_PATH), { recursive: true });
  appendFileSync(FEEDBACK_PATH, JSON.stringify({ receivedAt: new Date().toISOString(), payload }) + '\n', 'utf8');
  feedbackCount += 1;
}

/** POST /api/feedback：512KB 上限 → JSON 解析 → schema 校验 → 追加 JSONL。 */
function handleFeedback(req, res) {
  const chunks = [];
  let size = 0;
  let oversize = false;
  req.on('data', (chunk) => {
    if (oversize) return;
    size += chunk.length;
    if (size > FEEDBACK_MAX_BYTES) {
      oversize = true;
      sendJson(res, 413, {
        ok: false,
        error: '快照过大：上限 ' + (FEEDBACK_MAX_BYTES / 1024) + ' KB（已收到 ' + size + ' 字节）',
      });
      return;
    }
    chunks.push(chunk);
  });
  req.on('end', () => {
    if (oversize) return;
    let payload = null;
    try {
      payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch (error) {
      sendJson(res, 400, { ok: false, error: 'JSON 解析失败：请求体不是合法 JSON' });
      return;
    }
    const invalid = validateFeedback(payload);
    if (invalid) {
      sendJson(res, 400, { ok: false, error: invalid });
      return;
    }
    try {
      storeFeedback(payload);
    } catch (error) {
      sendJson(res, 500, { ok: false, error: '落盘失败：' + ((error && error.message) || error) });
      return;
    }
    sendJson(res, 200, { ok: true, stored: true, count: feedbackCount });
  });
  req.on('error', () => { try { res.destroy(); } catch (error) { /* 忽略 */ } });
}

function createHandler() {
  return (req, res) => {
    const pathname = (req.url || '/').split('?')[0];
    // opt-in 数据通道：只有显式 --feedback 开启时才接受 POST /api/feedback；GET/HEAD 仍走只读静态逻辑。
    if (pathname === '/api/feedback' && req.method === 'POST' && FEEDBACK_PATH) {
      handleFeedback(req, res);
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const hint = pathname === '/api/feedback' && !FEEDBACK_PATH
        ? '；POST /api/feedback 未启用（启动时加 --feedback <文件> 开启匿名反馈通道）'
        : '';
      sendText(res, 405, '405 Method Not Allowed：只支持 GET/HEAD（静态只读服务）' + hint);
      return;
    }
    if (pathname === '/__health') {
      const payload = healthPayload();
      sendJson(res, payload.ok ? 200 : 503, payload);
      return;
    }
    if (!existsSync(ROOT)) {
      sendText(res, 503, '503 Service Unavailable：dist 目录缺失（' + ROOT + '）。先运行 node tools/build.mjs 或 node tools/deploy.mjs 生成产物。');
      return;
    }
    let filePath = safeJoin(ROOT, pathname);
    if (!filePath) {
      sendText(res, 403, '403 Forbidden：拒绝路径穿越（' + pathname + '）');
      return;
    }
    let info = null;
    try { info = statSync(filePath); } catch (error) { info = null; }
    if (info && info.isDirectory()) {
      filePath = join(filePath, 'index.html');
      try { info = statSync(filePath); } catch (error) { info = null; }
    }
    if (!info || !info.isFile()) {
      const notFound = '404 Not Found：' + pathname + '\n提示：确认已构建 dist，且路径大小写正确。';
      sendText(res, 404, notFound);
      return;
    }
    const extension = extname(filePath).toLowerCase();
    const isHtml = extension === '.html';
    const etag = 'W/"' + info.size.toString(16) + '-' + Math.floor(info.mtimeMs).toString(16) + '"';
    const cacheControl = REVALIDATE.has(extension) ? 'no-cache' : 'public, max-age=86400';
    const headers = {
      'Content-Type': MIME[extension] || 'application/octet-stream',
      'Content-Length': info.size,
      'Cache-Control': cacheControl,
      'ETag': etag,
      'X-Content-Type-Options': 'nosniff',
    };
    if (isHtml) headers['Content-Security-Policy'] = CSP;
    const ifNoneMatch = req.headers['if-none-match'];
    if (ifNoneMatch && ifNoneMatch.split(',').map((item) => item.trim()).includes(etag)) {
      res.writeHead(304, { 'Cache-Control': cacheControl, 'ETag': etag });
      res.end();
      return;
    }
    res.writeHead(200, headers);
    if (req.method === 'HEAD') { res.end(); return; }
    const stream = createReadStream(filePath);
    stream.on('error', () => { try { res.destroy(); } catch (error) { /* 忽略 */ } });
    stream.pipe(res);
  };
}

function main(argv) {
  const wantsJson = argv.includes('--json');
  try {
    const options = parseArgs(argv);
    if (options.help) {
      console.log(HELP);
      return 0;
    }
    const root = resolve(options.root);
    const server = createServer(createHandler());
    server.on('error', (error) => {
      if (error && error.code === 'EADDRINUSE') {
        console.error('[lan-server] 错误：端口 ' + options.port + ' 已被占用，换一个（--port ' + (options.port + 1) + '）');
      } else {
        console.error('[lan-server] 错误：' + ((error && error.message) || error));
      }
      process.exitCode = 1;
    });
    server.listen(options.port, options.host, () => {
      const address = server.address();
      const port = address && typeof address === 'object' ? address.port : options.port;
      const url = 'http://127.0.0.1:' + port + '/';
      if (wantsJson) {
        console.log(JSON.stringify({
          ok: true,
          name: NAME,
          host: options.host,
          port,
          url,
          root,
          feedback: { enabled: !!FEEDBACK_PATH, file: FEEDBACK_PATH, count: feedbackCount },
        }));
        return;
      }
      console.log('game-forge 局域网静态服务已启动');
      console.log('  本机:   ' + url);
      for (const entry of lanUrls(port)) console.log('  局域网: ' + entry.url + '  (' + entry.name + ')');
      console.log('  根目录: ' + root);
      console.log('  探活:   ' + url + '__health');
      if (FEEDBACK_PATH) {
        console.log('  反馈通道: POST /api/feedback → ' + FEEDBACK_PATH + '（匿名 JSONL、仅局域网、不联网）');
        console.log('  已收到:   ' + feedbackCount + ' 份快照（/__health 的 feedbackCount 会随上传增长）');
      }
      if (!existsSync(root)) console.log('  警告: 根目录不存在，访问将返回 503；先运行 node tools/build.mjs 或 node tools/deploy.mjs。');
      console.log(FEEDBACK_PATH
        ? '  静态只读 + opt-in 匿名反馈（只写本地文件，不上传外网）；Ctrl+C 停止。'
        : '  只读服务：只接受 GET/HEAD，不上传、不联网；Ctrl+C 停止。');
    });
    process.on('SIGTERM', () => { server.close(() => process.exit(0)); });
    process.on('SIGINT', () => { server.close(() => process.exit(0)); });
    return 0;
  } catch (error) {
    const message = error instanceof CliError ? error.message : ((error && error.message) || String(error));
    console.error('[lan-server] 错误：' + message);
    if (wantsJson) console.log(JSON.stringify({ ok: false, error: message }, null, 2));
    return 1;
  }
}

process.exitCode = main(process.argv.slice(2));
