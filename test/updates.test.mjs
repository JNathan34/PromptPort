import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { sources, updateFixture } from '../fixtures/updates.mjs';
import { pack } from '../scripts/release.mjs';
import { newer, stable, verifyRelease } from '../update-package.mjs';
import pkg from '../package.json' with { type: 'json' };

const next = '70.0.1',
  later = '70.0.2';
const install = '/admin/updates/install',
  updates = '/admin/updates';
const request = (input) => ({ model: 'promptport-codex', input });

test('signed releases enforce trust, stable versions, allowed files and runtime compatibility', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const files = sources(next);
  const sign = (overrides, rev) => pack({ ...files, ...overrides }, 'Notes', privateKey, rev);
  assert.equal(verifyRelease(sign(), publicKey).compatible, true);
  assert.equal(verifyRelease(sign({}, 9999), publicKey).compatible, false);
  assert.throws(() => verifyRelease(sign()), /signature/);
  assert.throws(() => verifyRelease(Buffer.alloc(2097153), publicKey), /size/);
  for (const name of [
    'public/../server.mjs',
    'launcher.mjs',
    '/tmp/run.js',
    'public\\a.js',
    'update-store.mjs',
  ])
    assert.throws(() => verifyRelease(sign({ [name]: 'x' }), publicKey), /Unexpected/);
  const lock = JSON.parse(files['package-lock.json']);
  lock.packages['node_modules/qrcode'].version = '999';
  assert.equal(verifyRelease(sign({ 'package-lock.json': JSON.stringify(lock) }), publicKey).compatible, false);
  for (const bad of ['v1', '01.0.1', '2.1.0-beta', '../1.0.0', '10000000.1.1', undefined])
    assert.ok(!stable(bad));
  assert.ok(newer('1.10.0', '1.9.9'));
  assert.ok(!newer('1.2.1', '1.2.1'));
});

test('updates require an admin, same origin and the exact newer, compatible release', async (t) => {
  const g = await updateFixture(t);
  assert.equal((await g.call(updates)).status, 401);
  assert.equal((await g.call(install, 'POST', { version: next })).status, 401);
  await g.setup();
  const setup = await g.call('/admin/login', 'POST', { name: 'fixture', password: 'demo-only-pass' });
  const cookie = setup.headers.get('set-cookie').split(';')[0];
  for (const path of [install, updates + '/check']) {
    const r = await fetch(g.origin + path, {
      method: 'POST',
      headers: { cookie, origin: 'https://wrong.example', 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(r.status, 403);
  }
  assert.equal((await g.json(updates + '/check', 'POST', { automatic: true })).checkedAt, null);
  assert.equal((await g.call(install, 'POST', { version: next })).status, 409);
  g.offer('0.0.1');
  assert.equal((await g.check()).latest.available, false);
  assert.equal((await g.call(install, 'POST', { version: '0.0.1' })).status, 409);
  g.offer(next, {}, 999);
  assert.equal((await g.check()).latest.compatible, false);
  assert.equal((await g.call(install, 'POST', { version: next })).status, 409);
  g.offer(next);
  assert.equal((await g.check()).latest.version, next);
  assert.equal((await g.call(install, 'POST', { version: later })).status, 409);
  const path = join(g.tmp, 'feed.json');
  const envelope = JSON.parse(readFileSync(path));
  envelope.signature = Buffer.alloc(64).toString('base64');
  writeFileSync(path, JSON.stringify(envelope));
  const bad = await g.check();
  assert.match(bad.error, /signature/);
  assert.equal(bad.latest, null);
  assert.equal((await g.call(install, 'POST', { version: next })).status, 409);
  assert.equal((await g.json('/healthz')).version, pkg.version);
});

test('a signed update drains the queue, preserves keys and sessions, and survives a full restart', async (t) => {
  const g = await updateFixture(t);
  await g.setup();
  const { token } = await g.key();
  const ac = new AbortController();
  const held = g.call('/v1/responses', 'POST', request('hold'), token, ac.signal);
  await g.waitForQueue(1, 0);
  const queued = g.json('/v1/responses', 'POST', request('ping'), token);
  await g.waitForQueue(1, 1);
  g.offer(next);
  assert.ok((await g.check()).latest.available);
  assert.equal((await g.call(install, 'POST', { version: next })).status, 202);
  await g.waitFor((s) => s.phase === 'waiting');
  assert.equal((await g.call(install, 'POST', { version: next })).status, 503);
  const declined = await g.call('/v1/responses', 'POST', request('ping'), token);
  assert.equal(declined.status, 503);
  assert.ok(declined.headers.get('retry-after'));
  ac.abort();
  await assert.rejects(held, { name: 'AbortError' });
  assert.equal((await queued).status, 'completed');
  const done = await g.waitFor((s) => s.phase === 'idle' && s.result);
  assert.equal(done.current, next, done.result.message);
  assert.ok(done.result.ok);
  assert.ok(existsSync(join(g.tmp, '.updates', 'previous.db')));
  assert.equal((await g.json('/admin/overview')).lifetimeCalls, 1);
  await g.stop();
  await g.start();
  assert.equal((await g.json('/admin/state')).version, next);
  assert.equal((await g.json('/v1/responses', 'POST', request('ping'), token)).status, 'completed');
  assert.equal((await g.json('/admin/overview')).lifetimeCalls, 2);

  // The failed release writes to SQLite before crashing, so only a real
  // restoration will recover the administrator, key and usage history.
  g.offer(later, {
    'server.mjs': [
      "import { DatabaseSync } from 'node:sqlite';",
      "const db = new DatabaseSync(process.env.PP_DATA + '/promptport.db');",
      "db.exec('DELETE FROM admin; DELETE FROM sessions; DELETE FROM keys; DELETE FROM profile_counts');",
      'db.close(); process.exit(1);',
    ].join('\n'),
  });
  await g.check();
  await g.json(install, 'POST', { version: later });
  const restored = await g.waitFor((s) => s.phase === 'idle' && s.result?.version === later);
  assert.equal(restored.result.ok, false);
  assert.match(restored.result.message, /restored/);
  assert.equal(restored.current, next);
  assert.equal((await g.json('/admin/overview')).lifetimeCalls, 2);
  assert.equal((await g.json('/v1/responses', 'POST', request('again'), token)).status, 'completed');
});

test('an interrupted trial restores its snapshot before serving any traffic', async (t) => {
  const g = await updateFixture(t);
  await g.setup();
  await g.stop();
  const dir = join(g.tmp, '.updates');
  const db = new DatabaseSync(join(g.tmp, 'promptport.db'));
  db.prepare('VACUUM INTO ?').run(join(dir, 'previous.db'));
  db.exec('DELETE FROM admin; DELETE FROM sessions');
  db.close();
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ trial: next }));
  await g.start();
  const status = await g.json(updates);
  assert.equal(status.current, pkg.version);
  assert.match(status.result.message, /interrupted/);
  assert.equal((await g.json('/admin/state')).configured, true);
});

test('disabled servers never check or install', async (t) => {
  const g = await updateFixture(t, { PP_UPDATES: 'off' });
  await g.setup();
  assert.equal((await g.json(updates)).mode, 'off');
  assert.equal((await g.call(updates + '/check', 'POST', {})).status, 403);
  assert.equal((await g.call(install, 'POST', { version: next })).status, 403);
});

test('a drain timeout leaves the current process, database and pending request intact', async (t) => {
  const g = await updateFixture(t, { TEST_DRAIN_MS: '300' });
  await g.setup();
  const { token } = await g.key();
  g.offer(next);
  await g.check();
  const ac = new AbortController();
  const inFlight = g.call('/v1/responses', 'POST', request('hold'), token, ac.signal);
  await g.waitForQueue(1, 0);
  await g.json(install, 'POST', { version: next });
  const state = await g.waitFor((s) => s.phase === 'idle' && s.result);
  assert.equal(state.current, pkg.version);
  assert.match(state.result.message, /still running/);
  assert.equal(existsSync(join(g.tmp, '.updates', 'previous.db')), false);
  assert.equal((await g.json('/admin/queue')).active, 1);
  ac.abort();
  await assert.rejects(inFlight, { name: 'AbortError' });
  await g.waitForQueue(0, 0);
  assert.equal((await g.json('/v1/responses', 'POST', request('ping'), token)).status, 'completed');
});

test('automatic checks share a cache, recover from offline checks, and never auto-install', async (t) => {
  const g = await updateFixture(t, { PP_UPDATES: 'auto' });
  await g.setup();
  const auto = () => g.json(updates + '/check', 'POST', { automatic: true });
  assert.equal((await auto()).phase, 'checking');
  const offline = await g.waitFor((s) => s.phase === 'idle');
  assert.ok(offline.error);
  g.offer(next);
  assert.equal((await auto()).checkedAt, offline.checkedAt);
  const online = await g.check();
  assert.equal(online.latest.version, next);
  assert.equal(online.error, null);
  g.offer(later);
  const cached = await auto();
  assert.equal(cached.latest.version, next);
  assert.equal(cached.current, pkg.version);
  assert.equal(cached.result, null);
  assert.equal((await g.check()).latest.version, later);
  assert.equal((await g.json('/admin/state')).version, pkg.version);
});
