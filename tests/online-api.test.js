const test = require('node:test');
const assert = require('node:assert/strict');
const { readResponse, friendlyError, staticHostingNotice, setupError } = require('../online-api');

function response({ status = 200, contentType = 'application/json; charset=utf-8', body = {} } = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: name => name.toLowerCase() === 'content-type' ? contentType : null },
    json: async () => JSON.parse(text),
    text: async () => text
  };
}

test('static hosting HTML error becomes a clear multiplayer server setup message', async () => {
  await assert.rejects(readResponse(response({ status: 404, contentType: 'text/html', body: '<!doctype html><title>Not found</title>' })), error => error.message === setupError);
  assert.match(staticHostingNotice('dawah-x.github.io'), /GitHub Pages/);
  assert.equal(staticHostingNotice('game.example.com'), '');
});

test('multiplayer API preserves readable JSON error responses', async () => {
  await assert.rejects(readResponse(response({ status: 409, body: { error: 'রুমটি পূর্ণ।' } })), /রুমটি পূর্ণ/);
  assert.deepEqual(await readResponse(response({ body: { roomId: 'ABC123' } })), { roomId: 'ABC123' });
});

test('invalid JSON and network failures are converted to friendly Bengali guidance', async () => {
  await assert.rejects(readResponse(response({ body: '<html>not JSON</html>' })), error => error.message === setupError);
  assert.equal(friendlyError(new TypeError('Failed to fetch')), setupError);
  assert.equal(friendlyError(new Error('রুমটি পাওয়া যায়নি।')), 'রুমটি পাওয়া যায়নি।');
});
