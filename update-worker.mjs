import { fork } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

async function probe({ address, port }, version) {
  const host = address === '0.0.0.0' ? '127.0.0.1' : address === '::' ? '::1' : address;
  const url = 'http://' + (host.includes(':') ? '[' + host + ']' : host) + ':' + port + '/healthz';
  const r = await fetch(url, {
    redirect: 'error',
    headers: { connection: 'close' },
    signal: AbortSignal.timeout(5000),
  });
  const health = await r.json();
  if (!r.ok || health.ok !== true || health.version !== version)
    throw Error('Listener failed its health check.');
}

export function worker(app, data, onCommand, onCrash, trial) {
  const events = new EventEmitter();
  const child = fork(join(app.path, 'server.mjs'), [], {
    cwd: import.meta.dirname,
    env: { ...process.env, PP_DATA: data, PP_SUPERVISED: '1' },
    execArgv: [],
  });
  let running = false,
    stopping = false;
  const exited = new Promise((resolve) => {
    child.once('close', () => {
      resolve();
      events.emit('exit');
      if (running && !stopping) onCrash();
    });
  });
  child.on('error', () => events.emit('exit'));
  function send(message) {
    if (child.connected) child.send(message, () => {});
  }
  child.on('message', (m) => {
    if (m.type === 'command' && running && !stopping) {
      const result = onCommand(m);
      send({ type: 'response', id: m.id, ...result });
    } else if (m.type === 'ready' || m.type === 'drained') events.emit(m.type, m);
  });
  async function wait(type, ms) {
    if (!child.connected) throw Error('Server exited.');
    const abort = new AbortController();
    const opts = { signal: AbortSignal.any([abort.signal, AbortSignal.timeout(ms)]) };
    try {
      const [message] = await Promise.race([once(events, type, opts), once(events, 'exit', opts)]);
      if (!message) throw Error('Server exited.');
      return message;
    } finally {
      abort.abort();
    }
  }
  const ready = wait('ready', 30000).then(async (message) => {
    const expected = process.env.PP_ORIGIN ? 2 : 1;
    if (message.version !== app.version || message.listeners?.length !== expected)
      throw Error('Unexpected server version or listeners.');
    const check = () => Promise.all(message.listeners.map((addr) => probe(addr, app.version)));
    await check();
    if (trial) {
      // Catch a process that briefly opens its ports then dies during startup.
      await delay(900);
      await check();
    }
    if (!child.connected) throw Error('Server stopped during startup.');
  });
  function update(status) {
    if (!child.connected || stopping) return;
    running = true;
    send({ type: 'status', status });
  }
  async function drain(ms) {
    const drained = wait('drained', ms);
    send({ type: 'drain' });
    await drained;
  }
  async function stop() {
    if (!stopping) {
      stopping = true;
      send({ type: 'stop' });
      const kill = setTimeout(() => child.kill('SIGKILL'), 6000);
      await exited;
      clearTimeout(kill);
    } else await exited;
  }
  return { ready, update, drain, stop };
}
