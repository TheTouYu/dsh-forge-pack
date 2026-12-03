import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

export function createHandler() {
  return function handler(req, res) {
    if (req.url === '/health') {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('hello from {{name}}');
  };
}

export function start(port = 3000) {
  const server = createServer(createHandler());
  server.listen(port, () => {
    console.log('listening on http://127.0.0.1:' + port);
  });
  return server;
}

const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) {
  if (process.argv.includes('--self-check')) {
    console.log(JSON.stringify({ ok: true, handler: typeof createHandler() }));
  } else {
    start(Number(process.env.PORT) || 3000);
  }
}
