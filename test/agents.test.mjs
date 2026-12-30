import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gateway } from '../fixtures/gateway.mjs';
import { agentFixtures } from '../fixtures/agents.mjs';
import { allowance, googleLink, Google } from '../agents/google.mjs';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { choices, GoogleChat } from '../agents/acp.mjs';
import { service } from '../agents/worker.mjs';

if (process.platform === 'linux')
  test('Google subprocess sign-in, quotas, ACP negotiation, two turns, stop and logout', async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'pp-agent-process-'));
    const file = join(dir, 'cli.cjs');
    const agent = new Google(file, dir, dir);
    t.after(async () => {
      agent.dispose();
      await rm(dir, { recursive: true, force: true });
    });
    await writeFile(file, (await readFile('fixtures/agent-cli.cjs', 'utf8')).replaceAll('\r\n', '\n'), {
      mode: 0o700,
    });
    assert.equal((await agent.status()).signedIn, false);
    const { id, url } = await agent.action('login', {});
    assert.equal(new URL(url).origin, 'https://accounts.google.com');
    await assert.rejects(agent.action('verify', { id, code: 'wrong-shape' }), /one-time code/);
    await assert.rejects(agent.action('verify', { id: 'stale', code: '4/test-only-approval' }), /expired/);
    assert.equal((await agent.action('verify', { id, code: '4/test-only-approval' })).signedIn, true);
    assert.equal((await agent.action('usage', {})).windows[0].percent, 25);
    const { model, models } = await agent.action('start', {});
    assert.equal(model, 'gemini-demo');
    assert.equal(models.length, 1);
    const read = async () => {
      for (let i = 0; i < 150; i++) {
        const state = await agent.action('read', { offset: 0 });
        if (!state.working) return state;
        await delay(20);
      }
      throw Error('Agent did not finish.');
    };
    for (const n of [1, 2]) {
      await agent.action('prompt', { model, text: 'Hi' });
      const result = await read();
      assert.equal(result.text, 'Hello ' + n);
      assert(result.denied);
    }
    await agent.action('prompt', { model, text: 'wait' });
    await agent.action('stop', {});
    assert((await read()).stopped);
    assert.equal((await agent.action('logout', {})).signedIn, false);
  });

test('agent windows require the dashboard session and same origin, independent of app keys', async (t) => {
  const { settings, events } = await agentFixtures(t);
  const g = await gateway(t, settings);
  const view = randomUUID(),
    other = randomUUID();
  const path = '/admin/agents/gemini/';
  const post = (action, data = {}) => g.json(path + action, 'POST', { view, ...data });
  assert.equal((await g.call(path + 'status', 'POST', { view })).status, 401);
  await g.setup();
  const { token } = await g.key();
  for (const name of ['gemini', 'claude']) {
    const url = '/admin/agents/' + name + '/status';
    assert.equal((await g.call(url, 'POST', { view }, token)).status, 401);
    assert.equal((await g.call(url, 'GET')).status, 404);
    assert.equal((await g.call(url, 'POST', { view: '../' })).status, 400);
    const denied = await fetch(g.origin + url, {
      method: 'OPTIONS',
      headers: { Origin: 'https://web.chatboxai.app' },
    });
    assert.equal(denied.headers.get('access-control-allow-origin'), null);
  }
  const auth = await g.call('/admin/login', 'POST', { name: 'fixture', password: 'demo-only-pass' });
  const otherCookie = auth.headers.get('set-cookie').split(';')[0];
  const secondTab = (origin) =>
    fetch(g.origin + path + 'status', {
      method: 'POST',
      headers: { cookie: otherCookie, origin, 'content-type': 'application/json' },
      body: JSON.stringify({ view }),
    });
  assert.equal((await secondTab('https://web.chatboxai.app')).status, 403);
  assert.equal((await post('status')).installed, false);
  assert.equal((await post('prepare')).installed, true);
  const signIn = await post('login');
  assert.match(signIn.qr, /^data:image\/png;base64,/);
  assert(signIn.lifetime > 0);
  assert.equal((await post('status', { view: other })).busy, true);
  assert.equal((await (await secondTab(g.origin)).json()).busy, true);
  assert.equal(
    (await g.call(path + 'verify', 'POST', { view: other, id: signIn.id, code: 'fixture-success' })).status,
    409
  );
  await post('close', { view: other });
  assert.equal((await post('verify', { id: signIn.id, code: 'fixture-success' })).signedIn, true);
  assert.equal((await post('usage')).windows[0].percent, 78);
  await post('start');
  await post('prompt', { text: 'message-is-private' });
  assert.equal((await post('read', { offset: 0 })).text, 'Reply 1 to message-is-private');
  const failure = await g.call(path + 'io', 'POST', { view });
  assert.equal(failure.status, 502);
  assert(!/Hidden vendor/.test(await failure.text()));
  assert.equal((await g.json('/admin/overview')).lifetimeCalls, 0);
  const catalog = await g.json('/v1/models', 'GET', null, token);
  assert(!catalog.data.some((m) => /gemini|claude/i.test(m.id)));
  await g.json('/admin/logout', 'POST');
  for (let i = 0; i < 50 && !events.includes('gemini closed'); i++)
    await new Promise((r) => setTimeout(r, 10));
  assert(events.includes('gemini closed'));
  for (const ext of ['', '-wal']) {
    const db = readFileSync(join(g.tmp, 'promptport.db' + ext));
    assert(!db.includes('fixture-success') && !db.includes('message-is-private'));
  }
});

test('Claude installation is opt-in, terminal data is scoped and the sandbox cannot use dashboard networking', async (t) => {
  const { settings } = await agentFixtures(t);
  const g = await gateway(t, settings);
  await g.setup();
  const path = '/admin/agents/claude/';
  const view = randomUUID();
  assert.equal((await g.call(path + 'prepare', 'POST', { view })).status, 400);
  assert.equal((await g.json(path + 'status', 'POST', { view })).installed, false);
  assert.equal((await g.json(path + 'prepare', 'POST', { view, confirmed: true })).installed, true);
  await g.json(path + 'start', 'POST', { view, cols: 80, rows: 25 });
  assert.equal(
    (await g.call(path + 'io', 'POST', { view: randomUUID(), sequence: 1, offset: 0 })).status,
    409
  );
  const output = await g.json(path + 'io', 'POST', { view, sequence: 1, offset: 0 });
  assert.match(Buffer.from(output.output, 'base64').toString(), /Welcome to Claude/);
  await g.json(path + 'replace', 'POST', { view: randomUUID() });
  assert.equal((await g.call(path + 'io', 'POST', { view })).status, 409);
  const terminal = await g.call('/terminal.html');
  const csp = terminal.headers.get('content-security-policy');
  assert.match(csp, /default-src 'none'/);
  assert.doesNotMatch(csp, /connect-src|unsafe-eval/);
  assert.doesNotMatch((await g.call('/')).headers.get('content-security-policy'), /unsafe-inline/);
  assert.equal((await g.call('/agents/worker.mjs')).status, 404);
});

test('missing isolated workers are reported without initiating installation or losing the dashboard', async (t) => {
  const g = await gateway(t, {
    PP_GEMINI_SOCKET:
      process.platform === 'win32'
        ? '\\\\.\\pipe\\no-worker-' + randomUUID()
        : '/tmp/pp-absent-' + randomUUID(),
  });
  await g.setup();
  assert.deepEqual(await g.json('/admin/agents/gemini/status', 'POST', { view: randomUUID() }), {
    unavailable: true,
  });
  assert.equal((await g.json('/admin/state')).logged, true);
});

test('Google links, quota windows and models are constrained to real agent fields', () => {
  const url =
    'https://accounts.google.com/o/oauth2/auth?redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&state=s&code_challenge=pkce';
  assert.equal(googleLink(url), url);
  for (const invalid of [
    url.replace('accounts.google.com', 'accounts.google.com.example.org'),
    url.replace('https:', 'http:'),
    url.replace('antigravity.google', 'example.org'),
    url.replace('challenge', 'unknown'),
  ])
    assert.throws(() => googleLink(invalid));
  const bucket = { window: '5h', remaining_fraction: 0.73, reset_time: '2027-01-01T00:00:00Z' };
  const report = JSON.stringify({
    command: {
      name: 'usage',
      data: {
        groups: [
          {
            name: 'Gemini',
            buckets: [
              bucket,
              bucket,
              { ...bucket, disabled: true },
              { ...bucket, remaining_fraction: 2 },
              { ...bucket, remaining_fraction: 0, window: 'weekly' },
            ],
          },
        ],
      },
    },
  });
  assert.deepEqual(
    allowance('intro\n' + report).map((w) => [w.name, w.period, w.percent]),
    [
      ['Gemini', '5 hours', 73],
      ['Gemini', 'Weekly', 0],
    ]
  );
  assert.deepEqual(allowance('bad'), []);
  const models = choices({
    configOptions: [
      {
        category: 'model',
        id: 'model',
        currentValue: 'x',
        options: [
          { value: 'x', name: 'Other vendor' },
          { value: 'y', name: 'Gemini 3' },
          { name: 'Gemini', options: [{ name: 'Fast', value: 'z' }] },
        ],
      },
    ],
  });
  assert.deepEqual(
    models.models.map((m) => m.id),
    ['y', 'z']
  );
  assert.equal(
    choices({ models: { availableModels: [{ modelId: 'gemini-xyz', name: 'Fast' }] } }).models[0].id,
    'gemini-xyz'
  );
});

test('ACP sends one interactive turn, ignores thoughts and cancels tool permission requests', async () => {
  const replies = [];
  const chat = Object.assign(Object.create(GoogleChat.prototype), {
    working: true,
    sessionId: 'example',
    text: '',
    write: (m) => replies.push(m),
  });
  const update = (sessionId, type, text) =>
    chat.receive({
      jsonrpc: '2.0',
      method: 'session/update',
      params: { sessionId, update: { sessionUpdate: type, content: { type: 'text', text } } },
    });
  update('example', 'agent_thought_chunk', 'hidden');
  update('other', 'agent_message_chunk', 'elsewhere');
  update('example', 'agent_message_chunk', 'Hi');
  update('example', 'agent_message_chunk', ' there');
  assert.equal(chat.read(2).text, ' there');
  chat.receive({ jsonrpc: '2.0', id: 10, method: 'session/request_permission', params: {} });
  assert.equal(replies[0].result.outcome.outcome, 'cancelled');
  chat.receive({ jsonrpc: '2.0', id: 11, method: 'fs/read_text_file', params: {} });
  assert.equal(replies[1].error.code, -32601);
  assert.throws(() => chat.prompt({ text: 'overlap', model: 'gemini' }));
  chat.working = false;
  chat.models = [{ id: 'gemini' }];
  assert.throws(() => chat.prompt({ text: 'Hello', model: 'other' }));
  assert.throws(() => chat.prompt({ text: '/command', model: 'gemini' }));
  const calls = [];
  chat.call = async (method, params) => {
    calls.push([method, params]);
    return { stopReason: 'end_turn' };
  };
  chat.prompt({ model: 'gemini', text: 'Hello' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(
    calls.map((c) => c[0]),
    ['session/set_model', 'session/prompt']
  );
  assert.deepEqual(calls[1][1].prompt, [{ type: 'text', text: 'Hello' }]);
});

test('closing a window also cancels in-flight sign-in and rejects the stale reply', async () => {
  let complete,
    disposed = false;
  const agent = service('gemini', { state: () => ({ installed: true }) }, () => ({
    dispose() {
      disposed = true;
    },
    action: () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  }));
  const owner = 'a'.repeat(64),
    view = randomUUID();
  const send = (action) => agent.dispatch({ owner, view, action, data: {} });
  const login = send('login');
  await send('close');
  complete({ url: 'stale' });
  await assert.rejects(login, /window closed/);
  assert(disposed);
  await assert.rejects(send('verify'), /expired/);
});
