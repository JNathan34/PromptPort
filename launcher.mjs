import { resolve } from 'node:path';
import { downloadRelease, newer, releaseKey, verifyRelease } from './update-package.mjs';
import { updateStore } from './update-store.mjs';
import { worker } from './update-worker.mjs';

const interval = 6 * 60 * 60 * 1000;
export async function launch({ download = downloadRelease, key = releaseKey, drainMs = 240000 } = {}) {
  process.umask(0o077);
  const mode = process.env.PP_UPDATES || 'auto';
  if (!['auto', 'manual', 'off'].includes(mode)) throw Error('PP_UPDATES must be auto, manual or off.');
  const data = resolve(process.env.PP_DATA || './data');
  const store = updateStore(import.meta.dirname, data, key);
  let app = store.current(),
    staged,
    server,
    exiting = false;
  let phase = 'idle',
    checkedAt = null,
    error = null,
    candidate = null;
  function status() {
    const { version, notes, compatible } = candidate || {};
    return {
      mode,
      phase,
      checkedAt,
      error,
      current: app.version,
      latest: version ? { version, notes, compatible, available: newer(version, app.version) } : null,
      result: store.result(),
    };
  }
  function change(next) {
    phase = next;
    server?.update(status());
  }
  function dispose(build) {
    try {
      build?.dispose();
    } catch {
      console.warn('Could not clean up temporary application files.');
    }
  }
  async function shutdown(code) {
    if (exiting) return;
    exiting = true;
    await server?.stop();
    dispose(staged);
    dispose(app);
    store.close();
    process.exit(code);
  }
  function fatal() {
    console.error('PromptPort could not start safely. Check the installed runtime and private data volume.');
    void shutdown(1);
  }
  function start(build) {
    server = worker(build, data, command, fatal, build === staged);
    return server.ready;
  }
  async function check() {
    candidate = null;
    error = null;
    try {
      const bytes = await download();
      const { version, notes, compatible } = verifyRelease(bytes, key);
      candidate = { version, notes, compatible, bytes };
    } catch (e) {
      error =
        e.message === 'Invalid release signature.'
          ? 'The release signature is invalid. Nothing was installed.'
          : 'Could not download and verify the release. Check access to GitHub and try again.';
    } finally {
      checkedAt = Date.now();
      if (!exiting) change('idle');
    }
  }
  async function install({ bytes, version }) {
    let stopped = false;
    let failure = 'Could not stage the update. Check free space and data volume permissions.';
    try {
      staged = store.prepare(bytes, version);
      failure = 'Requests are still running. Try updating again when the server is quieter.';
      change('waiting');
      await server.drain(drainMs);
      if (exiting) return;
      change('restarting');
      stopped = true;
      await server.stop();
      if (exiting) return;
      failure = 'Could not back up the database. The previous version was restarted.';
      store.begin(version);
      failure = 'The new version failed its startup checks. The previous version and database were restored.';
      await start(staged);
      if (exiting) return;
      store.finish(true, version, 'Updated successfully.');
      const old = app;
      app = staged;
      staged = null;
      change('idle');
      dispose(old);
      console.log('PromptPort updated to ' + version + '.');
    } catch {
      if (exiting) return;
      if (stopped) {
        await server.stop();
        if (exiting) return;
        store.rollback(version, failure);
        await start(app);
      } else {
        // No migration has started. Preserve availability even on a full volume.
        try {
          store.finish(false, version, failure);
        } catch {
          error = failure;
        }
      }
      dispose(staged);
      staged = null;
      if (!exiting) change('idle');
      console.warn(failure);
    }
  }
  function command({ action, version, automatic }) {
    if (mode === 'off') return { code: 403, message: 'Updates are disabled for this server.' };
    if (
      action === 'check' &&
      automatic &&
      (mode !== 'auto' || phase !== 'idle' || (checkedAt && Date.now() - checkedAt < interval))
    )
      return { status: status() };
    if (phase !== 'idle' || exiting) return { code: 409, message: 'An update operation is already running.' };
    if (action === 'check') {
      change('checking');
      setImmediate(() => check().catch(fatal));
    } else if (action === 'install') {
      if (
        !candidate ||
        version !== candidate.version ||
        !candidate.compatible ||
        !newer(version, app.version) ||
        Date.now() - checkedAt >= interval
      )
        return { code: 409, message: 'Check for a compatible newer release and try again.' };
      change('preparing');
      setImmediate(() => install(candidate).catch(fatal));
    } else return { code: 400, message: 'Unknown update operation.' };
    return { status: status() };
  }
  for (const event of ['SIGINT', 'SIGTERM']) process.on(event, () => void shutdown(0));
  try {
    await start(app);
    if (!exiting) change('idle');
  } catch {
    if (!exiting) fatal();
  }
}

if (import.meta.main) await launch();
