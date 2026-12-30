import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { worker, service } from '../agents/worker.mjs';
import { Notice } from '../agents/runtime.mjs';

// Only the vendor processes are simulated. The dashboard, cookies, private
// socket transport, owner leases and browser terminal are exercised normally.
export async function agentFixtures(t) {
  const settings = {},
    servers = [],
    events = [];
  const close = async () => {
    for (const server of servers) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  };
  t?.after(close);
  for (const provider of ['gemini', 'claude']) {
    const id = 'pp-agent-' + randomUUID();
    const socket = process.platform === 'win32' ? '\\\\.\\pipe\\' + id : join(tmpdir(), id);
    settings['PP_' + provider.toUpperCase() + '_SOCKET'] = socket;
    let installed = false,
      signedIn = false;
    const installation = {
      state: () => ({ installed, installing: false, version: 'test' }),
      prepare() {
        installed = true;
      },
    };
    const instance = service(provider, installation, () => {
      let code,
        count = 0,
        text = '',
        pending = false,
        stopped = false;
      return {
        status: async () => ({ signedIn }),
        async action(action, data) {
          events.push(provider + ' ' + action);
          if (action === 'logout') return { signedIn: (signedIn = false) };
          if (provider === 'gemini') {
            if (action === 'login') {
              code = randomUUID();
              return {
                id: code,
                expires: Date.now() + 300000,
                url: 'https://accounts.google.com/o/oauth2/auth?redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&state=fixture&code_challenge=fixture',
              };
            }
            if (action === 'verify') {
              if (!code || code !== data.id || data.code !== 'fixture-success')
                throw new Notice('Invalid test code.');
              code = null;
              return { signedIn: (signedIn = true) };
            }
            if (!signedIn) throw new Notice('Sign in first.');
            if (action === 'usage')
              return { windows: [{ name: 'Gemini', period: '5 hours', percent: 78, reset: null }] };
            if (action === 'start') {
              count = 0;
              return { models: [{ name: 'Gemini Flash', id: 'gemini-fixture' }], model: 'gemini-fixture' };
            }
            if (action === 'prompt') {
              pending = data.text === 'slow';
              text = 'Reply ' + ++count + ' to ' + data.text;
              stopped = false;
              return { working: true };
            }
            if (action === 'stop') {
              pending = false;
              stopped = true;
              return { ok: true };
            }
            if (action === 'read')
              return { text: stopped || pending ? '' : text.slice(data.offset), working: pending, stopped };
          } else {
            if (action === 'start') return { ok: true };
            if (action === 'io') {
              const output = Buffer.from(
                data.sequence === 1 ? 'Welcome to Claude Code\r\n' : data.input ? 'Received input\r\n' : ''
              );
              if (data.input) events.push('terminal input');
              return { output: output.toString('base64'), offset: data.offset + output.length, ended: false };
            }
          }
          throw Error('Hidden vendor diagnostic');
        },
        dispose() {
          events.push(provider + ' closed');
        },
      };
    });
    const server = worker(instance);
    server.listen(socket);
    await once(server, 'listening');
    servers.push(server);
  }
  return { settings, events, close };
}
