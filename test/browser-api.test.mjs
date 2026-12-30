import test from 'node:test';
import assert from 'node:assert/strict';
import { gateway } from '../fixtures/gateway.mjs';

const web = 'https://web.chatboxai.app';
const chat = '/v1/chat/completions';
const paths = [
  ['/v1/models', 'GET'],
  [chat, 'POST'],
  ['/v1/responses', 'POST'],
];

function preflight(g, path, method, origin = web) {
  return fetch(g.origin + path, {
    method: 'OPTIONS',
    headers: {
      origin,
      'access-control-request-method': method,
      'access-control-request-headers': 'authorization,content-type,x-stainless-lang',
    },
  });
}

test('Chatbox preflights are anonymous, but actual calls always need an API key', async (t) => {
  const g = await gateway(t);
  await g.setup();
  for (const [path, method] of paths) {
    const options = await preflight(g, path, method);
    assert.equal(options.status, 204);
    assert.equal(options.headers.get('access-control-allow-origin'), web);
    assert.equal(options.headers.get('access-control-allow-methods'), method);
    assert.match(options.headers.get('access-control-allow-headers'), /authorization/i);
    assert.equal(options.headers.has('access-control-allow-credentials'), false);
    // g.call includes the signed-in dashboard cookie when no token is supplied.
    assert.equal((await g.call(path, method)).status, 401);
    const denied = await fetch(g.origin + path, { method, headers: { origin: web } });
    assert.equal(denied.status, 401);
    assert.equal(denied.headers.get('access-control-allow-origin'), web);
    assert.match(denied.headers.get('www-authenticate'), /^Bearer /);
    assert.match((await denied.json()).error.message, /key/i);
  }
  assert.equal((await preflight(g, chat, 'DELETE')).status, 405);
  for (const result of [
    await preflight(g, '/admin/keys', 'POST'),
    await preflight(g, '/admin/setup', 'POST'),
    await preflight(g, '/v1/models', 'GET', web + '.example.org'),
    await preflight(g, chat, 'POST', 'null'),
    await fetch(g.origin + '/admin/state', { headers: { origin: web } }),
  ])
    assert.equal(result.headers.has('access-control-allow-origin'), false);
});

test('bearer clients can read success, scope, validation, retry and revoked-key responses', async (t) => {
  const g = await gateway(t);
  await g.setup();
  const { id, token } = await g.key();
  const headers = { authorization: 'bearer  ' + token, origin: web, 'content-type': 'application/json' };
  const models = await fetch(g.origin + '/v1/models/?client=test', { headers });
  assert.equal(models.status, 200);
  assert.equal(models.headers.get('access-control-allow-origin'), web);
  assert.equal((await models.json()).data[0].id, 'promptport-codex');
  for (const auth of ['Basic ' + token, 'Bearer ' + token.toUpperCase(), 'Bearer ' + token + ' extra']) {
    const bad = await fetch(g.origin + '/v1/models', { headers: { authorization: auth } });
    assert.equal(bad.status, 401);
  }
  const post = (content) =>
    fetch(g.origin + chat + '/', {
      method: 'POST',
      headers,
      body: JSON.stringify({ model: 'promptport-codex', messages: [{ role: 'user', content }] }),
    });
  const retry = await post('limited');
  assert.equal(retry.status, 429);
  assert.equal(retry.headers.get('retry-after'), '30');
  assert.match(retry.headers.get('access-control-expose-headers'), /retry-after/i);
  const invalid = await post(null);
  assert.equal(invalid.status, 400);
  assert.equal(invalid.headers.get('access-control-allow-origin'), web);
  await g.json('/admin/keys/' + id, 'PATCH', { permissions: { mode: 'read_only' } });
  const denied = await post('Hi');
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get('access-control-allow-origin'), web);
  await g.json('/admin/keys/' + id, 'DELETE');
  const revoked = await post('Hi');
  assert.equal(revoked.status, 401);
  assert.equal(revoked.headers.get('access-control-allow-origin'), web);
});

test('browser origins can be replaced or disabled without blocking server clients', async (t) => {
  const origin = 'https://client.example.org:8443';
  const g = await gateway(t, { PP_BROWSER_ORIGINS: 'https://other.example.org, ' + origin + '/' });
  assert.equal((await preflight(g, chat, 'POST', origin)).status, 204);
  assert.equal((await preflight(g, chat, 'POST', 'https://client.example.org')).status, 403);
  assert.equal((await preflight(g, chat, 'POST')).status, 403);
  const off = await gateway(t, { PP_BROWSER_ORIGINS: '' });
  assert.equal((await preflight(off, chat, 'POST')).status, 403);
  await off.setup();
  const { token } = await off.key();
  const r = await fetch(off.origin + '/v1/models', { headers: { authorization: 'Bearer ' + token } });
  assert.equal(r.status, 200);
  assert.equal(r.headers.has('access-control-allow-origin'), false);
});
