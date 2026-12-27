import {
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { newer, stable, verifyRelease } from './update-package.mjs';
import pkg from './package.json' with { type: 'json' };

function sync(path) {
  // FlushFileBuffers requires write access to a regular file on Windows.
  const fd = openSync(path, process.platform === 'win32' ? 'r+' : 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}
function publish(temp, path, directory) {
  renameSync(temp, path);
  if (process.platform !== 'win32') sync(directory);
}
function atomic(path, contents, directory) {
  writeFileSync(path + '.next', contents, { mode: 0o600, flush: true });
  publish(path + '.next', path, directory);
}
function validate(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    if (db.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw Error('Database check failed.');
  } finally {
    db.close();
  }
}

export function updateStore(root, data, key) {
  const dir = join(data, '.updates');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // A second launcher must not interpret a live trial as an interrupted one.
  const lock = new DatabaseSync(join(dir, 'lock.db'));
  lock.exec('BEGIN EXCLUSIVE');
  const stateFile = join(dir, 'state.json');
  const dbFile = join(data, 'promptport.db');
  const snapshot = join(dir, 'previous.db');
  let state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : {};
  for (const value of [state.active, state.trial]) {
    if (value != null && !stable(value)) throw Error('Invalid update state.');
  }
  function save(next) {
    atomic(stateFile, JSON.stringify(next), dir);
    state = next;
  }
  function file(version) {
    if (!stable(version)) throw Error('Invalid release version.');
    return join(dir, 'release-' + version + '.json');
  }
  function stage(version) {
    if (!version || !newer(version, pkg.version)) {
      return { version: pkg.version, path: root, dispose() {} };
    }
    const release = verifyRelease(readFileSync(file(version)), key);
    if (release.version !== version || !release.compatible) throw Error('Installed update is incompatible.');
    // Always materialise a fresh verified copy. Never execute an unpacked tree
    // left over from an earlier run or load dependencies from the data volume.
    const path = mkdtempSync(join(tmpdir(), 'promptport-app-'));
    const dispose = () => rmSync(path, { recursive: true, force: true, maxRetries: 3 });
    try {
      mkdirSync(join(path, 'public'));
      for (const [name, text] of Object.entries(release.files)) {
        writeFileSync(join(path, name), text, { flag: 'wx', mode: 0o600 });
      }
      symlinkSync(join(root, 'node_modules'), join(path, 'node_modules'), 'junction');
      return { path, version, dispose };
    } catch (e) {
      dispose();
      throw e;
    }
  }
  function prepare(bytes, version) {
    atomic(file(version), bytes, dir);
    return stage(version);
  }
  // Both HTTP listeners and the old SQLite connection have closed here.
  function begin(version) {
    const temp = snapshot + '.next';
    rmSync(temp, { force: true });
    const db = new DatabaseSync(dbFile, { readOnly: true });
    try {
      db.prepare('VACUUM INTO ?').run(temp);
    } finally {
      db.close();
    }
    validate(temp);
    sync(temp);
    publish(temp, snapshot, dir);
    save({ ...state, trial: version });
  }
  function finish(ok, version, message) {
    const previous = state.active;
    save({
      active: ok ? version : previous,
      result: { ok, version, message, at: Date.now() },
    });
    // Retain one previous bundle alongside its database snapshot.
    if (ok) {
      try {
        for (const name of readdirSync(dir)) {
          const v = /^release-(.+)\.json$/.exec(name)?.[1];
          if (stable(v) && v !== version && v !== previous) rmSync(file(v));
        }
      } catch {
        console.warn('Could not remove an older release bundle.');
      }
    }
  }
  function rollback(version, message) {
    // Keep the marker and the original snapshot until restoration is durable.
    // If power is lost midway the same restoration is repeated on next boot.
    if (state.trial) {
      validate(snapshot);
      copyFileSync(snapshot, dbFile + '.restore');
      sync(dbFile + '.restore');
      for (const suffix of ['-wal', '-shm', '-journal']) rmSync(dbFile + suffix, { force: true });
      publish(dbFile + '.restore', dbFile, data);
    }
    finish(false, version, message);
  }
  if (state.trial) rollback(state.trial, 'The update was interrupted. The previous version was restored.');
  return {
    current: () => stage(state.active),
    result: () => state.result || null,
    prepare,
    begin,
    finish,
    rollback,
    close: () => lock.close(),
  };
}
