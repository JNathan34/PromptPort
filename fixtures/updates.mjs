import { generateKeyPairSync } from 'node:crypto';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { fork } from 'node:child_process';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { appFile } from '../update-package.mjs';
import { pack } from '../scripts/release.mjs';
import { client } from './gateway.mjs';

const root = resolve(import.meta.dirname, '..');
export function sources(version) {
  const files = {};
  const paths = [...readdirSync(root), ...readdirSync(join(root, 'public')).map((n) => 'public/' + n)];
  for (const path of paths.filter(appFile)) files[path] = readFileSync(join(root, path), 'utf8');
  for (const file of ['package.json', 'package-lock.json']) {
    const data = JSON.parse(files[file]);
    data.version = version;
    if (data.packages) data.packages[''].version = version;
    files[file] = JSON.stringify(data);
  }
  return files;
}

export async function updateFixture(t, settings = {}) {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise((r) => probe.close(r));
  const api = client('http://127.0.0.1:' + port);
  const tmp = mkdtempSync(join(tmpdir(), 'pp-updates-'));
  const keys = generateKeyPairSync('ed25519');
  writeFileSync(join(tmp, 'fixture.pub'), keys.publicKey.export({ format: 'pem', type: 'spki' }));
  let host,
    logs = '';
  function offer(version, overrides = {}, revision) {
    const files = { ...sources(version), ...overrides };
    const notes = 'Improved streaming reliability and clearer connection settings.';
    writeFileSync(join(tmp, 'feed.json'), pack(files, notes, keys.privateKey, revision));
  }
  async function waitFor(test, ms = 16000) {
    const until = Date.now() + ms;
    let current;
    while (Date.now() < until) {
      if (host.exitCode !== null || host.signalCode) break;
      try {
        current = await api.json('/admin/updates');
        if (test(current)) return current;
      } catch {}
      await delay(40);
    }
    throw Error('Did not reach expected state: ' + JSON.stringify(current) + '\n' + logs);
  }
  async function check() {
    await api.json('/admin/updates/check', 'POST', {});
    return waitFor((s) => s.phase === 'idle');
  }
  async function start() {
    host = fork(join(root, 'fixtures', 'update-host.mjs'), [], {
      silent: true,
      execArgv: [],
      env: {
        ...process.env,
        PP_DATA: tmp,
        PP_UPDATES: 'manual',
        PP_BIND: '127.0.0.1',
        PP_LAN_ORIGIN: '',
        PP_LOCAL_PORT: String(port),
        PORT: '0',
        PP_ORIGIN: 'https://fixture.example',
        CODEX_BIN: join(root, 'fixtures', 'codex.cjs'),
        ...settings,
      },
    });
    host.stdout.on('data', (chunk) => {
      logs += chunk;
    });
    host.stderr.on('data', (chunk) => {
      logs += chunk;
    });
    await Promise.race([
      once(host.stdout, 'data', { signal: AbortSignal.timeout(15000) }),
      once(host, 'exit').then(() => {
        throw Error('Launcher stopped: ' + logs);
      }),
    ]);
  }
  async function stop() {
    if (host && host.exitCode === null && !host.signalCode) {
      const exited = once(host, 'exit', { signal: AbortSignal.timeout(12000) });
      host.send('stop');
      await exited;
    }
  }
  async function close() {
    await stop();
    rmSync(tmp, { recursive: true, force: true, maxRetries: 4 });
  }
  t?.after(close);
  try {
    await start();
  } catch (e) {
    if (!t) await close();
    throw e;
  }
  return { ...api, tmp, offer, waitFor, check, stop, start, close };
}
