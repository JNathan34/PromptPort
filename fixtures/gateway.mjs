import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

export const providerFixture = {
  NODE_OPTIONS: '--import=' + new URL('./provider-api.mjs', import.meta.url).href,
};

export async function gateway(t, settings = {}) {
  const tmp = await mkdtemp(join(tmpdir(), 'pp-fixture-'));
  const p = spawn(process.execPath, ['server.mjs'], {
    env: {
      ...process.env,
      PP_BIND: '127.0.0.1',
      PORT: '8787',
      PP_LOCAL_PORT: '0',
      PP_DATA: tmp,
      PP_ORIGIN: '',
      PP_LAN_ORIGIN: '',
      PP_BROWSER_ORIGINS: undefined,
      CODEX_BIN: join(process.cwd(), 'fixtures', 'codex.cjs'),
      PP_CONCURRENCY: '1',
      PP_QUEUE_SIZE: '8',
      PP_QUEUE_TIMEOUT_MS: '30000',
      ...settings,
    },
  });
  let origin;
  const close = async () => {
    if (p.exitCode === null && p.signalCode === null) {
      const exited = once(p, 'exit');
      p.kill();
      await exited;
    }
    await rm(tmp, { recursive: true, force: true, maxRetries: 3 });
  };
  t?.after(close);
  try {
    const line = await Promise.race([
      once(p.stdout, 'data', { signal: AbortSignal.timeout(8000) }).then(([buf]) => buf.toString()),
      once(p, 'exit').then(() => {
        throw Error('Gateway stopped during startup');
      }),
    ]);
    const port = line.match(/local access ready on port (\d+)/)?.[1];
    if (!port) throw Error('Gateway did not report a local port');
    origin = 'http://127.0.0.1:' + port;
  } catch (e) {
    if (!t) await close();
    throw e;
  }
  return { ...client(origin), close, tmp };
}

export function client(origin) {
  let cookie = '';
  function call(path, method = 'GET', data, token, signal, profile = 'main') {
    return fetch(origin + path, {
      method,
      signal,
      headers: {
        origin,
        'x-promptport-profile': profile,
        ...(token ? { authorization: 'Bearer ' + token } : cookie ? { cookie } : {}),
        ...(data ? { 'content-type': 'application/json' } : {}),
      },
      ...(data ? { body: JSON.stringify(data) } : {}),
    });
  }
  async function json(...args) {
    const r = await call(...args);
    if (!r.ok) throw Error('Unexpected HTTP ' + r.status + ' on ' + args[0] + ': ' + (await r.text()));
    return r.json();
  }
  async function setup() {
    const r = await call('/admin/setup', 'POST', { name: 'fixture', password: 'demo-only-pass' });
    if (!r.ok) throw Error('Setup failed');
    cookie = r.headers.get('set-cookie').split(';')[0];
  }
  async function key(name = 'Fixture', permissions = { mode: 'all' }) {
    return json('/admin/keys', 'POST', { name, permissions });
  }
  async function waitForQueue(active, waiting) {
    for (let i = 0; i < 200; i++) {
      const q = await json('/admin/queue');
      if (q.active === active && q.waiting === waiting) return q;
      await delay(15);
    }
    throw Error('Queue did not reach expected state');
  }
  return { origin, call, json, setup, key, waitForQueue };
}
