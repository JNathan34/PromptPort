import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { gateway } from '../fixtures/gateway.mjs';
import { previousProfiles } from '../fixtures/previous-profiles.mjs';

test('the provider list offers account sign-in only and no longer accepts upstream keys', async (t) => {
  const g = await gateway(t);
  assert.equal((await g.json('/admin/state')).providers, undefined);
  await g.setup();
  const { providers } = await g.json('/admin/state');
  assert.equal(providers.codex.available, true);
  for (const provider of ['gemini', 'claude']) {
    assert.equal(providers[provider].available, false);
    const add = await g.call('/admin/profiles', 'POST', { provider, name: 'Test' });
    assert.equal(add.status, 409);
    assert.match((await add.json()).error.message, /does not support account-based API access/);
    const malformed = await g.call('/admin/provider/connect', 'POST', {
      provider,
      apiKey: 'fixture-secret',
      noExtraSpend: true,
    });
    assert.equal(malformed.status, 400);
    assert(!(await malformed.text()).includes('fixture-secret'));
  }
  for (const provider of ['__proto__', 'constructor', 'unknown', null])
    assert.equal((await g.call('/admin/profiles', 'POST', { provider, name: 'Test' })).status, 400);
  assert.equal((await g.json('/admin/state')).profiles.length, 1);
  assert.equal((await g.json('/admin/provider/connect', 'POST')).code, 'TEST-ONLY');
  assert.equal((await g.json('/admin/profiles', 'POST', { name: 'Another' })).provider, 'codex');
});

test('empty 0.4.0 placeholders are hidden, take no slots and keep their original bindings', async (t) => {
  const { g, entries, data } = await previousProfiles(t, false);
  await g.setup();
  const state = await g.json('/admin/state');
  assert.deepEqual(
    state.profiles.map((p) => p.id),
    ['main']
  );
  for (let i = 1; i < state.maxProfiles; i++)
    assert.equal((await g.json('/admin/profiles', 'POST', { name: 'Work ' + i })).provider, 'codex');
  assert.equal((await g.call('/admin/profiles', 'POST', { name: 'Extra' })).status, 409);
  const db = new DatabaseSync(join(data, 'promptport.db'), { readOnly: true });
  try {
    for (const { id, provider } of entries) {
      const row = db.prepare('select provider,retired from profiles where id=?').get(id);
      assert.equal(row.provider, provider);
      assert.equal(row.retired, null);
    }
  } finally {
    db.close();
  }
});

test('inactive profiles keep exports and revocation, with no inference, rotation or fallback', async (t) => {
  const { g, entries } = await previousProfiles(t);
  await g.setup();
  const original = await g.key();
  assert.equal((await g.json('/admin/state')).profiles.length, 3);
  for (const { provider, id, token, keyId, file } of entries) {
    const admin = (path, method = 'GET', data) => g.call('/admin/' + path, method, data, null, null, id);
    const state = await (await admin('provider')).json();
    assert.deepEqual(state, { connected: false, unavailable: true, savedKey: true });
    assert.equal((await (await admin('keys')).json())[0].requests, 3);
    assert.equal((await admin('keys/' + keyId + '/usage')).status, 200);
    for (const [path, method, payload] of [
      ['provider/connect', 'POST', { provider, apiKey: 'rejected-key', noExtraSpend: true }],
      ['provider/test', 'POST'],
      ['provider/models', 'PUT', { model: 'promptport-codex' }],
      ['keys', 'POST', { name: 'bad', permissions: { mode: 'all' } }],
      ['keys/' + keyId, 'PATCH', { permissions: { mode: 'all' } }],
      ['keys/' + keyId + '/rotate', 'POST'],
      ['profiles', 'DELETE'],
    ])
      assert.equal((await admin(path, method, payload)).status, 409);
    for (const [path, method, data] of [
      ['/v1/models', 'GET'],
      ['/v1/responses', 'POST', { input: 'ping', model: 'promptport-codex' }],
      [
        '/v1/chat/completions',
        'POST',
        { messages: [{ role: 'user', content: 'hi' }], model: 'promptport-' + provider, stream: true },
      ],
    ]) {
      const response = await g.call(path, method, data, token);
      assert.equal(response.status, 409);
      assert.match((await response.json()).error.message, /does not support account-based API access/);
    }
    assert.equal(readFileSync(file, 'utf8'), 'fake-credential-never-forward');
    assert.equal((await admin('provider/disconnect', 'POST')).status, 200);
    assert(!existsSync(file));
    assert.equal((await admin('keys/' + keyId, 'DELETE')).status, 200);
    assert.equal((await g.call('/v1/models', 'GET', null, token)).status, 401);
    assert.equal((await admin('profiles', 'DELETE')).status, 200);
  }
  assert.equal((await g.json('/admin/overview')).lifetimeCalls, 0);
  const live = await g.json(
    '/v1/responses',
    'POST',
    { model: 'promptport-codex', input: 'ping' },
    original.token
  );
  assert.equal(live.output[0].content[0].text, 'PONG');
});

test('provider graphics are local, static SVGs', async (t) => {
  const g = await gateway(t);
  for (const name of ['chatgpt', 'gemini', 'claude']) {
    const r = await g.call('/' + name + '.svg');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /image\/svg\+xml/);
    const source = await r.text();
    assert.match(source, /viewBox="0 0 24 24"/);
    assert.doesNotMatch(source, /<script|<image|<foreignObject|\shref=|\son\w+=/i);
  }
  assert.equal((await g.call('/gemini.key')).status, 404);
});

test('no chat, terminal, sign-in or agent routes survive a dashboard upgrade', async (t) => {
  const g = await gateway(t);
  const index = await g.call('/');
  assert.match(index.headers.get('content-security-policy'), /frame-src 'none'/);
  assert.doesNotMatch(await index.text(), /agent-dialog|chatbox|terminal|iframe/i);
  for (const asset of [
    'agents.css',
    'agents.js',
    'gemini.js',
    'terminal.html',
    'terminal-client.js',
    'terminal.js',
    'xterm.css',
    'xterm.js',
    'fit.js',
    'web-links.js',
  ]) {
    assert.equal((await g.call('/' + asset)).status, 404);
  }
  await g.setup();
  for (const provider of ['gemini', 'claude']) {
    for (const action of ['status', 'prepare', 'login', 'verify', 'start', 'prompt', 'io', 'logout']) {
      assert.equal((await g.call('/admin/agents/' + provider + '/' + action, 'POST', {})).status, 404);
    }
    const denied = await g.call('/admin/keys', 'POST', {
      name: 'Wrong provider',
      provider,
      permissions: { mode: 'all' },
    });
    assert.equal(denied.status, 409);
    assert.doesNotMatch(await denied.text(), /pp_/);
  }
  assert.deepEqual(await g.json('/admin/keys'), []);
  const { token } = await g.json('/admin/keys', 'POST', {
    provider: 'codex',
    name: 'Supported',
    permissions: { mode: 'all' },
  });
  const models = (await g.json('/v1/models', 'GET', null, token)).data;
  assert.ok(models.some((m) => m.id === 'promptport-codex'));
  assert.ok(!models.some((m) => /gemini|claude/i.test(m.id)));
  for (const model of ['promptport-gemini', 'promptport-claude']) {
    const unsupported = await g.call(
      '/v1/chat/completions',
      'POST',
      { model, messages: [{ role: 'user', content: 'Test' }] },
      token
    );
    assert.equal(unsupported.status, 400);
  }
  assert.equal((await g.json('/admin/overview')).lifetimeCalls, 0);
});
