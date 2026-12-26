import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';

export async function sampleActivity(gateway) {
  const names = ['Open WebUI', 'Notebook', 'Home dashboard', 'Model explorer'];
  const keys = [];
  for (const name of names)
    keys.push(
      await gateway.key(
        name,
        keys.length === 3
          ? { mode: 'read_only' }
          : keys.length === 1
            ? { mode: 'restricted', models: 'read', responses: 'write', chatCompletions: 'none' }
            : { mode: 'all' }
      )
    );
  const db = new DatabaseSync(join(gateway.tmp, 'promptport.db'));
  try {
    const now = Date.now(),
      counts = [
        22, 45, 32, 55, 38, 23, 48, 39, 15, 21, 48, 61, 27, 41, 11, 13, 30, 25, 17, 39, 54, 24, 41, 24, 58, 39,
        79, 46, 61, 34,
      ];
    const totals = [0, 0, 0, 0];
    db.exec('BEGIN');
    for (const [i, n] of counts.entries()) {
      const day = new Date(now - (counts.length - i - 1) * 86400000).toISOString().slice(0, 10);
      db.prepare("INSERT INTO profile_counts VALUES ('main',?,?)").run(day, n);
      const requests = [Math.floor(n * 0.55), Math.floor(n * 0.35)];
      requests.push(n - requests[0] - requests[1]);
      for (const [j, amount] of requests.entries()) {
        totals[j] += amount;
        db.prepare(
          'INSERT INTO key_token_days(key_id,day,reported_input,reported_output,reported_turns) VALUES (?,?,?,?,?)'
        ).run(keys[j].id, day, amount * (315 + 7 * i + j), amount * (230 + i), amount);
      }
    }
    for (const [i, k] of keys.entries()) {
      db.prepare('UPDATE keys SET requests=?,created=?,last_used=? WHERE id=?').run(
        totals[i],
        now - (36 + i) * 86400000,
        i === 3 ? null : now - 180000 - i * i * 8300000,
        k.id
      );
    }
    db.exec("UPDATE profiles SET model='fixture-sol',effort='medium' WHERE id='main';COMMIT");
  } finally {
    db.close();
  }
}
