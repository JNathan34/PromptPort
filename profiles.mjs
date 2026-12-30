import { randomUUID } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { runner } from './runner.mjs';
import { fail } from './queue.mjs';

export const providers = {
  codex: { label: 'ChatGPT', available: true, owner: 'openai', automatic: 'promptport-codex' },
  gemini: { label: 'Gemini', available: false },
  claude: { label: 'Claude', available: false },
};
export const maxProfiles = 5;

// Keep 0.4.0 profiles for usage exports and explicit cleanup. Never read their
// secrets, launch a Codex process for them, or forward requests to another profile.
function inactiveProfile(provider, directory) {
  const file = join(directory, provider + '.key');
  const savedKey = () => existsSync(file) || existsSync(file + '.tmp');
  return {
    savedKey,
    status: async () => ({ connected: false, unavailable: true, savedKey: savedKey() }),
    usage: async () => ({ connected: false, available: false, windows: [] }),
    models: async () => ({ connected: false, unavailable: true, models: [] }),
    logout() {
      rmSync(file, { force: true });
      rmSync(file + '.tmp', { force: true });
    },
    close() {},
  };
}

export function profiles(db, data) {
  // Keep the original credentials in place. New profiles use generated IDs,
  // never user-entered names, as the directory component.
  db.exec(`
    CREATE TABLE IF NOT EXISTS profiles(
      id TEXT PRIMARY KEY, name TEXT NOT NULL, model TEXT, effort TEXT, retired INTEGER
    );
    INSERT OR IGNORE INTO profiles(id,name,model,effort)
      SELECT 'main','Main',(SELECT value FROM settings WHERE key='default_model'),
        (SELECT value FROM settings WHERE key='default_effort');
  `);
  if (
    !db
      .prepare('PRAGMA table_info(profiles)')
      .all()
      .some((c) => c.name === 'provider')
  )
    db.exec("ALTER TABLE profiles ADD COLUMN provider TEXT NOT NULL DEFAULT 'codex'");
  if (
    !db
      .prepare('PRAGMA table_info(keys)')
      .all()
      .some((c) => c.name === 'profile_id')
  ) {
    db.exec("ALTER TABLE keys ADD COLUMN profile_id TEXT NOT NULL DEFAULT 'main'");
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS profile_counts(
      profile_id TEXT NOT NULL, day TEXT NOT NULL, completed INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(profile_id,day)
    );
    INSERT OR IGNORE INTO profile_counts SELECT 'main',day,completed FROM day_counts;
  `);
  const allProfiles = () =>
    db.prepare('SELECT id,name,provider FROM profiles WHERE retired IS NULL ORDER BY rowid').all();
  const live = new Map();
  // 0.4.0 created a profile just by opening the connection dialog. Empty
  // placeholders should neither take up a slot nor become the active account.
  const keyHistory = db.prepare('SELECT 1 FROM keys WHERE profile_id=? LIMIT 1');
  function list() {
    return allProfiles().filter(({ id }) => {
      const profile = live.get(id);
      return profile.available || profile.run.savedKey() || keyHistory.get(id);
    });
  }
  function register(id, provider) {
    if (!Object.hasOwn(providers, provider)) throw Error('Unsupported account provider.');
    const directory = id === 'main' ? data : join(data, 'profiles', id);
    const run = provider === 'codex' ? runner(directory) : inactiveProfile(provider, directory);
    const profile = {
      id,
      provider,
      ...providers[provider],
      run,
      changing: false,
      requireAvailable() {
        if (!profile.available)
          throw fail(409, profile.label + ' is available inside Providers only. App keys are disabled.');
      },
      defaults() {
        const row = db.prepare('SELECT model,effort FROM profiles WHERE id=? AND retired IS NULL').get(id);
        if (!row) throw fail(404, 'This profile has been removed. Reload the dashboard.');
        return { defaultModel: row.model || profile.automatic, defaultEffort: row.effort || null };
      },
      save(model, effort) {
        db.prepare('UPDATE profiles SET model=?,effort=? WHERE id=? AND retired IS NULL').run(
          model ?? null,
          effort ?? null,
          id
        );
      },
      async catalog(refresh = false) {
        try {
          return await run.models(refresh);
        } catch {
          return { connected: null, unavailable: true, models: [] };
        }
      },
    };
    live.set(id, profile);
  }
  for (const { id, provider } of allProfiles()) register(id, provider);

  function get(id) {
    if (!live.has(id)) throw fail(404, 'Unknown account profile. Reload the dashboard.');
    return live.get(id);
  }
  function nameFor(value, id) {
    const name = typeof value === 'string' ? value.trim() : '';
    if (!name || name.length > 32) throw fail(400, 'Enter a profile name up to 32 characters.');
    if (list().some((p) => p.name.toLowerCase() === name.toLowerCase() && p.id !== id))
      throw fail(409, 'Choose a different profile name.');
    return name;
  }
  function create(value, provider = 'codex') {
    if (typeof provider !== 'string' || !Object.hasOwn(providers, provider))
      throw fail(400, 'Choose a supported provider.');
    if (!providers[provider].available)
      throw fail(
        409,
        providers[provider].label + ' is available inside Providers only. App keys are disabled.'
      );
    if (list().length >= maxProfiles) throw fail(409, 'Remove an unused profile before adding another.');
    const id = randomUUID(),
      name = nameFor(value);
    db.prepare('INSERT INTO profiles(id,name,provider) VALUES(?,?,?)').run(id, name, provider);
    register(id, provider);
    return { id, name, provider };
  }
  function rename(id, value) {
    get(id);
    const name = nameFor(value, id);
    db.prepare('UPDATE profiles SET name=? WHERE id=?').run(name, id);
    return { id, name };
  }
  async function remove(id) {
    const profile = get(id);
    if (id === 'main') throw fail(409, 'The original profile cannot be removed.');
    if (db.prepare('SELECT 1 FROM keys WHERE profile_id=? AND revoked IS NULL').get(id))
      throw fail(409, 'Revoke all active keys on this profile first.');
    await profile.run.logout();
    db.prepare('UPDATE profiles SET retired=?,model=NULL,effort=NULL WHERE id=?').run(Date.now(), id);
    live.delete(id);
    profile.run.close();
  }
  function close() {
    for (const { run } of live.values()) run.close();
  }
  return { get, list, create, rename, remove, close };
}
