import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../src/index.mjs';

function fakeRes() {
  return {
    statusCode: null,
    headers: null,
    body: '',
    writeHead(status, headers) {
      this.statusCode = status;
      this.headers = headers;
    },
    end(body) {
      this.body = body;
    }
  };
}

test('/health 返回 ok', () => {
  const handler = createHandler();
  const res = fakeRes();
  handler({ url: '/health' }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(JSON.parse(res.body), { ok: true });
});

test('/ 返回欢迎文本', () => {
  const handler = createHandler();
  const res = fakeRes();
  handler({ url: '/' }, res);
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /hello from/);
});
