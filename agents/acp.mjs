import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { Notice, requireInput, stopProcess } from './runtime.mjs';

const closed = () => new Notice('The Google agent stopped. Start a new chat.', 503);
function agentError(error) {
  if (error.code === -32000)
    return new Notice('Sign in to Google again to start an Antigravity session.', 409);
  if (/quota|limit exceeded|exhausted|429/i.test(error.message))
    return new Notice('Google reports a usage limit. Check the remaining allowance and reset time.', 429);
  return new Notice('Antigravity could not complete that action. Check your account and try again.', 502);
}

// Only expose Gemini choices advertised for this session. Some ACP releases
// use option groups. Others still provide the older models block.
export function choices(result) {
  const config = result.configOptions?.find((o) => o.id === 'model' || o.category === 'model');
  const entries = [];
  function visit(items, parent = '') {
    for (const item of items ?? []) {
      const label = String(item.name || item.modelId || item.value || '').trim();
      if (Array.isArray(item.options)) {
        visit(item.options, label);
        continue;
      }
      const id = item.modelId ?? item.value;
      if (typeof id !== 'string' || !id || id.length > 240 || entries.some((m) => m.id === id)) continue;
      if (!/gemini/i.test([id, label, parent].join(' '))) continue;
      entries.push({ id, name: label.slice(0, 120) || id });
    }
  }
  visit(config?.options || result.models?.availableModels);
  return {
    models: entries,
    current: config?.currentValue ?? result.models?.currentModelId,
    configId: config?.id,
  };
}

export class GoogleChat {
  constructor(file, cwd) {
    this.proc = spawn(
      file,
      ['--no-server', 'acp', '--disable-telemetry', '--include-default-customizations=false'],
      {
        cwd,
        stdio: ['pipe', 'pipe', 'ignore'],
        detached: true,
      }
    );
    this.next = 0;
    this.pending = new Map();
    this.text = '';
    this.working = false;
    this.proc.on('error', () => this.close());
    this.proc.on('close', () => this.close());
    this.proc.stdin.on('error', () => this.close());
    const lines = createInterface({ input: this.proc.stdout, crlfDelay: Infinity });
    lines.on('line', (line) => {
      try {
        this.receive(JSON.parse(line));
      } catch {
        /* Ignore non-protocol startup messages. */
      }
    });
  }
  write(msg) {
    if (this.dead || !this.proc.stdin.writable) throw closed();
    this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n');
  }
  call(method, params, ms = 32000) {
    const id = ++this.next;
    return new Promise((resolve, reject) => {
      this.write({ id, method, params });
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Notice('Google took too long to reply. Start a new chat.', 504));
        this.close();
      }, ms);
      this.pending.set(id, { resolve, reject, timer });
    });
  }
  receive(msg) {
    if (!msg || msg.jsonrpc !== '2.0' || this.dead) return;
    if (msg.method && msg.id != null) {
      // No delegated tools, file operations, or shell access from the client.
      if (msg.method === 'session/request_permission') {
        this.denied = true;
        this.write({ id: msg.id, result: { outcome: { outcome: 'cancelled' } } });
      } else this.write({ id: msg.id, error: { code: -32601, message: 'Unsupported client method' } });
      return;
    }
    if (msg.method === 'session/update' && msg.params?.sessionId === this.sessionId && this.working) {
      const update = msg.params.update;
      if (
        update?.sessionUpdate === 'agent_message_chunk' &&
        update.content?.type === 'text' &&
        typeof update.content.text === 'string'
      ) {
        this.text += update.content.text;
        if (this.text.length > 128000) {
          this.text = this.text.slice(0, 128000);
          this.error = 'Reply reached the display limit. Start a new chat.';
          this.close();
        }
      }
      return;
    }
    if (msg.method || msg.id == null) return;
    const request = this.pending.get(msg.id);
    if (!request) return;
    this.pending.delete(msg.id);
    clearTimeout(request.timer);
    if (msg.error) request.reject(agentError(msg.error));
    else request.resolve(msg.result);
  }
  async start(cwd) {
    const init = await this.call('initialize', {
      protocolVersion: 1,
      clientInfo: { name: 'promptport', version: '0.5.0' },
      clientCapabilities: {},
    });
    requireInput(init?.protocolVersion === 1, 'Update the Google agent to continue.', 503);
    const session = await this.call('session/new', { cwd, mcpServers: [] });
    this.sessionId = session.sessionId;
    const { models, current, configId } = choices(session);
    requireInput(
      this.sessionId && models.length,
      'No Gemini model is available for this Google account in Antigravity.',
      409
    );
    this.configId = configId;
    this.models = models;
    this.current = current;
    return { models, model: models.find((m) => m.id === current)?.id || models[0].id };
  }
  prompt({ text, model }) {
    requireInput(!this.working, 'Wait for the current response or stop it.', 409);
    requireInput(
      this.models?.some((m) => m.id === model),
      'Choose a listed Gemini model.'
    );
    requireInput(
      typeof text === 'string' && text.trim() && text.length <= 16000,
      'Enter up to 16,000 characters.'
    );
    requireInput(
      !/^[\/!]/.test(text.trim()),
      'This chat accepts messages only. Use the buttons for agent controls.'
    );
    this.working = true;
    this.stopped = this.denied = false;
    this.text = this.error = '';
    void this.reply(text, model);
  }
  async reply(text, model) {
    const sessionId = this.sessionId;
    try {
      if (model !== this.current) {
        if (this.configId)
          await this.call('session/set_config_option', { sessionId, configId: this.configId, value: model });
        else await this.call('session/set_model', { sessionId, modelId: model });
        this.current = model;
      }
      if (this.stopped) return;
      const result = await this.call(
        'session/prompt',
        { sessionId, prompt: [{ type: 'text', text: text.trim() }] },
        300000
      );
      if (result?.stopReason === 'cancelled') this.stopped = true;
      if (result?.stopReason === 'refusal') this.error = 'Gemini declined this message.';
      if (!this.stopped && !this.denied && !this.error && !this.text)
        this.error = 'Google returned no message. Check your allowance or try another Gemini model.';
    } catch (e) {
      if (!this.error && !this.stopped)
        this.error = e instanceof Notice ? e.message : 'Google could not finish the response.';
    } finally {
      clearTimeout(this.stopTimer);
      this.working = false;
    }
  }
  read(offset) {
    requireInput(
      Number.isInteger(offset) && offset >= 0 && offset <= this.text.length,
      'Invalid message position.'
    );
    return {
      text: this.text.slice(offset, offset + 32000),
      more: this.text.length > offset + 32000,
      working: this.working,
      stopped: this.stopped,
      error: this.error,
      denied: this.denied,
      ended: !!this.dead,
    };
  }
  stop() {
    if (!this.working || this.dead || this.stopped) return;
    this.stopped = true;
    this.write({ method: 'session/cancel', params: { sessionId: this.sessionId } });
    this.stopTimer = setTimeout(() => {
      this.error = 'The agent did not acknowledge Stop. Start a new chat to continue.';
      this.close();
    }, 5000);
  }
  close() {
    if (this.dead) return;
    clearTimeout(this.stopTimer);
    this.dead = true;
    stopProcess(this.proc);
    for (const { timer, reject } of this.pending.values()) {
      clearTimeout(timer);
      reject(closed());
    }
    this.pending.clear();
  }
}
