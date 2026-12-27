import { randomUUID } from 'node:crypto';
import { fail } from './queue.mjs';
import pkg from './package.json' with { type: 'json' };

// The server authenticates HTTP requests. Only the launcher can fetch, stage
// or activate code. No URL, path or command line is accepted by this interface.
export function updateClient(stop) {
  const managed = process.env.PP_SUPERVISED === '1' && !!process.send;
  const pending = new Map();
  let status = managed ? null : { mode: 'standalone', phase: 'idle', current: pkg.version };
  let active = 0,
    draining = false;
  function drained() {
    if (draining && !active && process.connected) {
      draining = false;
      process.send({ type: 'drained' });
    }
  }
  let started;
  if (managed) {
    process.once('disconnect', stop);
    process.on('message', (m) => {
      if (m.type === 'status') {
        status = m.status;
        if (status.phase === 'idle') {
          draining = false;
          started?.();
          started = null;
        }
      }
      if (m.type === 'response') pending.get(m.id)?.(m);
      if (m.type === 'drain') {
        draining = true;
        drained();
      }
      if (m.type === 'stop') stop();
    });
  }
  function ready(listeners, announce) {
    if (!managed) return announce();
    started = announce;
    process.send({ type: 'ready', version: pkg.version, listeners });
  }
  function enter(path, method, asset) {
    // Keep the trial read-only to clients until the launcher has committed it.
    if (!status || status.phase === 'restarting') throw fail(503, 'PromptPort is restarting.', 3);
    if (method === 'GET' && (asset || path === '/admin/updates' || path === '/admin/state')) return;
    if (status.phase === 'waiting') throw fail(503, 'PromptPort is finishing requests for an update.', 5);
    active++;
    return () => {
      active--;
      drained();
    };
  }
  function request(action, { version, automatic }) {
    if (!managed || !process.connected) throw fail(503, 'Start PromptPort with its update launcher.');
    if (action === 'install' && typeof version !== 'string') throw fail(400, 'Choose a release version.');
    return new Promise((resolve, reject) => {
      const id = randomUUID();
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(fail(503, 'The update service did not respond. Refresh to check progress.'));
      }, 5000);
      pending.set(id, (m) => {
        clearTimeout(timeout);
        pending.delete(id);
        if (m.code) reject(fail(m.code, m.message));
        else resolve(m.status);
      });
      process.send({ type: 'command', id, action, version, automatic: automatic === true });
    });
  }
  return { enter, ready, request, status: () => status };
}
