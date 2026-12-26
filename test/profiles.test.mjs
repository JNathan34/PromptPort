import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gateway } from '../fixtures/gateway.mjs';
import { profiles } from '../profiles.mjs';

test('existing logins, defaults, counts and keys stay on Main across repeated upgrades', async (t) => {
  const data = await mkdtemp(join(tmpdir(), 'pp-migration-'));
  const db = new DatabaseSync(':memory:');
  t.after(async () => {
    db.close();
    await rm(data, { recursive: true, force: true });
  });
  db.exec(`
 CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT);
 INSERT INTO settings VALUES('default_model','chosen'),('default_effort','high');
 CREATE TABLE keys(id TEXT PRIMARY KEY,scope TEXT);
 INSERT INTO keys VALUES('old','chat');
 CREATE TABLE day_counts(day TEXT PRIMARY KEY,completed INTEGER);
 INSERT INTO day_counts VALUES('2026-10-20',17);
 `);
  const original = profiles(db, data);
  assert.deepEqual(original.get('main').defaults(), { defaultModel: 'chosen', defaultEffort: 'high' });
  assert.equal(db.prepare('SELECT profile_id FROM keys').get().profile_id, 'main');
  assert.equal(db.prepare('SELECT completed FROM profile_counts').get().completed, 17);
  db.exec('UPDATE profile_counts SET completed=18');
  original.get('main').save('new-model', null);
  const other = original.create('Other');
  original.close();
  const restarted = profiles(db, data);
  assert.equal(restarted.get('main').defaults().defaultModel, 'new-model');
  assert.equal(restarted.get(other.id).defaults().defaultModel, 'promptport-codex');
  assert.equal(db.prepare('SELECT completed FROM profile_counts').get().completed, 18);
  restarted.close();
});

test('keys select exactly one profile, including when another profile is disconnected', async (t) => {
  const g = await gateway(t);
  await g.setup();
  const primary = await g.key();
  const other = await g.json('/admin/profiles', 'POST', { name: 'Work' });
  const call = (path, method, data) => g.call('/admin/' + path, method, data, null, null, other.id);
  const json = (path, method, data) => g.json('/admin/' + path, method, data, null, null, other.id);
  assert.equal((await call('profiles', 'POST', { name: 'work' })).status, 409);
  assert.equal((await call('profiles', 'PATCH', { name: 'Studio' })).status, 200);
  assert.equal((await g.json('/admin/state')).profiles.at(-1).name, 'Studio');
  assert.equal((await call('keys/' + primary.id + '/usage')).status, 404);
  assert.equal((await call('keys/' + primary.id, 'DELETE')).status, 404);
  assert.equal((await call('keys/' + primary.id + '/rotate', 'POST')).status, 404);
  const second = await json('keys', 'POST', { name: 'Studio app', permissions: { mode: 'all' } });
  const legacyKey = /^pp_[A-Za-z0-9_-]{43}$/;
  assert.match(primary.token, legacyKey);
  assert.doesNotMatch(second.token, legacyKey);
  assert.equal((await call('profiles', 'DELETE')).status, 409);
  assert.deepEqual(
    (await json('keys')).map((k) => k.name),
    ['Studio app']
  );
  await json('provider/models', 'PUT', { model: 'fixture-luna', reasoning_effort: 'low' });
  const body = { input: 'Hello', model: 'promptport-codex' };
  // Clients cannot switch the account by setting an admin header.
  const a = await g.json('/v1/responses', 'POST', body, primary.token, null, other.id);
  const b = await g.json('/v1/responses', 'POST', body, second.token, null, 'main');
  assert.equal(a.output[0].content[0].text, 'PONG');
  assert.equal(b.output[0].content[0].text, 'MODEL fixture-luna EFFORT low');
  for (const stats of [await json('overview'), await g.json('/admin/overview')]) {
    assert.equal(stats.activity.at(-1).requests, 1);
    assert.equal(stats.lifetimeCalls, 1);
    assert.equal(stats.tokensToday.reportedTurns, 1);
    assert.equal(stats.activeKeys, 1);
  }
  await json('provider/disconnect', 'POST');
  const rotated = await json('keys/' + second.id + '/rotate', 'POST');
  assert.doesNotMatch(rotated.token, legacyKey);
  assert.equal((await g.call('/v1/responses', 'POST', body, second.token)).status, 401);
  second.token = rotated.token;
  assert.equal((await g.call('/v1/responses', 'POST', body, second.token)).status, 503);
  assert.equal((await g.call('/v1/responses', 'POST', body, primary.token)).status, 200);
  await json('keys/' + second.id, 'DELETE');
  await json('profiles', 'DELETE');
  assert.equal((await call('keys')).status, 404);
  assert.equal((await g.call('/admin/profiles', 'DELETE')).status, 409);
  assert.equal((await g.json('/admin/state')).profiles.length, 1);
});
