import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gateway } from './gateway.mjs';

// Construct only the rows and disposable files an older installation left
// behind. The test never needs a vendor credential or network transport.
export async function previousProfiles(t, withHistory = true, env = {}) {
  const data = await mkdtemp(join(tmpdir(), 'pp-previous-'));
  const settings = { ...env, PP_DATA: data };
  const entries = [];
  let g;
  async function close() {
    await g?.close();
    await rm(data, { recursive: true, force: true, maxRetries: 3 });
  }
  t?.after(close);
  try {
    const initial = await gateway(null, settings);
    await initial.close();
    const db = new DatabaseSync(join(data, 'promptport.db'));
    try {
      for (const provider of ['gemini', 'claude']) {
        const id = randomUUID();
        db.prepare('INSERT INTO profiles(id,name,provider) VALUES(?,?,?)').run(
          id,
          'Old ' + provider,
          provider
        );
        const dir = join(data, 'profiles', id);
        const file = join(dir, provider + '.key');
        const keyId = randomUUID(),
          token = 'pp_v3_' + randomBytes(32).toString('base64url');
        if (withHistory) {
          const digest = createHash('sha256').update(token).digest('hex');
          db.prepare(
            "INSERT INTO keys (id,digest,name,scope,created,requests,permission_mode,profile_id) VALUES (?,?,?,'all',?,3,'all',?)"
          ).run(keyId, digest, 'Legacy app', Date.now(), id);
          await mkdir(dir, { recursive: true });
          await writeFile(file, 'fake-credential-never-forward', { mode: 0o600 });
        }
        entries.push({ provider, id, keyId, token, file });
      }
    } finally {
      db.close();
    }
    g = await gateway(null, settings);
    return { g, entries, close, data };
  } catch (e) {
    if (!t) await close();
    throw e;
  }
}
