import { spawn } from 'node:child_process';
import { readFile, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { Notice, requireInput, run, stopProcess } from './runtime.mjs';

function size({ cols, rows }) {
  requireInput(
    Number.isInteger(cols) && Number.isInteger(rows) && cols >= 20 && cols <= 320 && rows >= 6 && rows <= 120,
    'Invalid terminal size.'
  );
  return { cols: String(cols), rows: String(rows) };
}

export class Claude {
  constructor(file) {
    this.file = file;
  }
  async status() {
    const result = await run(this.file, ['auth', 'status', '--json']).catch((e) => e);
    let state;
    try {
      state = JSON.parse(result.stdout);
    } catch {}
    if (typeof state?.loggedIn !== 'boolean') throw new Notice('Could not check Claude Code sign-in.', 503);
    return { signedIn: state.loggedIn };
  }
  open(data) {
    const { cols, rows } = size(data);
    this.close();
    const ttyFile = '/tmp/pp-' + randomUUID();
    // Fixed command and executable. Input is only sent to the native program's
    // terminal. The dashboard cannot pass shell commands or CLI arguments.
    const proc = spawn(
      '/usr/bin/script',
      [
        '-qefc',
        'stty rows "$LINES" cols "$COLUMNS" && tty > "$TTY_FILE" && exec "$CLAUDE_BIN" --safe-mode --tools ""',
        '/dev/null',
      ],
      {
        detached: true,
        stdio: ['pipe', 'pipe', 'ignore'],
        env: {
          ...process.env,
          SHELL: '/bin/sh',
          TERM: 'xterm-256color',
          COLORTERM: 'truecolor',
          DISABLE_AUTOUPDATER: '1',
          COLUMNS: cols,
          LINES: rows,
          TTY_FILE: ttyFile,
          CLAUDE_BIN: this.file,
        },
      }
    );
    const term = (this.term = { proc, ttyFile, cols, rows, offset: 0, output: Buffer.alloc(0), sequence: 0 });
    proc.on('error', () => {
      term.ended = true;
    });
    proc.on('close', () => {
      term.ended = true;
    });
    proc.stdin.on('error', () => {
      term.ended = true;
    });
    proc.stdout.on('data', (chunk) => {
      if (this.term !== term || term.ended) return;
      if (term.output.length + chunk.length > 768 * 1024) {
        term.overflow = term.ended = true;
        stopProcess(proc);
        return;
      }
      term.output = Buffer.concat([term.output, chunk]);
    });
    return { ok: true };
  }
  async io(data) {
    const term = this.term;
    requireInput(term, 'Open Claude Code again.', 409);
    const { offset, sequence, input } = data;
    requireInput(
      Number.isSafeInteger(offset) &&
        offset >= term.offset &&
        offset <= term.offset + term.output.length &&
        Number.isSafeInteger(sequence) &&
        (sequence === term.sequence + 1 || sequence === term.sequence) &&
        typeof input === 'string' &&
        Buffer.byteLength(input) <= 32768,
      'Invalid terminal input.'
    );
    const { cols, rows } = size(data);
    if (!term.ended && (cols !== term.cols || rows !== term.rows)) {
      const device = (await readFile(term.ttyFile, 'utf8').catch(() => '')).trim();
      if (/^\/dev\/pts\/\d+$/.test(device) && this.term === term && !term.ended) {
        await run('/usr/bin/stty', ['-F', device, 'rows', rows, 'cols', cols]);
        Object.assign(term, { cols, rows });
      }
    }
    requireInput(this.term === term, 'The terminal closed.', 409);
    if (sequence > term.sequence) {
      if (input && !term.ended && term.proc.stdin.writable) term.proc.stdin.write(input);
      term.sequence = sequence;
    }
    // Retain unacknowledged bytes for a retry, never a transcript on disk.
    term.output = term.output.subarray(offset - term.offset);
    term.offset = offset;
    const bytes = term.output.subarray(0, 65536);
    const more = bytes.length < term.output.length;
    return {
      output: bytes.toString('base64'),
      offset: offset + bytes.length,
      ended: !!term.ended && !more,
      overflow: !!term.overflow,
      more,
    };
  }
  async action(action, data) {
    if (action === 'start') return this.open(data);
    if (action === 'io') return this.io(data);
    if (action === 'logout') {
      this.close();
      await run(this.file, ['auth', 'logout']);
      return this.status();
    }
    throw new Notice('Unsupported Claude Code action.');
  }
  close() {
    const term = this.term;
    this.term = null;
    if (term) {
      stopProcess(term.proc);
      rm(term.ttyFile, { force: true }).catch(() => {});
      term.output = Buffer.alloc(0);
    }
  }
  dispose() {
    this.close();
  }
}
