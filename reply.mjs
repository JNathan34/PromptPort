import { randomUUID } from 'node:crypto';
import { standardUsage } from './token-usage.mjs';

const uid = (prefix) => prefix + randomUUID().replaceAll('-', '');
const now = () => Math.floor(Date.now() / 1000);
function usage(t) {
  if (t.source !== 'reported') return null;
  return {
    input_tokens: t.input,
    input_tokens_details: { cached_tokens: t.cached },
    output_tokens: t.output,
    output_tokens_details: { reasoning_tokens: t.reasoning },
    total_tokens: t.input + t.output,
  };
}

function chatReply(request, write) {
  const base = { id: uid('chatcmpl-'), created: now(), model: request.model };
  function chunk(delta, finish_reason = null) {
    write({ ...base, object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason }] });
  }
  return {
    start: () => chunk({ role: 'assistant' }),
    delta: (content) => chunk({ content }),
    fail(message) {
      write({ error: { message, type: 'upstream_error' } });
      write('[DONE]');
    },
    finish(result) {
      const usage = result.usage.source === 'reported' ? standardUsage(result.usage) : null;
      const tool = result.call && {
        id: result.call.call_id,
        type: 'function',
        function: { name: result.call.name, arguments: result.call.arguments },
        ...(result.call.extra_content ? { extra_content: result.call.extra_content } : {}),
      };
      const finish_reason = tool ? 'tool_calls' : result.limited ? 'length' : 'stop';
      if (!request.stream) {
        const message = {
          role: 'assistant',
          content: tool ? null : result.text,
          ...(tool ? { tool_calls: [tool] } : {}),
        };
        return {
          ...base,
          object: 'chat.completion',
          choices: [{ index: 0, message, finish_reason }],
          ...(usage ? { usage } : {}),
        };
      }
      if (tool) chunk({ tool_calls: [{ index: 0, ...tool }] });
      chunk({}, finish_reason);
      if (request.includeUsage && usage)
        write({ ...base, object: 'chat.completion.chunk', choices: [], usage });
      write('[DONE]');
    },
  };
}

// Responses uses typed events, not Chat Completions chunks or a [DONE] marker.
function responsesReply(request, write) {
  const base = {
    id: uid('resp_'),
    object: 'response',
    created_at: now(),
    completed_at: null,
    status: 'in_progress',
    model: request.model,
    output: [],
    usage: null,
    error: null,
    incomplete_details: null,
    store: false,
    instructions: null,
    metadata: {},
    parallel_tool_calls: false,
    temperature: null,
    top_p: null,
    tool_choice: request.tools.length ? 'auto' : 'none',
    tools: request.tools.map(({ type, name, description, inputSchema }) => ({
      type,
      name,
      description,
      parameters: inputSchema,
      strict: false,
    })),
  };
  let sequence = 0,
    started = false;
  const id = uid('msg_');
  const message = { id, type: 'message', role: 'assistant', status: 'in_progress', content: [] };
  const part = { type: 'output_text', text: '', annotations: [], logprobs: [] };
  const location = { output_index: 0, item_id: id, content_index: 0 };
  const event = (type, payload) => write({ type, sequence_number: sequence++, ...payload }, type);
  function startMessage() {
    if (started) return;
    started = true;
    event('response.output_item.added', { output_index: 0, item: message });
    event('response.content_part.added', { ...location, part });
  }
  return {
    start() {
      event('response.created', { response: base });
      event('response.in_progress', { response: base });
    },
    delta(delta) {
      startMessage();
      event('response.output_text.delta', { ...location, delta, logprobs: [] });
    },
    fail(message) {
      event('response.failed', {
        response: { ...base, status: 'failed', error: { code: 'server_error', message } },
      });
    },
    finish(result) {
      const donePart = { ...part, text: result.text };
      const status = result.limited ? 'incomplete' : 'completed';
      const item = result.call
        ? { id: uid('fc_'), type: 'function_call', status: 'completed', ...result.call }
        : { ...message, status, content: [donePart] };
      const response = {
        ...base,
        status,
        incomplete_details: result.limited ? { reason: 'max_output_tokens' } : null,
        completed_at: result.limited ? null : now(),
        output: [item],
        usage: usage(result.usage),
      };
      if (!request.stream) return response;
      if (result.call) {
        const where = { output_index: 0, item_id: item.id };
        event('response.output_item.added', {
          output_index: 0,
          item: { ...item, arguments: '', status: 'in_progress' },
        });
        event('response.function_call_arguments.delta', { ...where, delta: item.arguments });
        event('response.function_call_arguments.done', { ...where, arguments: item.arguments });
      } else {
        startMessage();
        event('response.output_text.done', { ...location, text: result.text, logprobs: [] });
        event('response.content_part.done', { ...location, part: donePart });
      }
      event('response.output_item.done', { output_index: 0, item });
      event('response.' + status, { response });
    },
  };
}

export function createReply(res, request) {
  const write = (payload, event) => {
    if (res.destroyed || res.writableEnded) return;
    const data = typeof payload === 'string' ? payload : JSON.stringify(payload);
    res.write((event ? 'event: ' + event + '\n' : '') + 'data: ' + data + '\n\n');
  };
  const reply = (request.responses ? responsesReply : chatReply)(request, write);
  if (request.stream) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    reply.start();
    // A long reasoning step or a buffered function response may produce no
    // text for a while. SSE comments keep idle proxies open without events.
    const heartbeat = setInterval(() => {
      if (!res.destroyed && !res.writableEnded) res.write(': keep-alive\n\n');
    }, 15000).unref();
    res.once('close', () => clearInterval(heartbeat));
  }
  return {
    onDelta: request.stream ? reply.delta : () => {},
    finish(result) {
      const json = reply.finish(result);
      if (json) res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(json ? JSON.stringify(json) : undefined);
    },
    fail(message) {
      reply.fail(message);
      res.end();
    },
  };
}
