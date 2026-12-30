import http from 'node:http';
import { randomBytes, randomUUID, createHash, scryptSync, timingSafeEqual } from 'node:crypto';
import { readFileSync, mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Secret, TOTP } from 'otpauth';
import QR from 'qrcode';
import { isIP } from 'node:net';
import { profiles, providers, maxProfiles } from './profiles.mjs';
import { createQueue, fail } from './queue.mjs';
import { updateClient } from './update-client.mjs';
import { parseRequest } from './request.mjs';
import { createReply } from './reply.mjs';
import pkg from './package.json' with { type: 'json' };
import { keyPermissions, parseKeyPermissions } from './key-permissions.mjs';
import { agentPath, agentAction, endAgents, terminalAssets } from './agent-bridge.mjs';
process.umask(0o077);
const data = resolve(process.env.PP_DATA || './data');
mkdirSync(data, { recursive: true, mode: 0o700 });
const db = new DatabaseSync(join(data, 'promptport.db'));
db.exec(`
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS admin(id INTEGER PRIMARY KEY CHECK(id=1), name TEXT, hash TEXT, salt TEXT, totp TEXT, laststep INTEGER DEFAULT -1);
CREATE TABLE IF NOT EXISTS sessions(digest TEXT PRIMARY KEY, expires INTEGER, pending TEXT);
CREATE TABLE IF NOT EXISTS keys(id TEXT PRIMARY KEY, digest TEXT UNIQUE, name TEXT, scope TEXT, created INTEGER, revoked INTEGER,last_used INTEGER,requests INTEGER NOT NULL DEFAULT 0,permission_mode TEXT);
CREATE TABLE IF NOT EXISTS day_counts(day TEXT PRIMARY KEY, completed INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS key_token_days(
 key_id TEXT NOT NULL, day TEXT NOT NULL,
 reported_input INTEGER NOT NULL DEFAULT 0,reported_output INTEGER NOT NULL DEFAULT 0,
 estimated_input INTEGER NOT NULL DEFAULT 0,estimated_output INTEGER NOT NULL DEFAULT 0,
 cached_input INTEGER NOT NULL DEFAULT 0, reasoning_output INTEGER NOT NULL DEFAULT 0,
 reported_turns INTEGER NOT NULL DEFAULT 0, estimated_turns INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(key_id,day)
);
`);
const keyColumns = new Set(
  db
    .prepare('PRAGMA table_info(keys)')
    .all()
    .map((x) => x.name)
);
if (!keyColumns.has('last_used')) db.exec('ALTER TABLE keys ADD COLUMN last_used INTEGER');
if (!keyColumns.has('requests')) db.exec('ALTER TABLE keys ADD COLUMN requests INTEGER NOT NULL DEFAULT 0');
if (!keyColumns.has('permission_mode')) db.exec('ALTER TABLE keys ADD COLUMN permission_mode TEXT');
const today = () => new Date().toISOString().slice(0, 10);
function recordUsage(id, t, day) {
  if (!t) return;
  const native = t.source === 'reported';
  db.prepare(
    `INSERT INTO key_token_days(key_id,day,reported_input,reported_output,estimated_input,estimated_output,cached_input,reasoning_output,reported_turns,estimated_turns)
  VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(key_id,day) DO UPDATE SET
  reported_input=reported_input+excluded.reported_input,reported_output=reported_output+excluded.reported_output,
  estimated_input=estimated_input+excluded.estimated_input,estimated_output=estimated_output+excluded.estimated_output,
  cached_input=cached_input+excluded.cached_input,reasoning_output=reasoning_output+excluded.reasoning_output,
  reported_turns=reported_turns+excluded.reported_turns,estimated_turns=estimated_turns+excluded.estimated_turns`
  ).run(
    id,
    day,
    native ? t.input : 0,
    native ? t.output : 0,
    native ? 0 : t.input,
    native ? 0 : t.output,
    t.cached,
    t.reasoning,
    native ? 1 : 0,
    native ? 0 : 1
  );
}
const tokenTotals = `coalesce(sum(reported_input),0) AS reportedInput,coalesce(sum(reported_output),0) AS reportedOutput,
 coalesce(sum(estimated_input),0) AS estimatedInput,coalesce(sum(estimated_output),0) AS estimatedOutput,
 coalesce(sum(cached_input),0) AS cachedInput,coalesce(sum(reasoning_output),0) AS reasoningOutput,
 coalesce(sum(reported_turns),0) AS reportedTurns,coalesce(sum(estimated_turns),0) AS estimatedTurns`;

const accounts = profiles(db, data);
async function selectModel(account, requested, requestedEffort, inherit = true, images = false) {
  const { automatic: autoModel, label } = account;
  if (typeof requested !== 'string' || !requested)
    throw fail(400, 'Select a model from the PromptPort model list.');
  if (
    requestedEffort !== undefined &&
    requestedEffort !== null &&
    (typeof requestedEffort !== 'string' || !/^[a-z][a-z0-9_-]{0,31}$/.test(requestedEffort))
  )
    throw fail(400, 'Choose a supported thinking effort.');
  const saved = account.defaults();
  const useSaved = inherit && requested === autoModel;
  const id = useSaved ? saved.defaultModel : requested;
  const effort = requestedEffort === undefined ? (useSaved ? saved.defaultEffort : null) : requestedEffort;
  if (id === autoModel && !effort && !images) return { model: undefined, effort: undefined };
  const catalog = await account.catalog();
  if (catalog.unavailable) throw fail(503, 'The Codex model list is temporarily unavailable.');
  if (!catalog.connected) throw fail(503, 'Connect ' + label + ' from the PromptPort dashboard.');
  const row = catalog.models.find((x) => (id === autoModel ? x.isDefault : x.id === id));
  if (!row)
    throw fail(
      400,
      useSaved
        ? 'Choose an available default model under Connect.'
        : 'That model is not listed by ' + label + '. Refresh the model list and choose again.'
    );
  if (images && !row.images) throw fail(400, 'Choose a model that lists image input.');
  if (effort && !row.efforts.some((x) => x.id === effort))
    throw fail(400, 'That thinking effort is not listed for the selected model.');
  return { model: row.id, effort: effort || undefined };
}
const publicOrigin = process.env.PP_ORIGIN ? new URL(process.env.PP_ORIGIN) : null;
const pinnedLocal = process.env.PP_LAN_ORIGIN ? new URL(process.env.PP_LAN_ORIGIN) : null;
for (const [u, proto] of [
  [publicOrigin, 'https:'],
  [pinnedLocal, 'http:'],
]) {
  if (u && (u.protocol !== proto || u.pathname !== '/' || u.search || u.hash || u.username || u.password))
    throw Error('Invalid dashboard origin.');
}
function localAddress(host) {
  const h = String(host || '')
    .replace(/^\[|\]$/g, '')
    .replace(/^::ffff:/i, '')
    .toLowerCase();
  if (h === 'localhost' || h === '::1') return true;
  if (isIP(h) === 6) return /^f[cd][0-9a-f]{2}:/.test(h);
  if (isIP(h) !== 4) return false;
  const [a, b] = h.split('.').map(Number);
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}
function localOrigin(req) {
  if (
    !localAddress(req.socket.remoteAddress) ||
    !req.headers.host ||
    !/^[-a-z0-9.:[\]]+$/i.test(req.headers.host)
  )
    return null;
  let u;
  try {
    u = new URL('http://' + req.headers.host);
  } catch {
    return null;
  }
  if (!localAddress(u.hostname) || (pinnedLocal && u.origin !== pinnedLocal.origin)) return null;
  return u;
}
const publicCookie = '__Host-promptport',
  localCookie = 'promptport_local';
const add = () => randomBytes(32).toString('base64url'),
  hash = (v) => createHash('sha256').update(v).digest('hex');
// A pre-profile server must never accept another account's key on Main.
const issueAppKey = (profile) => (profile === 'main' ? 'pp_' : 'pp_v2_') + add();
const sam = (a, b) =>
  typeof a === 'string' &&
  typeof b === 'string' &&
  Buffer.byteLength(a) === Buffer.byteLength(b) &&
  timingSafeEqual(Buffer.from(a), Buffer.from(b));
const password = (pass, salt) => scryptSync(pass, salt, 64).toString('hex');
const admin = () => db.prepare('SELECT * FROM admin WHERE id=1').get();

const csrf = (req) => {
  if (req.headers.origin !== req.ppOrigin?.origin || req.headers['sec-fetch-site'] === 'cross-site')
    throw fail(403, 'Open the configured PromptPort URL and try again.');
};
const expire = () => Date.now() + 8 * 60 * 60 * 1000;
function sid(req) {
  const match = (req.headers.cookie || '').match(
    new RegExp('(?:^|; )' + req.ppCookie + '=([A-Za-z0-9_-]{43})(?:;|$)')
  );
  return match && hash(req.ppCookie + ':' + match[1]);
}
function session(req) {
  const id = sid(req);
  const s = id && db.prepare('SELECT * FROM sessions WHERE digest=? AND expires>?').get(id, Date.now());
  if (!s) throw fail(401, 'Sign in first.');
  return { ...s, id };
}
function issue(req, res) {
  const token = add();
  db.prepare('DELETE FROM sessions WHERE expires<=?').run(Date.now());
  db.prepare('INSERT INTO sessions VALUES (?,?,NULL)').run(hash(req.ppCookie + ':' + token), expire());
  res.setHeader(
    'Set-Cookie',
    req.ppCookie +
      '=' +
      token +
      '; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800' +
      (req.ppSecure ? '; Secure' : '')
  );
}
const limits = new Map();
function rate(key, max, ms = 60000) {
  const now = Date.now();
  if (limits.size > 2000) for (const [k, v] of limits) if (v.until <= now) limits.delete(k);
  if (limits.size > 3000 && !limits.has(key)) throw fail(429, 'Try again shortly.');
  const v = limits.get(key);
  if (!v || v.until <= now) limits.set(key, { count: 1, until: now + ms });
  else if (v.count >= max)
    throw fail(429, 'Try again shortly.', Math.max(1, Math.ceil((v.until - now) / 1000)));
  else v.count++;
}
const send = (res, value, code = 200) => {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
};
async function body(req, maxBytes = 262144) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || ''))
    throw fail(415, 'JSON required.');
  let bytes = 0;
  const chunks = [];
  for await (const c of req) {
    bytes += c.length;
    if (bytes > maxBytes) throw fail(413, 'Request too large.');
    chunks.push(c);
  }
  let v;
  try {
    v = JSON.parse(Buffer.concat(chunks));
  } catch {
    throw fail(400, 'Invalid JSON.');
  }
  if (!v || Array.isArray(v) || typeof v !== 'object') throw fail(400, 'JSON object required.');
  return v;
}
const otp = (secret, name) =>
  new TOTP({
    issuer: 'PromptPort',
    label: name,
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: Secret.fromBase32(secret),
  });
function step(secret, name, value) {
  if (typeof value !== 'string' || !/^\d{6}$/.test(value)) return null;
  const now = Date.now();
  const hit = otp(secret, name).validate({ token: value, timestamp: now, window: 1 });
  return hit === null ? null : Math.floor(now / 30000) + hit;
}
const assets = new Map([
  ...[
    'icons',
    'activity',
    'examples',
    'updates',
    'providers',
    'agents',
    'gemini',
    'terminal-client',
    'terminal',
  ].map((name) => ['/' + name + '.js', [name + '.js', 'application/javascript']]),
  ['/', ['index.html', 'text/html']],
  ['/agents.css', ['agents.css', 'text/css']],
  ['/terminal.html', ['terminal.html', 'text/html']],
  ['/app.js', ['app.js', 'application/javascript']],
  ['/theme.js', ['theme.js', 'application/javascript']],
  ['/styles.css', ['styles.css', 'text/css']],
  ...['icon', 'chatgpt', 'gemini', 'claude'].map((name) => [
    '/' + name + '.svg',
    [name + '.svg', 'image/svg+xml'],
  ]),
]);
const queue = createQueue();
const updates = updateClient(shutdown);
async function changeConnection(account, action) {
  if (account.changing || queue.uses(account.id))
    throw fail(409, 'Wait for current requests to finish before changing accounts.');
  account.changing = true;
  try {
    return await action();
  } finally {
    account.changing = false;
  }
}
function queued(res, owner, task) {
  if (accounts.get(owner.profile).changing) throw fail(503, 'The account is changing. Try again shortly.', 3);
  const ac = new AbortController();
  const close = () => ac.abort(Error('Client disconnected'));
  if (res.destroyed) close();
  res.once('close', close);
  return queue.run(ac, owner, task).finally(() => res.removeListener('close', close));
}

function recordCompletion(profile, id, usage) {
  const day = today();
  db.exec('BEGIN');
  try {
    db.prepare('UPDATE keys SET last_used=?,requests=requests+1 WHERE id=?').run(Date.now(), id);
    db.prepare(
      'INSERT INTO profile_counts(profile_id,day,completed) VALUES (?,?,1) ON CONFLICT(profile_id,day) DO UPDATE SET completed=completed+1'
    ).run(profile, day);
    recordUsage(id, usage, day);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

function activity(profile) {
  const through = today();
  const first = new Date(Date.parse(through) - 29 * 86400000).toISOString().slice(0, 10);
  const counts = db
    .prepare('SELECT day,completed FROM profile_counts WHERE profile_id=? AND day BETWEEN ? AND ?')
    .all(profile, first, through);
  const tokens = db
    .prepare(
      'SELECT day,' +
        tokenTotals +
        ' FROM key_token_days JOIN keys ON keys.id=key_id WHERE profile_id=? AND day BETWEEN ? AND ? GROUP BY day'
    )
    .all(profile, first, through);
  return Array.from({ length: 30 }, (_, i) => {
    const day = new Date(Date.parse(first) + i * 86400000).toISOString().slice(0, 10);
    const t = tokens.find((x) => x.day === day);
    return {
      day,
      requests: counts.find((x) => x.day === day)?.completed || 0,
      reported: t ? t.reportedInput + t.reportedOutput : 0,
      estimated: t ? t.estimatedInput + t.estimatedOutput : 0,
    };
  });
}
function validateName(name) {
  if (typeof name !== 'string' || !name.trim() || name.length > 64)
    throw fail(400, 'Enter a key name up to 64 characters.');
  return name.trim();
}
function cancelKey(id, match = () => true) {
  queue.cancel(
    (owner) => owner.id === id && match(owner.permission),
    fail(403, 'The app key no longer authorises this request.')
  );
}

const apiMethods = new Map([
  ['/v1/models', 'GET'],
  ['/v1/chat/completions', 'POST'],
  ['/v1/responses', 'POST'],
]);
const browserOrigins = new Set();
for (const entry of (process.env.PP_BROWSER_ORIGINS ?? 'https://web.chatboxai.app').split(',')) {
  if (!entry.trim()) continue;
  const url = new URL(entry.trim());
  if (
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && localAddress(url.hostname))) ||
    url.hostname.includes('*') ||
    url.pathname !== '/' ||
    url.search ||
    url.hash ||
    url.username ||
    url.password
  )
    throw Error('PP_BROWSER_ORIGINS must contain only HTTPS or local HTTP origins.');
  browserOrigins.add(url.origin);
}

// Cross-origin access is confined to bearer-only routes. Never grant access to
// cookies or let the browser's preflight consume a key's rate limit.
function apiCors(req, res, method) {
  const origin = req.headers.origin,
    allowed = browserOrigins.has(origin);
  res.setHeader('Vary', 'Origin');
  if (allowed) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Expose-Headers', 'Retry-After, WWW-Authenticate');
  }
  if (req.method !== 'OPTIONS') return false;
  if (!allowed) throw fail(403, 'Browser origin not allowed.');
  if (req.headers['access-control-request-method'] !== method)
    throw fail(405, 'Unsupported preflight method.');
  res.setHeader('Access-Control-Allow-Methods', method);
  // Authorization requires an explicit entry. The wildcard covers additional
  // non-credentialed client headers such as the SDK's X-Stainless-* metadata.
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, *');
  res.setHeader('Access-Control-Max-Age', '600');
  res.writeHead(204);
  res.end();
  return true;
}

function listener(isLAN) {
  return http.createServer(async (req, res) => {
    req.ppOrigin = isLAN ? localOrigin(req) : publicOrigin;
    req.ppCookie = isLAN ? localCookie : publicCookie;
    req.ppSecure = !isLAN;
    if (req.method === 'GET' && req.url === '/healthz') {
      res.setHeader('Cache-Control', 'no-store');
      return send(res, { ok: true, version: pkg.version });
    }
    if (!req.ppOrigin) {
      res.writeHead(403);
      return res.end('Use the configured dashboard address.');
    }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"
    );
    if (req.ppSecure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    const rawPath = (req.url || '').split('?')[0],
      path = rawPath.startsWith('/v1/') ? rawPath.replace(/\/$/, '') : rawPath,
      m = req.method;
    const apiMethod = apiMethods.get(path);
    let leave;
    try {
      if (apiMethod && apiCors(req, res, apiMethod)) return;
      leave = updates.enter(path, m, assets.has(path) || terminalAssets.has(path));
      if (m === 'GET' && terminalAssets.has(path)) {
        let contents;
        try {
          contents = readFileSync(terminalAssets.get(path));
        } catch {
          throw fail(404, 'Rebuild the dashboard image to enable Claude Code.');
        }
        const mime = path.endsWith('.css') ? 'text/css' : 'application/javascript';
        res.writeHead(200, { 'Content-Type': mime + '; charset=utf-8' });
        return res.end(contents);
      }
      if (m === 'GET' && assets.has(path)) {
        const [file, mime] = assets.get(path);
        if (path === '/terminal.html')
          res.setHeader(
            'Content-Security-Policy',
            "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'"
          );
        res.writeHead(200, { 'Content-Type': mime + '; charset=utf-8' });
        return res.end(readFileSync(new URL('./public/' + file, import.meta.url)));
      }
      if (m === 'GET' && path === '/healthz') return send(res, { ok: true, version: pkg.version });
      if (m === 'GET' && path === '/admin/state') {
        let logged = false;
        try {
          session(req);
          logged = true;
        } catch {}
        const local = isLAN ? req.ppOrigin : pinnedLocal;
        return send(res, {
          configured: !!admin(),
          localSetup: isLAN,
          logged,
          totp: logged && !!admin()?.totp,
          ...(logged
            ? {
                version: pkg.version,
                profiles: accounts.list(),
                providers,
                maxProfiles,
                base: req.ppOrigin.origin + '/v1',
                localBase: local ? local.origin + '/v1' : null,
                remoteBase: publicOrigin ? publicOrigin.origin + '/v1' : null,
              }
            : {}),
        });
      }
      if (m === 'POST' && path === '/admin/setup') {
        if (!isLAN) throw fail(403, 'Create the first admin from the local network.');
        csrf(req);
        rate('setup', 8);
        const b = await body(req);
        if (admin()) throw fail(409, 'Setup already completed.');
        if (
          typeof b.name !== 'string' ||
          !/^[a-zA-Z0-9_.-]{3,32}$/.test(b.name) ||
          typeof b.password !== 'string' ||
          b.password.length < 8 ||
          b.password.length > 128
        )
          throw fail(400, 'Use 3–32 username characters and an 8–128 character password.');
        const salt = add();
        db.prepare('INSERT INTO admin(id,name,hash,salt) VALUES (1,?,?,?)').run(
          b.name,
          password(b.password, salt),
          salt
        );
        issue(req, res);
        return send(res, { ok: true });
      }
      if (m === 'POST' && path === '/admin/login') {
        csrf(req);
        rate('login', 8);
        const b = await body(req),
          a = admin();
        if (
          !a ||
          typeof b.password !== 'string' ||
          b.password.length > 128 ||
          !sam(a.hash, password(b.password, a.salt)) ||
          !sam(a.name, b.name)
        )
          throw fail(401, 'Check your username and password.');
        if (a.totp) {
          const n = step(a.totp, a.name, b.code);
          if (n === null || n <= a.laststep) throw fail(401, 'Enter a fresh authenticator code.');
          db.prepare('UPDATE admin SET laststep=? WHERE id=1').run(n);
        }
        issue(req, res);
        return send(res, { ok: true });
      }
      if (path.startsWith('/admin/')) {
        const s = session(req);
        if (m !== 'GET') {
          csrf(req);
          const agent = m === 'POST' && agentPath.exec(path);
          if (agent) {
            if (!req.ppSecure && !['localhost', '127.0.0.1', '[::1]'].includes(req.ppOrigin.hostname))
              throw fail(403, 'Open your HTTPS dashboard or localhost to use signed-in agents.');
            const [, provider, action] = agent;
            const polling = ['io', 'read', 'progress'].includes(action);
            rate((polling ? 'agent-poll:' : 'agent:') + s.id, polling ? 1200 : 60);
            return send(res, await agentAction(s.id, provider, action, await body(req, 128000)));
          }
          rate('admin:' + s.id, 30);
        }
        if (m === 'GET' && path === '/admin/updates') return send(res, updates.status());
        if (m === 'POST' && (path === '/admin/updates/check' || path === '/admin/updates/install')) {
          rate('updates', 12);
          const action = path.endsWith('/check') ? 'check' : 'install';
          const result = await updates.request(action, await body(req, 512));
          return send(res, result, result.phase === 'idle' ? 200 : 202);
        }
        if (m === 'POST' && path === '/admin/logout') {
          db.prepare('DELETE FROM sessions WHERE digest=?').run(s.id);
          endAgents(s.id);
          res.setHeader(
            'Set-Cookie',
            req.ppCookie +
              '=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0' +
              (req.ppSecure ? '; Secure' : '')
          );
          return send(res, { ok: true });
        }
        if (m === 'POST' && path === '/admin/2fa/start') {
          const a = admin();
          if (a.totp) throw fail(409, 'Authenticator already enabled.');
          const secret = new Secret({ size: 20 }).base32;
          db.prepare('UPDATE sessions SET pending=? WHERE digest=?').run(
            JSON.stringify({ secret, expires: Date.now() + 600000 }),
            s.id
          );
          return send(res, { qr: await QR.toDataURL(otp(secret, a.name).toString()), manual: secret });
        }
        if (m === 'POST' && path === '/admin/2fa/confirm') {
          const a = admin(),
            d = JSON.parse(s.pending || 'null');
          const b = await body(req);
          if (a.totp || !d || d.expires < Date.now()) throw fail(409, 'Start authenticator setup again.');
          const n = step(d.secret, a.name, b.code);
          if (n === null) throw fail(400, 'That code does not match.');
          db.prepare('UPDATE admin SET totp=?,laststep=? WHERE id=1').run(d.secret, n);
          db.prepare('DELETE FROM sessions WHERE digest<>?').run(s.id);
          db.prepare('UPDATE sessions SET pending=NULL WHERE digest=?').run(s.id);
          return send(res, { ok: true });
        }
        if (m === 'GET' && path === '/admin/queue') return send(res, queue.stats());
        const profile = req.headers['x-promptport-profile'] ?? 'main';
        const account = accounts.get(profile),
          run = account.run;
        if (
          (path.startsWith('/admin/keys') && (m === 'POST' || m === 'PATCH')) ||
          (path.startsWith('/admin/provider/') && m !== 'GET' && path !== '/admin/provider/disconnect')
        )
          account.requireAvailable();
        if (path === '/admin/profiles') {
          if (m === 'POST') {
            const { name, provider } = await body(req);
            return send(res, accounts.create(name, provider), 201);
          }
          if (m === 'PATCH') return send(res, accounts.rename(profile, (await body(req)).name));
          if (m === 'DELETE') {
            await changeConnection(account, () => accounts.remove(profile));
            return send(res, { ok: true });
          }
        }
        if (m === 'GET' && path === '/admin/overview') {
          const rows = activity(profile);
          return send(res, {
            queue: queue.stats(),
            activity: rows,
            ...account.defaults(),
            activeKeys: db
              .prepare('SELECT count(*) AS n FROM keys WHERE profile_id=? AND revoked IS NULL')
              .get(profile).n,
            callsToday: rows.at(-1).requests,
            lifetimeCalls: db
              .prepare('SELECT coalesce(sum(requests),0) AS n FROM keys WHERE profile_id=?')
              .get(profile).n,
            tokensToday: db
              .prepare(
                'SELECT ' +
                  tokenTotals +
                  ' FROM key_token_days JOIN keys ON keys.id=key_id WHERE profile_id=? AND day=?'
              )
              .get(profile, rows.at(-1).day),
          });
        }
        if (m === 'GET' && path === '/admin/provider/usage') {
          rate('usage:' + s.id, 15);
          try {
            return send(res, await run.usage());
          } catch {
            return send(res, { available: false, windows: [], unavailable: true });
          }
        }
        if (m === 'GET' && path === '/admin/provider/models') {
          rate('model-picker:' + s.id, 20);
          const refresh = new URL(req.url, 'http://localhost').searchParams.get('refresh') === '1';
          return send(res, { ...(await account.catalog(refresh)), ...account.defaults() });
        }
        if (m === 'PUT' && path === '/admin/provider/models') {
          rate('model-default:' + s.id, 12);
          const { model, reasoning_effort } = await body(req);
          await selectModel(account, model, reasoning_effort, false);
          account.save(model, reasoning_effort);
          return send(res, account.defaults());
        }
        if (m === 'POST' && path === '/admin/provider/test') {
          rate('provider-test:' + s.id, 6);
          const requested = req.headers['content-type'] ? await body(req) : {};
          return await queued(res, { profile, session: s.id }, async (signal) => {
            try {
              if (!(await run.status()).connected)
                throw fail(409, 'Connect ' + account.label + ' before testing.');
              const selected = await selectModel(
                account,
                requested.model ?? account.automatic,
                requested.reasoning_effort,
                requested.useSavedDefault !== false
              );
              const started = performance.now();
              const result = await run.complete(
                { ...selected, messages: [{ role: 'user', content: 'Reply with READY and nothing else.' }] },
                () => {},
                signal
              );
              if (result.limited || !result.text?.trim())
                throw fail(502, 'No full test reply received. Try a different model.');
              return send(res, {
                ok: true,
                model: selected.model || account.automatic,
                effort: selected.effort || null,
                durationMs: Math.round(performance.now() - started),
                tokens: {
                  source: result.usage.source,
                  input: result.usage.input,
                  output: result.usage.output,
                },
              });
            } catch (e) {
              throw e.status
                ? e
                : fail(502, 'No test reply received. Check the connection and available usage.');
            }
          });
        }
        if (m === 'GET' && path === '/admin/provider') {
          try {
            return send(res, await run.status());
          } catch {
            return send(res, { connected: false, unavailable: true });
          }
        }
        if (m === 'POST' && path === '/admin/provider/connect') {
          // Only start the official device flow. Old dashboards may still send a key.
          if (
            req.headers['content-type'] ||
            req.headers['transfer-encoding'] ||
            Number(req.headers['content-length'])
          )
            throw fail(400, 'Provider keys are not accepted. Refresh PromptPort to sign in.');
          rate('device', 4, 300000);
          try {
            const d = await changeConnection(account, () => run.begin());
            return send(res, { ...d, qr: await QR.toDataURL(d.url) });
          } catch (e) {
            if (e.status) throw e;
            throw fail(
              503,
              'PromptPort could not get a sign-in code from OpenAI. Your account has not been checked yet. Try again in a moment.'
            );
          }
        }
        if (m === 'POST' && path === '/admin/provider/disconnect') {
          await changeConnection(account, async () => {
            await run.logout();
            account.save(null, null);
          });
          return send(res, { ok: true });
        }
        if (m === 'GET' && path === '/admin/keys') {
          const ks = db
            .prepare(
              'SELECT id,name,scope,created,revoked,last_used AS lastUsed,requests,permission_mode AS permissionMode FROM keys WHERE profile_id=? ORDER BY (revoked IS NOT NULL),created DESC LIMIT 200'
            )
            .all(profile);
          const totals = db
            .prepare(
              'SELECT key_id,' +
                tokenTotals +
                ' FROM key_token_days JOIN keys ON keys.id=key_id WHERE profile_id=? GROUP BY key_id'
            )
            .all(profile);
          const byId = new Map(totals.map(({ key_id, ...tokens }) => [key_id, tokens]));
          return send(
            res,
            ks.map(({ permissionMode, ...k }) => ({
              ...k,
              permissions: keyPermissions(k.scope, permissionMode),
              tokens: byId.get(k.id) || null,
            }))
          );
        }
        const keyDetail = /^\/admin\/keys\/([0-9a-f-]{36})\/usage$/.exec(path);
        if (m === 'GET' && keyDetail) {
          const id = keyDetail[1];
          const key = db
            .prepare('SELECT id,name,scope,created,revoked FROM keys WHERE id=? AND profile_id=?')
            .get(id, profile);
          if (!key) throw fail(404, 'Key not found.');
          const range = new URL(req.url, 'http://localhost').searchParams.get('days') === '7' ? 7 : 30;
          const first = new Date(Date.now() - (range - 1) * 86400000).toISOString().slice(0, 10);
          const rows = db
            .prepare(
              'SELECT day,' +
                tokenTotals +
                ' FROM key_token_days WHERE key_id=? AND day>=? GROUP BY day ORDER BY day DESC'
            )
            .all(id, first);
          const totals = db
            .prepare('SELECT ' + tokenTotals + ' FROM key_token_days WHERE key_id=? AND day>=?')
            .get(id, first);
          return send(res, { key, range, first, through: today(), rows, totals });
        }
        if (m === 'POST' && path === '/admin/keys') {
          const b = await body(req),
            perms = parseKeyPermissions(b);
          const name = validateName(b.name);
          if (!perms) throw fail(400, 'Choose a permission preset and allow at least one endpoint.');
          if (accounts.get(profile).changing) throw fail(409, 'Wait for the account change to finish.');
          if (
            db.prepare('SELECT count(*) AS n FROM keys WHERE profile_id=? AND revoked IS NULL').get(profile)
              .n >= 50
          )
            throw fail(409, 'Revoke an existing key first.');
          const id = randomUUID(),
            token = issueAppKey(profile);
          db.prepare(
            'INSERT INTO keys (id,digest,name,scope,created,revoked,permission_mode,profile_id) VALUES (?,?,?,?,?,NULL,?,?)'
          ).run(id, hash(token), name, perms.scope, Date.now(), perms.mode, profile);
          return send(res, { id, token }, 201);
        }
        if (m === 'PATCH' && /^\/admin\/keys\/[0-9a-f-]{36}$/.test(path)) {
          const id = path.split('/').pop(),
            b = await body(req),
            perms = parseKeyPermissions(b);
          if (!perms) throw fail(400, 'Choose a permission preset and allow at least one endpoint.');
          const name = b.name === undefined ? null : validateName(b.name);
          const result = db
            .prepare(
              'UPDATE keys SET name=coalesce(?,name),scope=?,permission_mode=? WHERE id=? AND profile_id=? AND revoked IS NULL'
            )
            .run(name, perms.scope, perms.mode, id, profile);
          if (!result.changes) throw fail(404, 'Active API key not found.');
          const permissions = keyPermissions(perms.scope, perms.mode);
          cancelKey(id, (p) => permissions[p] !== 'write');
          return send(res, { ok: true, permissions });
        }
        const rotation = /^\/admin\/keys\/([0-9a-f-]{36})\/rotate$/.exec(path);
        if (m === 'POST' && rotation) {
          const id = rotation[1],
            token = issueAppKey(profile);
          if (
            !db
              .prepare('UPDATE keys SET digest=? WHERE id=? AND profile_id=? AND revoked IS NULL')
              .run(hash(token), id, profile).changes
          )
            throw fail(404, 'Active API key not found.');
          cancelKey(id);
          return send(res, { id, token });
        }
        if (m === 'DELETE' && /^\/admin\/keys\/[0-9a-f-]{36}$/.test(path)) {
          const id = path.split('/').pop();
          if (
            !db
              .prepare('UPDATE keys SET revoked=? WHERE id=? AND profile_id=? AND revoked IS NULL')
              .run(Date.now(), id, profile).changes
          )
            throw fail(404, 'Active API key not found.');
          cancelKey(id);
          return send(res, { ok: true });
        }
      }
      if (apiMethod) {
        const match = /^Bearer +(pp_(?:v[23]_)?[A-Za-z0-9_-]{43})$/i.exec(req.headers.authorization || '');
        const k =
          match &&
          db
            .prepare('SELECT id,scope,profile_id AS profile FROM keys WHERE digest=? AND revoked IS NULL')
            .get(hash(match[1]));
        if (!k) {
          res.setHeader('WWW-Authenticate', 'Bearer realm="PromptPort"');
          throw fail(401, 'Invalid or revoked PromptPort key.');
        }
        if (m !== apiMethod) throw fail(405, 'Unsupported HTTP method for this endpoint.');
        rate('key:' + k.id, 30);
        // The bearer key is the only source of account selection for app calls.
        const account = accounts.get(k.profile),
          run = account.run;
        account.requireAvailable();
        if (path === '/v1/models') {
          if (keyPermissions(k.scope).models !== 'read') throw fail(403, 'This key can’t list models.');
          const { models } = await account.catalog();
          db.prepare('UPDATE keys SET last_used=? WHERE id=?').run(Date.now(), k.id);
          return send(res, {
            object: 'list',
            data: [
              { id: account.automatic, object: 'model', created: 0, owned_by: 'promptport' },
              ...models.map((x) => ({ id: x.id, object: 'model', created: 0, owned_by: account.owner })),
            ],
          });
        }
        if (m === 'POST') {
          const responses = path === '/v1/responses';
          const permission = responses ? 'responses' : 'chatCompletions';
          if (keyPermissions(k.scope)[permission] !== 'write')
            throw fail(403, 'This key cannot use that endpoint.');
          const payload = await body(req, 4 * 1024 * 1024);
          const request = parseRequest(payload, responses);
          // An admin may have rotated, restricted or revoked the key during upload.
          const current = db
            .prepare('SELECT scope FROM keys WHERE id=? AND digest=? AND revoked IS NULL')
            .get(k.id, hash(match[1]));
          if (!current || keyPermissions(current.scope)[permission] !== 'write')
            throw fail(403, 'The app key changed during this request.');
          return await queued(res, { id: k.id, permission, profile: k.profile }, async (signal) => {
            let reply,
              recorded = false;
            try {
              const connected = await run.status().catch(() => null);
              if (!connected) throw fail(503, account.label + ' is temporarily unavailable.', 5);
              if (!connected.connected)
                throw fail(503, 'Connect ' + account.label + ' from the PromptPort dashboard.');
              const selected = await selectModel(
                account,
                request.model,
                request.effort,
                true,
                request.images.length > 0
              );
              signal.throwIfAborted();
              reply = createReply(res, request);
              const result = await run.complete({ ...request, ...selected }, reply.onDelta, signal);
              recordCompletion(k.profile, k.id, result.usage);
              recorded = true;
              reply.finish(result);
            } catch (e) {
              if (!recorded && e.usage?.source === 'reported') recordUsage(k.id, e.usage, today());
              const error = e.status ? e : fail(502, account.label + ' could not complete the request.');
              if (res.headersSent && reply && !res.destroyed) {
                reply.fail(error.message);
                return;
              }
              throw error;
            }
          });
        }
      }
      throw fail(404, 'Not found.');
    } catch (e) {
      if (apiMethod && e.status === 405) res.setHeader('Allow', apiMethod + ', OPTIONS');
      if (e.retryAfter && !res.headersSent) res.setHeader('Retry-After', String(e.retryAfter));
      if (!res.headersSent && !res.destroyed)
        send(
          res,
          {
            error: {
              message: e.status ? e.message : 'Operation failed.',
              type:
                e.status === 429
                  ? 'rate_limit_error'
                  : e.status >= 500 || !e.status
                    ? 'server_error'
                    : 'request_error',
            },
          },
          e.status || 500
        );
      else if (!res.writableEnded) res.end();
    } finally {
      leave?.();
    }
  });
}
const bind = process.env.PP_BIND || '127.0.0.1';
const publicPort = Number(process.env.PORT || 8787),
  localPort = Number(process.env.PP_LOCAL_PORT || 8788);
if (publicPort === localPort) throw Error('Use distinct public and local ports.');
const servers = [listener(true), ...(publicOrigin ? [listener(false)] : [])];
let listening = 0,
  closing = false;
for (const [i, server] of servers.entries()) {
  server.requestTimeout = 20000;
  server.headersTimeout = 10000;
  server.maxConnections = 80;
  server.listen(i === 0 ? localPort : publicPort, bind, () => {
    if (++listening !== servers.length) return;
    if (db.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw Error('Database check failed.');
    for (const [file] of assets.values()) readFileSync(new URL('./public/' + file, import.meta.url));
    updates.ready(
      servers.map((s) => s.address()),
      () => {
        console.log('PromptPort local access ready on port ' + servers[0].address().port + '.');
        if (publicOrigin) console.log('PromptPort remote access ready.');
      }
    );
  });
}
async function shutdown() {
  if (closing) return;
  closing = true;
  queue.close();
  accounts.close();
  await Promise.all(servers.map((s) => new Promise((resolve) => s.close(resolve))));
  db.close();
  if (process.connected) {
    process.disconnect();
    process.exit(0);
  }
}
for (const event of ['SIGINT', 'SIGTERM']) process.on(event, shutdown);
