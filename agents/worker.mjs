import { createServer } from 'node:http';
import { chmodSync, rmSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { Notice, requireInput, runtime } from './runtime.mjs';
import { Google } from './google.mjs';
import { Claude } from './claude.mjs';

// One personal dashboard, one account per agent, one active window per account.
// A browser tab only knows its own random view ID. The server adds the owner.
export function service(
  provider,
  installation = runtime(provider),
  create = (file) => (provider === 'gemini' ? new Google(file) : new Claude(file))
) {
  let active;
  const drop = () => {
    if (!active) return;
    clearTimeout(active.timer);
    active.agent.dispose();
    active = null;
  };
  function keepAlive(view) {
    clearTimeout(view.timer);
    view.timer = setTimeout(drop, 15 * 60000);
    view.timer.unref();
  }
  async function dispatch({ owner, view, action, data }) {
    requireInput(/^[a-f0-9]{64}$/.test(owner) && typeof action === 'string', 'Invalid session.');
    if (action === 'end') {
      if (active?.owner === owner) drop();
      return { ok: true };
    }
    requireInput(
      typeof view === 'string' && /^[a-f0-9-]{36}$/.test(view) && data && typeof data === 'object',
      'Invalid window.'
    );
    const owns = active?.owner === owner && active.view === view;
    if (action === 'close') {
      if (owns) drop();
      return { ok: true };
    }
    const info = installation.state();
    if (active && !owns) {
      if (action === 'status') return { ...info, busy: true };
      if (action === 'replace') drop();
      else throw new Notice('The agent is open in another window. Close it first.', 409);
    }
    if (action === 'prepare') {
      requireInput(
        provider !== 'claude' || data.confirmed === true,
        'Review Anthropic’s requirements before installing Claude Code.'
      );
      installation.prepare();
      return installation.state();
    }
    if (action === 'progress') return info;
    const status = action === 'status' || action === 'replace';
    if (!info.installed && status) return info;
    requireInput(info.installed, 'Install this agent first.', 409);
    if (!active) {
      requireInput(
        status || ['login', 'start', 'logout', 'usage'].includes(action),
        'Your agent window expired. Reopen it from Providers.',
        409
      );
      active = { owner, view, agent: create(installation.file) };
    }
    const handle = active;
    requireInput(!handle.running, 'Wait for the current action to finish.', 409);
    keepAlive(handle);
    handle.running = true;
    try {
      const result = status
        ? { ...info, ...(await handle.agent.status()) }
        : await handle.agent.action(action, data);
      requireInput(handle === active, 'Your agent window closed.', 409);
      return result;
    } finally {
      handle.running = false;
      if (handle === active && status && !owns) drop();
    }
  }
  return { dispatch, close: drop };
}

export function worker(agent) {
  const server = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    try {
      requireInput(req.method === 'POST' && req.url === '/', 'Invalid request.');
      let bytes = 0;
      const chunks = [];
      for await (const chunk of req) {
        bytes += chunk.length;
        requireInput(bytes <= 132000, 'Request too large.', 413);
        chunks.push(chunk);
      }
      const result = await agent.dispatch(JSON.parse(Buffer.concat(chunks)));
      res.end(JSON.stringify(result));
    } catch (error) {
      // Never return raw CLI errors, stderr, settings, or the sign-in code.
      const safe = error instanceof Notice;
      res.statusCode = safe ? error.status : 502;
      res.end(
        JSON.stringify({
          error: safe ? error.message : 'The agent could not finish. Check the connection and try again.',
        })
      );
    }
  });
  server.on('close', agent.close);
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.umask(0o077);
  const provider = process.env.PP_AGENT;
  if (!['gemini', 'claude'].includes(provider)) throw Error('Choose a supported agent.');
  const socket = '/link/agent.sock';
  const agent = service(provider);
  const server = worker(agent);
  rmSync(socket, { force: true });
  server.listen(socket, () => chmodSync(socket, 0o600));
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.once(signal, () => {
      agent.close();
      server.close();
      server.closeAllConnections();
    });
}
