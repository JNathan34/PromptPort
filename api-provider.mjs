import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fail } from './queue.mjs';
import { nativeRequest, readReply } from './provider-wire.mjs';

// No user-provided upstream URLs, redirects, browser cookies or auth headers.
const endpoints = {
  gemini: 'https://generativelanguage.googleapis.com/v1beta/',
  claude: 'https://api.anthropic.com/v1/',
};

function providerError(name, status, retry) {
  if (status === 429 || status === 529)
    return fail(
      429,
      name + ' has reached a usage or rate limit. Check your allowance before retrying.',
      Math.min(86400, Math.max(1, parseInt(retry, 10) || 60))
    );
  if (status === 401 || status === 403)
    return fail(403, name + ' denied access. Check the provider key, region and model permissions.');
  if (status === 402) return fail(402, name + ' needs available API credits. No other account was used.');
  if (status === 400 || status === 404 || status === 422)
    return fail(400, name + ' rejected this request. Check the API key, model, input and available quota.');
  return fail(502, name + ' is unavailable. Try again later.');
}

function modelRows(provider, items) {
  const gemini = provider === 'gemini';
  const rows = new Map();
  for (const m of items) {
    const id = gemini ? m?.name?.replace(/^models\//, '') : m?.id;
    if (typeof id !== 'string' || !/^[a-zA-Z0-9][\w.-]{1,127}$/.test(id) || rows.has(id)) continue;
    if (gemini) {
      if (!id.startsWith('gemini-') || !m.supportedGenerationMethods?.includes('generateContent')) continue;
      if (
        /(?:image|tts|audio|robotics|embedding|transcribe|computer-use|deep-research|live|music|video)/i.test(
          id
        )
      )
        continue;
    } else if (!id.startsWith('claude-')) continue;
    const label = gemini ? m.displayName : m.display_name;
    rows.set(id, {
      id,
      name: typeof label === 'string' && label.trim() ? label.trim().slice(0, 100) : id,
      isDefault: false,
      images: gemini || m.capabilities?.image_input?.supported !== false,
      efforts: [],
      defaultEffort: null,
    });
  }
  const list = [...rows.values()];
  if (!list.length) throw fail(422, 'No compatible chat models were listed for this provider key.');
  // Prefer a lightweight model. A catalog listing does not establish free access.
  const preferred = gemini
    ? rows.get('gemini-3.5-flash-lite') ||
      list.find((m) => /flash-lite$/.test(m.id)) ||
      list.find((m) => /flash$/.test(m.id))
    : list.find((m) => m.id.includes('haiku'));
  (preferred || list[0]).isDefault = true;
  return list;
}

export function apiProvider(provider, directory, transport = fetch) {
  if (!Object.hasOwn(endpoints, provider)) throw Error('Unsupported API provider.');
  const gemini = provider === 'gemini';
  const label = gemini ? 'Gemini' : 'Claude';
  const file = join(directory, provider + '.key');
  let cached, loading, issue;
  const status = async () => ({ connected: existsSync(file), plan: null, ...(issue ? { issue } : {}) });
  function key() {
    if (!existsSync(file)) throw fail(503, 'Connect ' + label + ' in Overview.');
    return readFileSync(file, 'utf8');
  }

  async function request(secret, path, signal, payload) {
    const headers = gemini
      ? { 'x-goog-api-key': secret }
      : { 'x-api-key': secret, 'anthropic-version': '2023-06-01' };
    let r;
    try {
      r = await transport(endpoints[provider] + path, {
        redirect: 'error',
        signal,
        method: payload ? 'POST' : 'GET',
        headers: payload ? { ...headers, 'Content-Type': 'application/json' } : headers,
        body: payload ? JSON.stringify(payload) : undefined,
      });
    } catch {
      if (signal.aborted) throw fail(504, label + ' timed out.');
      throw fail(502, 'Could not reach ' + label + '. Check the gateway connection.');
    }
    if (!r.ok) {
      // Providers may return credentials or prompt fragments in error text.
      // Inspect known billing cases locally, never relay their raw message.
      if (r.status === 400) {
        const data = await r.json().catch(() => null);
        if (!gemini && /credit balance|insufficient credit/i.test(data?.error?.message))
          throw providerError(label, 402);
        const details = data?.error?.details;
        if (
          gemini &&
          ((Array.isArray(details) && details.some((d) => d?.reason === 'API_KEY_INVALID')) ||
            /api key not valid|api key expired/i.test(data?.error?.message))
        ) {
          const message =
            'Gemini rejected this key. Check that you copied the full key from Google AI Studio.';
          if (payload) {
            cached = null;
            issue = message;
          }
          throw fail(403, message);
        }
      } else await r.body?.cancel().catch(() => {});
      const failure = providerError(label, r.status, r.headers.get('retry-after'));
      if (payload && r.status === 401) {
        cached = null;
        issue = failure.message;
      }
      throw failure;
    }
    return r;
  }

  async function discover(secret) {
    const timeout = AbortSignal.timeout(15000);
    const items = [],
      cursors = new Set();
    let cursor;
    do {
      const params = new URLSearchParams(gemini ? { pageSize: '100' } : { limit: '100' });
      if (cursor) params.set(gemini ? 'pageToken' : 'after_id', cursor);
      const r = await request(secret, 'models?' + params, timeout);
      const page = await r.json().catch(() => null);
      if (!page) throw fail(502, 'Could not read the ' + label + ' model list. Try again.');
      const rows = gemini ? page.models : page.data;
      if (!Array.isArray(rows)) throw fail(502, 'Unexpected model list from ' + label + '.');
      items.push(...rows);
      cursor = gemini ? page.nextPageToken : page.has_more && page.last_id;
      if (cursor && (typeof cursor !== 'string' || cursors.has(cursor) || cursors.size >= 9))
        throw fail(502, 'Invalid model pagination from ' + label + '.');
      if (cursor) cursors.add(cursor);
    } while (cursor);
    return { connected: true, models: modelRows(provider, items) };
  }

  async function connect({ apiKey, noExtraSpend }) {
    if (noExtraSpend !== true) throw fail(400, 'Check your provider billing settings first.');
    const secret = typeof apiKey === 'string' ? apiKey.trim() : '';
    const prefix = gemini ? /^(?:AIza|AQ\.)/ : /^sk-ant-api/;
    if (!prefix.test(secret) || !/^[\w.=-]{20,2048}$/.test(secret))
      throw fail(
        400,
        'Paste a valid ' + label + ' API key. Chat logins and PromptPort keys cannot be used here.'
      );
    if (existsSync(file)) throw fail(409, 'Disconnect the current provider key before replacing it.');
    // Validate with model discovery only. Never spend tokens during setup.
    const value = await discover(secret);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    try {
      writeFileSync(file + '.tmp', secret, { mode: 0o600 });
      renameSync(file + '.tmp', file);
    } finally {
      rmSync(file + '.tmp', { force: true });
    }
    issue = null;
    cached = { value, until: Date.now() + 120000 };
    return { model: value.models.find((x) => x.isDefault).id };
  }
  async function models(refresh = false) {
    if (!existsSync(file)) return { connected: false, models: [] };
    if (!refresh && cached?.until > Date.now()) return cached.value;
    if (loading) return loading;
    const task = discover(key());
    loading = task;
    try {
      const value = await task;
      if (loading !== task) throw fail(409, 'The provider connection changed.');
      cached = { value, until: Date.now() + 120000 };
      issue = null;
      return value;
    } catch (e) {
      if (loading === task) {
        cached = null;
        issue = e.status ? e.message : 'Refresh the provider model list.';
      }
      throw e;
    } finally {
      if (loading === task) loading = null;
    }
  }
  function logout() {
    issue = loading = cached = null;
    rmSync(file, { force: true });
    rmSync(file + '.tmp', { force: true });
  }
  async function complete(input, onDelta, signal) {
    // As on the Codex path, buffer tool-enabled turns until the provider has
    // chosen between a normal reply and a single client-side function call.
    const native = input.stream && input.tools?.length ? { ...input, stream: false } : input;
    const { path, payload } = nativeRequest(provider, native);
    const timeout = AbortSignal.timeout(180000);
    const combined = AbortSignal.any([signal, timeout]);
    try {
      const r = await request(key(), path, combined, payload);
      const result = await readReply(provider, r, native, onDelta, combined);
      if (native !== input && !result.call) onDelta(result.text);
      return result;
    } catch (e) {
      signal.throwIfAborted();
      if (timeout.aborted) throw fail(504, label + ' timed out.');
      if (e.status) throw e;
      throw fail(502, label + ' returned an incomplete reply.');
    }
  }
  return {
    status,
    models,
    connect,
    logout,
    complete,
    usage: async () => ({ ...(await status()), windows: [], available: false }),
    close: () => {
      loading = cached = null;
    },
  };
}
