import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { Notice, requireInput, run, stopProcess } from './runtime.mjs';
import { GoogleChat } from './acp.mjs';

export function allowance(output) {
  for (const line of [output, ...output.split('\n')]) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      continue;
    }
    const groups = message?.command?.data?.groups;
    if (message?.command?.name !== 'usage' || !Array.isArray(groups)) continue;
    const windows = [];
    for (const group of groups) {
      if (!Array.isArray(group?.buckets)) continue;
      for (const bucket of group.buckets) {
        const left = bucket?.remaining_fraction;
        if (bucket?.disabled || !Number.isFinite(left) || left < 0 || left > 1) continue;
        const name = String(group.name || bucket.id || 'Antigravity').slice(0, 80);
        const period = { '5h': '5 hours', weekly: 'Weekly', daily: 'Daily' }[bucket.window];
        const reset = Date.parse(bucket.reset_time);
        const window = {
          name,
          period: typeof period === 'string' ? period : '',
          percent: Math.round(left * 100),
          reset: Number.isFinite(reset) ? reset : null,
        };
        if (
          !windows.some(
            (w) =>
              w.name === name &&
              w.period === window.period &&
              w.reset === window.reset &&
              w.percent === window.percent
          )
        )
          windows.push(window);
        if (windows.length === 16) return windows;
      }
    }
    return windows;
  }
  return [];
}

export function googleLink(raw) {
  try {
    const url = new URL(raw);
    if (
      raw.length < 4096 &&
      url.origin === 'https://accounts.google.com' &&
      !url.username &&
      !url.password &&
      /^\/o\/oauth2\/(v2\/)?auth$/.test(url.pathname) &&
      url.searchParams.get('redirect_uri') === 'https://antigravity.google/oauth-callback' &&
      url.searchParams.has('code_challenge') &&
      url.searchParams.has('state')
    )
      return url.href;
  } catch {}
  throw new Notice('Google returned an unexpected sign-in link. Update the agent and try again.', 502);
}

function signIn(file) {
  const proc = spawn(file, ['--no-server', 'login', '--no-browser'], {
    stdio: ['pipe', 'pipe', 'ignore'],
    detached: true,
  });
  const id = randomUUID(),
    expires = Date.now() + 300000;
  const expired = () => new Notice('The Google link expired. Start sign-in again.', 409);
  const ended = new Promise((resolve) => {
    proc.once('error', () => resolve(false));
    proc.once('close', (code) => resolve(code === 0));
  });
  proc.stdin.on('error', () => {});
  const expire = setTimeout(() => stopProcess(proc), expires - Date.now());
  ended.then(() => clearTimeout(expire));
  let used = false;
  return {
    close: () => stopProcess(proc),
    async link() {
      let buffer = '';
      const timer = setTimeout(() => stopProcess(proc), 20000);
      try {
        return await new Promise((resolve, reject) => {
          const read = (data) => {
            buffer += data.toString('utf8');
            if (buffer.length > 16384) return reject(expired());
            const match = buffer.match(/https:\/\/accounts\.google\.com\/[^\s\x1b]+(?=\s)/);
            if (!match) return;
            proc.stdout.off('data', read);
            try {
              resolve({ url: googleLink(match[0]), expires, id });
            } catch (e) {
              reject(e);
            }
            buffer = '';
          };
          proc.stdout.on('data', read);
          ended.then(() =>
            reject(new Notice('Google sign-in could not start. Check your connection and try again.', 502))
          );
        });
      } finally {
        clearTimeout(timer);
      }
    },
    async finish(data) {
      if (used || data.id !== id || expires <= Date.now() || !proc.stdin.writable) throw expired();
      const code = typeof data.code === 'string' ? data.code.trim() : '';
      requireInput(
        code.length <= 4096 &&
          /^(?:4[\/.][a-zA-Z0-9_~+%./=-]{8,}|https:\/\/antigravity\.google\/oauth-callback\?[^\s\x00-\x1f]+)$/.test(
            code
          ),
        'Paste the one-time code or callback link Google shows after sign-in.'
      );
      used = true;
      proc.stdin.end(code + '\n');
      const timer = setTimeout(() => stopProcess(proc), 30000);
      try {
        return await ended;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

export class Google {
  constructor(file, home = process.env.HOME, cwd = '/work') {
    this.file = file;
    this.home = home;
    this.cwd = cwd;
  }
  async configure() {
    // This isolated CLI home is exclusively for this one dashboard owner.
    const dir = join(this.home, '.gemini', 'antigravity-cli');
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await writeFile(
      join(dir, 'settings.json'),
      JSON.stringify({
        toolPermission: 'strict',
        useG1Credits: false,
        permissions: {
          deny: ['command(*)', 'read_file(*)', 'write_file(*)', 'read_url(*)', 'execute_url(*)', 'mcp(*)'],
        },
      }),
      { mode: 0o600 }
    );
  }
  async status() {
    try {
      await run(this.file, ['--no-server', 'login', '--status']);
      return { signedIn: true };
    } catch (e) {
      if (e.code === 1) return { signedIn: false };
      throw new Notice('Could not check Google sign-in. Restart the Gemini service.', 503);
    }
  }
  async action(action, data) {
    switch (action) {
      case 'login': {
        this.close();
        await this.configure();
        requireInput(!this.closed, 'The sign-in window closed.', 409);
        this.login = signIn(this.file);
        try {
          return await this.login.link();
        } catch (e) {
          this.close();
          throw e;
        }
      }
      case 'verify': {
        requireInput(this.login, 'Start Google sign-in again.', 409);
        const ok = await this.login.finish(data);
        this.login = null;
        requireInput(
          ok && (await this.status()).signedIn,
          'Google did not accept that code. Restart sign-in and use the latest code.',
          409
        );
        return { signedIn: true };
      }
      case 'logout': {
        this.close();
        await run(this.file, ['--no-server', 'logout']);
        return this.status();
      }
      case 'usage': {
        const { stdout } = await run(this.file, ['--no-server', 'usage', '--json']);
        return { windows: allowance(stdout) };
      }
      case 'start': {
        this.close();
        await this.configure();
        requireInput(!this.closed, 'The chat window closed.', 409);
        this.chat = new GoogleChat(this.file, this.cwd);
        try {
          return await this.chat.start(this.cwd);
        } catch (e) {
          this.close();
          throw e;
        }
      }
      case 'prompt':
        requireInput(this.chat && !this.chat.dead, 'Start a new chat.', 409);
        this.chat.prompt(data);
        return { working: true };
      case 'read':
        requireInput(this.chat, 'Start a new chat.', 409);
        return this.chat.read(data.offset);
      case 'stop':
        this.chat?.stop();
        return { ok: true };
      default:
        throw new Notice('Unsupported Gemini action.');
    }
  }
  close() {
    this.login?.close();
    this.login = null;
    this.chat?.close();
    this.chat = null;
  }
  dispose() {
    this.closed = true;
    this.close();
  }
}
