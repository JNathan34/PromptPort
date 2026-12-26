import pkg from './package.json' with { type: 'json' };
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { threadOptions, runTurn } from './turn.mjs';
export function runner(data) {
  const dir = resolve(data, 'codex');
  const work = resolve(data, 'empty');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  mkdirSync(work, { recursive: true, mode: 0o700 });
  let child,
    ready,
    seq = 0;
  const pending = new Map(),
    listeners = new Set();
  function start() {
    if (ready) return ready;
    const env = { PATH: process.env.PATH, LANG: 'C.UTF-8', HOME: dir, CODEX_HOME: dir };
    for (const key of [
      'HTTPS_PROXY',
      'HTTP_PROXY',
      'ALL_PROXY',
      'NO_PROXY',
      'https_proxy',
      'http_proxy',
      'all_proxy',
      'no_proxy',
      'SSL_CERT_FILE',
      'SSL_CERT_DIR',
    ])
      if (process.env[key]) env[key] = process.env[key];
    const bin = process.env.CODEX_BIN || 'codex';
    // Launch Node entry points directly on Windows as well as Unix (no shell).
    const [command, ...args] = /\.[cm]?js$/i.test(bin) ? [process.execPath, resolve(bin)] : [bin];
    child = spawn(
      command,
      [
        ...args,
        '-c',
        'model_provider="openai"',
        '-c',
        'cli_auth_credentials_store="file"',
        '-c',
        'web_search="disabled"',
        '--disable',
        'shell_tool',
        '--disable',
        'unified_exec',
        '--disable',
        'multi_agent',
        '--disable',
        'multi_agent_v2',
        '--disable',
        'apps',
        '--disable',
        'plugins',
        '--disable',
        'image_generation',
        'app-server',
        '--listen',
        'stdio://',
      ],
      { env, cwd: work, stdio: ['pipe', 'pipe', 'ignore'] }
    );
    const proc = child;
    const reset = () => {
      if (child !== proc) return;
      child = null;
      ready = null;
      clearModels();
      for (const x of pending.values()) {
        clearTimeout(x.timer);
        x.reject(Error('Codex process unavailable'));
      }
      pending.clear();
      for (const f of listeners) f({ method: 'runner/stopped' });
    };
    proc.once('error', reset);
    proc.once('exit', reset);
    proc.stdin.on('error', reset);
    createInterface({ input: proc.stdout }).on('line', (line) => {
      if (child !== proc) return;
      let m;
      try {
        m = JSON.parse(line);
      } catch {
        return;
      }
      if (m.method && m.id !== undefined) {
        // All approval requests are denied. Only a declared client function can
        // be forwarded, and its turn is interrupted before replying here.
        const forwarded = m.method === 'item/tool/call' && [...listeners].some((f) => f(m) === true);
        const reply = forwarded
          ? { result: { contentItems: [], success: false } }
          : { error: { code: -32601, message: 'Local tools and approvals are disabled' } };
        proc.stdin.write(JSON.stringify({ id: m.id, ...reply }) + '\n');
        return;
      }
      if (m.method === 'account/updated' || m.method === 'account/login/completed') clearModels();
      if (m.method) {
        for (const f of listeners) f(m);
        return;
      }
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      clearTimeout(p.timer);
      if (m.error) p.reject(Error('Codex refused the operation'));
      else p.resolve(m.result);
    });
    ready = raw('initialize', {
      clientInfo: { name: 'promptport', title: 'PromptPort', version: pkg.version },
      capabilities: { experimentalApi: true },
    })
      .then(() => {
        proc.stdin.write(JSON.stringify({ method: 'initialized' }) + '\n');
      })
      .catch((e) => {
        if (child === proc) proc.kill();
        throw e;
      });
    return ready;
  }
  function raw(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(Error('Codex timed out'));
      }, 20000).unref();
      pending.set(id, { resolve, reject, timer });
      child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
    });
  }
  async function call(method, params) {
    await start();
    return raw(method, params);
  }
  async function status() {
    const { account } = await call('account/read', { refreshToken: false });
    return {
      connected: account?.type === 'chatgpt',
      plan: account?.type === 'chatgpt' && typeof account.planType === 'string' ? account.planType : null,
    };
  }
  async function usage() {
    const account = await status();
    if (!account.connected) return { ...account, windows: [], available: false };
    const native = await call('account/rateLimits/read');
    const buckets = native?.rateLimitsByLimitId || {};
    const result = buckets.codex || native?.rateLimits;
    const windows = ['primary', 'secondary'].flatMap((kind) => {
      const w = result?.[kind];
      if (!Number.isFinite(w?.usedPercent)) return [];
      return [
        {
          kind,
          remaining: Math.max(0, Math.min(100, 100 - w.usedPercent)),
          resetsAt: Number.isFinite(w.resetsAt) ? w.resetsAt : null,
          durationMins: Number.isFinite(w.windowDurationMins) ? w.windowDurationMins : null,
        },
      ];
    });
    return { ...account, windows, available: windows.length > 0, checkedAt: Date.now() };
  }
  const automatic = 'promptport-codex';
  let cachedModels,
    modelRequest,
    modelEpoch = 0;
  function clearModels() {
    modelEpoch++;
    cachedModels = null;
    modelRequest = null;
  }
  async function models(refresh = false) {
    if (!(await status()).connected) {
      clearModels();
      return { connected: false, models: [] };
    }
    if (!refresh && cachedModels && Date.now() < cachedModels.expires) return cachedModels.value;
    if (modelRequest) return modelRequest;
    const epoch = modelEpoch;
    const request = (async () => {
      const entries = new Map(),
        cursors = new Set();
      let cursor;
      do {
        const page = await call('model/list', {
          includeHidden: false,
          limit: 50,
          ...(cursor ? { cursor } : {}),
        });
        if (!Array.isArray(page?.data)) throw Error('Codex model catalog unavailable');
        for (const row of page.data) {
          const id = row?.model;
          if (
            typeof id !== 'string' ||
            !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(id) ||
            id === automatic ||
            row.hidden === true ||
            entries.has(id)
          )
            continue;
          if (Array.isArray(row.inputModalities) && !row.inputModalities.includes('text')) continue;
          const efforts = [];
          for (const option of Array.isArray(row.supportedReasoningEfforts)
            ? row.supportedReasoningEfforts
            : []) {
            const id = option?.reasoningEffort;
            if (
              typeof id !== 'string' ||
              !/^[a-z][a-z0-9_-]{0,31}$/.test(id) ||
              efforts.some((x) => x.id === id)
            )
              continue;
            efforts.push({
              id,
              description: typeof option.description === 'string' ? option.description.slice(0, 250) : '',
            });
          }
          const defaultEffort = efforts.some((x) => x.id === row.defaultReasoningEffort)
            ? row.defaultReasoningEffort
            : null;
          entries.set(id, {
            id,
            name:
              typeof row.displayName === 'string' && row.displayName.trim()
                ? row.displayName.trim().slice(0, 100)
                : id,
            isDefault: row.isDefault === true,
            images: row.inputModalities?.includes('image') === true,
            efforts,
            defaultEffort,
          });
        }
        cursor = page.nextCursor;
        if (cursor) {
          if (typeof cursor !== 'string' || cursors.has(cursor) || cursors.size >= 9)
            throw Error('Invalid catalog pagination');
          cursors.add(cursor);
        }
      } while (cursor);
      const value = { connected: true, models: [...entries.values()] };
      if (epoch !== modelEpoch) throw Error('Codex connection changed');
      cachedModels = { expires: Date.now() + 120000, value };
      return value;
    })();
    modelRequest = request;
    try {
      return await request;
    } finally {
      if (modelRequest === request) modelRequest = null;
    }
  }
  let loginId;
  async function begin() {
    if (loginId) {
      await call('account/login/cancel', { loginId }).catch(() => {});
      loginId = null;
    }
    const {
      type,
      loginId: id,
      verificationUrl,
      userCode,
    } = await call('account/login/start', { type: 'chatgptDeviceCode' });
    if (type !== 'chatgptDeviceCode' || typeof id !== 'string' || typeof userCode !== 'string')
      throw Error('Device login unavailable');
    const url = new URL(verificationUrl);
    if (
      url.protocol !== 'https:' ||
      !['auth.openai.com', 'chatgpt.com'].includes(url.hostname) ||
      url.username ||
      url.password ||
      url.port
    )
      throw Error('Invalid device sign-in URL');
    loginId = id;
    return { url: url.href, code: userCode };
  }
  async function stopLogin() {
    if (loginId) {
      const id = loginId;
      loginId = null;
      await call('account/login/cancel', { loginId: id }).catch(() => {});
    }
  }
  async function logout() {
    await stopLogin();
    await call('account/logout');
    clearModels();
  }
  async function complete(request, onDelta, signal) {
    signal.throwIfAborted();
    const proc = child;
    if (!proc) throw Error('Codex is unavailable');
    const rpc = (method, params) =>
      child === proc ? raw(method, params) : Promise.reject(Error('Codex stopped'));
    const { thread } = await rpc('thread/start', threadOptions(work, request));
    return runTurn(thread.id, rpc, listeners, request, onDelta, signal);
  }
  return { status, usage, models, begin, logout, complete, close: () => child?.kill() };
}
