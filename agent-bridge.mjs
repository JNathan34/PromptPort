import { request } from 'node:http';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import QR from 'qrcode';
import { fail } from './queue.mjs';

export const terminalAssets = new Map(
  [
    ['/xterm.js', 'xterm/lib/xterm.js'],
    ['/xterm.css', 'xterm/css/xterm.css'],
    ['/fit.js', 'addon-fit/lib/addon-fit.js'],
    ['/web-links.js', 'addon-web-links/lib/addon-web-links.js'],
  ].map(([url, file]) => [
    url,
    join(process.env.PP_TERMINAL_DIR || join(process.cwd(), 'agents/terminal/node_modules/@xterm'), file),
  ])
);

export const agentPath =
  /^\/admin\/agents\/(gemini|claude)\/(status|replace|prepare|progress|login|verify|start|prompt|read|stop|usage|io|logout|close)$/;
function contact(provider, payload) {
  const socketPath =
    process.env['PP_' + provider.toUpperCase() + '_SOCKET'] || '/run/promptport/' + provider + '/agent.sock';
  return new Promise((resolve, reject) => {
    const req = request(
      {
        socketPath,
        path: '/',
        method: 'POST',
        agent: false,
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(75000),
      },
      (res) => {
        let size = 0;
        const chunks = [];
        res.on('error', reject);
        res.on('data', (chunk) => {
          size += chunk.length;
          if (size > 240000) res.destroy(Error('Agent response too large.'));
          else chunks.push(chunk);
        });
        res.on('end', () => {
          try {
            const response = JSON.parse(Buffer.concat(chunks));
            if (res.statusCode !== 200) {
              const message =
                typeof response?.error === 'string' && response.error.length < 220
                  ? response.error
                  : 'The agent could not finish that action.';
              return reject(
                fail(res.statusCode >= 400 && res.statusCode < 600 ? res.statusCode : 502, message)
              );
            }
            resolve(response);
          } catch {
            reject(Error('Invalid agent reply.'));
          }
        });
      }
    );
    req.on('error', reject);
    req.end(JSON.stringify(payload));
  });
}

const owner = (provider, id) =>
  createHash('sha256')
    .update('agent/' + provider + '/' + id)
    .digest('hex');
export function endAgents(id) {
  for (const provider of ['gemini', 'claude'])
    void contact(provider, { owner: owner(provider, id), action: 'end' }).catch(() => {});
}

export async function agentAction(id, provider, action, { view, ...data }) {
  if (typeof view !== 'string' || !/^[0-9a-f-]{36}$/.test(view))
    throw fail(400, 'Reopen the agent from Providers.');
  let result;
  try {
    result = await contact(provider, { view, data, action, owner: owner(provider, id) });
  } catch (e) {
    if (e.status) throw e;
    if (action === 'status' && ['ENOENT', 'ECONNREFUSED', 'EACCES'].includes(e.code))
      return { unavailable: true };
    throw fail(503, 'Could not reach the agent. Check its Docker service and try again.');
  }
  if (provider === 'gemini' && action === 'login') {
    const url = URL.parse(result.url);
    if (
      !url ||
      url.origin !== 'https://accounts.google.com' ||
      url.username ||
      url.password ||
      !/^\/o\/oauth2\/(v2\/)?auth$/.test(url.pathname) ||
      url.searchParams.get('redirect_uri') !== 'https://antigravity.google/oauth-callback'
    )
      throw fail(502, 'Unexpected Google sign-in address. Start sign-in again.');
    // Generate this locally. Sign-in links never go to a QR-code service.
    result.qr = await QR.toDataURL(url.href, { margin: 3, width: 384 }).catch(() => null);
    result.lifetime = Math.max(0, result.expires - Date.now());
  }
  return result;
}
