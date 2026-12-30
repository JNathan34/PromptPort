import { createHash } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, mkdtemp, rename, rm, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { Readable, Transform } from 'node:stream';
import { promisify } from 'node:util';

// The two vendors distribute their own native binaries. Nothing is downloaded
// during the image build or before the owner requests the relevant agent.
const releases = {
  gemini: {
    version: '1.6.5',
    member: 'antigravity',
    url: (version, cpu) =>
      'https://github.com/google-antigravity/antigravity-cli/releases/download/' +
      version +
      '/agy_cli_linux_' +
      cpu +
      '.tar.gz',
    algorithm: 'sha256',
    encoding: 'hex',
    x64: '308f1921e3148e6bd0a3414c033b2e131eca530016c633bb3a0283c7c2d5130b',
    arm64: 'd6e8f61839a3a4a6fa9e81c2c2621dca02949173f1fa6bc5676f89b8b65abd77',
  },
  claude: {
    version: '2.1.358',
    member: 'package/claude',
    url: (version, cpu) =>
      'https://registry.npmjs.org/@anthropic-ai/claude-code-linux-' +
      cpu +
      '/-/claude-code-linux-' +
      cpu +
      '-' +
      version +
      '.tgz',
    algorithm: 'sha512',
    encoding: 'base64',
    x64: 'hJzq7K+oWwLZAe6VlpCAvk2WE3ZQKybzSveBE3a+9VD5ICQHkoc+J5wu1aiabJuTafMImHES9i9CQYI6LfF1KA==',
    arm64: 'Ygp6cwBQruDgABJMGuNqU9vzBke06TY2XnS6TWr+7LgQfiKSBwqrrTFmKCICdVQRZIw1+Z8OToxAMqvUq+caEg==',
  },
};

export class Notice extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function requireInput(ok, message, status) {
  if (!ok) throw new Notice(message, status);
}

const exec = promisify(execFile);
export const run = (command, args) =>
  exec(command, args, {
    encoding: 'utf8',
    timeout: 20000,
    maxBuffer: 512 * 1024,
    killSignal: 'SIGKILL',
  });

// Never feed an unverified archive to tar. Only the one executable goes
// into the account volume, atomically, with owner-only permissions.
export async function download(url, archive, release, digest) {
  const response = await fetch(url, { signal: AbortSignal.timeout(240000) });
  if (!response.ok || !response.url.startsWith('https://')) throw Error('Download failed.');
  const hash = createHash(release.algorithm);
  let length = 0;
  await pipeline(
    Readable.fromWeb(response.body),
    new Transform({
      transform(chunk, encoding, cb) {
        length += chunk.length;
        if (length > 384 * 1024 * 1024) return cb(Error('Unexpected download size.'));
        hash.update(chunk);
        cb(null, chunk);
      },
    }),
    createWriteStream(archive, { flags: 'wx', mode: 0o600 })
  );
  if (hash.digest(release.encoding) !== digest) throw Error('Incorrect archive digest.');
}

async function install(release, destination) {
  const cpu = process.arch;
  requireInput(
    process.platform === 'linux' && ['x64', 'arm64'].includes(cpu),
    'This agent needs Linux on an x64 or arm64 host.',
    503
  );
  const parent = join(process.env.HOME, '.promptport');
  await mkdir(parent, { recursive: true, mode: 0o700 });
  for (const old of await readdir(parent))
    if (/^setup-[a-zA-Z0-9]{6}$/.test(old)) await rm(join(parent, old), { recursive: true, force: true });
  const dir = await mkdtemp(join(parent, 'setup-'));
  try {
    const archive = join(dir, 'runtime.tgz');
    const executable = join(dir, 'program');
    await download(release.url(release.version, cpu), archive, release, release[cpu]);
    const tar = spawn('/usr/bin/tar', ['-xOzf', archive, release.member], {
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const result = new Promise((resolve, reject) => {
      tar.once('error', reject);
      tar.once('close', (code) => (code === 0 ? resolve() : reject(Error('Unpack failed.'))));
    });
    await Promise.all([
      result,
      pipeline(tar.stdout, createWriteStream(executable, { flags: 'wx', mode: 0o700 })),
    ]);
    await rename(executable, destination);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function runtime(provider) {
  const release = releases[provider];
  const file = join(process.env.HOME, '.promptport', provider + '-' + release.version);
  let pending = false,
    failed = false;
  return {
    file,
    state() {
      return {
        installed: existsSync(file),
        installing: pending,
        installFailed: failed,
        version: release.version,
      };
    },
    prepare() {
      if (existsSync(file) || pending) return;
      failed = false;
      pending = true;
      install(release, file)
        .catch(() => {
          failed = true;
        })
        .finally(() => {
          pending = false;
        });
    },
  };
}

// Subprocesses run in a dedicated group. script(1) hangs up the separate
// terminal session when the PTY master closes.
export function stopProcess(proc) {
  if (!proc?.pid || proc.exitCode !== null || proc.signalCode !== null) return;
  const stop = (signal) => {
    if (proc.exitCode !== null || proc.signalCode !== null) return;
    try {
      process.kill(-proc.pid, signal);
    } catch {
      proc.kill(signal);
    }
  };
  stop('SIGTERM');
  setTimeout(() => stop('SIGKILL'), 1500).unref();
}
