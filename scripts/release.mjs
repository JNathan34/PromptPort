import { execFileSync } from 'node:child_process';
import { createPrivateKey, sign } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { appFile, runtime, verifyRelease } from '../update-package.mjs';

export function pack(files, notes, privateKey, revision = runtime) {
  const { version } = JSON.parse(files['package.json']);
  const payload = gzipSync(Buffer.from(JSON.stringify({ version, runtime: revision, notes, files })), {
    level: 9,
  });
  return Buffer.from(
    JSON.stringify({
      payload: payload.toString('base64'),
      signature: sign(null, payload, privateKey).toString('base64'),
    })
  );
}

// Publish only the exact committed sources. The signing key is supplied on
// stdin, never on the command line, in the release, or in the project tree.
if (import.meta.main) {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8', cwd: import.meta.dirname + '/..' });
  const [out, summary] = process.argv.slice(2);
  if (!out || !summary?.trim()) throw Error('Supply a destination and a short release summary.');
  if (git('status', '--porcelain').trim()) throw Error('Commit the release from a clean working tree first.');
  const commit = git('rev-parse', 'HEAD').trim();
  const names = git('ls-tree', '--name-only', '-r', '-z', commit).split('\0').filter(appFile);
  const files = Object.fromEntries(names.map((name) => [name, git('show', commit + ':' + name)]));
  const key = createPrivateKey({
    key: Buffer.from(readFileSync(0, 'utf8').trim(), 'base64'),
    type: 'pkcs8',
    format: 'der',
  });
  const bytes = pack(files, summary.trim(), key);
  const release = verifyRelease(bytes);
  if (!release.compatible) throw Error('Release does not match the current runtime.');
  writeFileSync(out, bytes, { flag: 'wx' });
  console.log('Signed PromptPort v' + release.version + ' from ' + commit + ' (' + bytes.length + ' bytes).');
}
