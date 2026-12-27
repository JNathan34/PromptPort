// Part of the installed runtime. The public key, download source and launcher
// are never taken from a network response or from the writable data volume.
import { createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { gunzipSync } from 'node:zlib';

export const releaseKey = createPublicKey({
  key: Buffer.from('MCowBQYDK2VwAyEAodhZ2IElwYZ39nzl37gYytpG4nwaGjLAhGC1YccHL6k=', 'base64'),
  type: 'spki',
  format: 'der',
});
export const runtime = 1;
const feed = 'https://github.com/JNathan34/PromptPort/releases/latest/download/promptport-update.json';
const hosts = new Set(['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com']);
const limit = 2 * 1024 * 1024;
const lock = JSON.parse(readFileSync(new URL('./package-lock.json', import.meta.url), 'utf8'));

export function stable(version) {
  return typeof version === 'string' && /^(?:0|[1-9]\d{0,6})(?:\.(?:0|[1-9]\d{0,6})){2}$/.test(version);
}
export function newer(a, b) {
  if (!stable(a) || !stable(b)) throw Error('Invalid release version.');
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  return (left[0] - right[0] || left[1] - right[1] || left[2] - right[2]) > 0;
}

export async function downloadRelease() {
  const signal = AbortSignal.timeout(30000);
  let url = new URL(feed);
  for (let n = 0; n < 5; n++) {
    if (url.protocol !== 'https:' || !hosts.has(url.hostname) || url.port || url.username || url.password)
      throw Error('Unexpected release host.');
    const r = await fetch(url, {
      signal,
      redirect: 'manual',
      headers: { 'User-Agent': 'PromptPort-Updater', 'Cache-Control': 'no-cache' },
    });
    if (r.status >= 300 && r.status < 400 && r.headers.has('location')) {
      await r.body?.cancel();
      url = new URL(r.headers.get('location'), url);
      continue;
    }
    if (!r.ok || !r.body || Number(r.headers.get('content-length')) > limit) {
      await r.body?.cancel();
      throw Error('Release download failed.');
    }
    let size = 0;
    const chunks = [];
    for await (const chunk of r.body) {
      size += chunk.length;
      if (size > limit) throw Error('Release too large.');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }
  throw Error('Too many redirects.');
}

const fixed = new Set(['launcher.mjs', 'update-store.mjs', 'update-package.mjs', 'update-worker.mjs']);
export function appFile(name) {
  return (
    name === 'package.json' ||
    name === 'package-lock.json' ||
    (/^[a-z][a-z0-9-]*\.mjs$/.test(name) && !fixed.has(name)) ||
    /^public\/[a-z][a-z0-9-]*\.(js|html|css|svg)$/.test(name)
  );
}

function production(packages) {
  return Object.fromEntries(Object.entries(packages).filter(([name, pkg]) => name && !pkg.dev));
}
function decode(data) {
  if (typeof data !== 'string' || !data.length) throw Error('Missing release data.');
  const bytes = Buffer.from(data, 'base64');
  if (bytes.toString('base64') !== data) throw Error('Invalid release encoding.');
  return bytes;
}
export function verifyRelease(bytes, key = releaseKey) {
  if (!Buffer.isBuffer(bytes) || bytes.length > limit) throw Error('Invalid release size.');
  const envelope = JSON.parse(bytes.toString('utf8'));
  const payload = decode(envelope.payload);
  const signature = decode(envelope.signature);
  if (!verify(null, payload, key, signature)) throw Error('Invalid release signature.');
  // Only signed data may be decompressed, parsed as code or written to disk.
  const release = JSON.parse(gunzipSync(payload, { maxOutputLength: 8 * 1024 * 1024 }).toString('utf8'));
  const { version, notes, files } = release;
  if (!stable(version) || typeof notes !== 'string' || notes.length > 1600)
    throw Error('Invalid release metadata.');
  if (!files || Object.keys(files).length > 128) throw Error('Invalid release files.');
  for (const [name, source] of Object.entries(files)) {
    if (!appFile(name) || typeof source !== 'string' || !source.length) throw Error('Unexpected release file.');
  }
  for (const file of ['server.mjs', 'public/index.html', 'public/app.js', 'public/styles.css']) {
    if (!Object.hasOwn(files, file)) throw Error('Incomplete release.');
  }
  const pkg = JSON.parse(files['package.json']);
  const next = JSON.parse(files['package-lock.json']);
  if (
    pkg.name !== 'promptport' ||
    pkg.version !== version ||
    next.version !== version ||
    next.packages[''].version !== version ||
    !isDeepStrictEqual(pkg.dependencies, next.packages[''].dependencies)
  )
    throw Error('Inconsistent package metadata.');
  // Reuse the read-only image dependencies. Never install npm packages or run
  // lifecycle scripts on a server in response to an update request.
  const compatible =
    release.runtime === runtime &&
    isDeepStrictEqual(pkg.engines, lock.packages[''].engines) &&
    isDeepStrictEqual(pkg.dependencies, lock.packages[''].dependencies) &&
    isDeepStrictEqual(production(next.packages), production(lock.packages));
  return { version, notes, files, compatible };
}
