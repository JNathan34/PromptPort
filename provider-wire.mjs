import { randomUUID } from 'node:crypto';
import { fail } from './queue.mjs';
import { estimateTokens, reportedTokens } from './token-usage.mjs';

// Only forward normalized inputs. Never copy arbitrary client options or enable
// provider-hosted tools, file lookups, conversation storage or paid fallbacks.
export function nativeRequest(provider, input) {
  const gemini = provider === 'gemini';
  const { model, messages, images = [], tools = [], outputSchema, outputLimit, stream } = input;
  const system = [],
    history = [];
  const calls = new Map();
  const text = (value) => (gemini ? { text: value } : { type: 'text', text: value });
  function part(value) {
    if (typeof value === 'string') return text(value);
    if (value.type === 'document') return text(JSON.stringify({ filename: value.name, text: value.text }));
    const { url } = images[value.index - 1];
    const data = url.slice(url.indexOf(',') + 1),
      mimeType = url.slice(5, url.indexOf(';'));
    return gemini
      ? { inlineData: { mimeType, data } }
      : { type: 'image', source: { type: 'base64', media_type: mimeType, data } };
  }
  for (const m of messages) {
    if (m.type === 'function_call') {
      let args;
      try {
        args = JSON.parse(m.arguments);
      } catch {}
      if (!args || typeof args !== 'object' || Array.isArray(args))
        throw fail(400, 'Function arguments must be a JSON object.');
      calls.set(m.call_id, m.name);
      history.push(
        gemini
          ? {
              role: 'model',
              parts: [
                {
                  functionCall: { name: m.name, args },
                  ...(m.signature ? { thoughtSignature: m.signature } : {}),
                },
              ],
            }
          : { role: 'assistant', content: [{ type: 'tool_use', id: m.call_id, name: m.name, input: args }] }
      );
      continue;
    }
    if (m.type === 'function_call_output') {
      const name = calls.get(m.call_id);
      if (!name) throw fail(400, 'Send the original function call with its result.');
      calls.delete(m.call_id);
      history.push(
        gemini
          ? { role: 'user', parts: [{ functionResponse: { name, response: { output: m.output } } }] }
          : { role: 'user', content: [{ type: 'tool_result', tool_use_id: m.call_id, content: m.output }] }
      );
      continue;
    }
    const { role, content } = m;
    if (role === 'system' || role === 'developer') {
      system.push(content);
      continue;
    }
    if (role === 'assistant' && content === '') continue;
    const parts = (Array.isArray(content) ? content : [content]).map(part);
    history.push(
      gemini ? { role: role === 'assistant' ? 'model' : 'user', parts } : { role, content: parts }
    );
  }
  if (!history.length) throw fail(400, 'Include a user message.');
  if (outputLimit != null && (!Number.isSafeInteger(outputLimit) || outputLimit < 1))
    throw fail(400, 'The output token limit must be a positive integer.');
  const limit = Math.min(outputLimit ?? 8192, 16384);
  if (gemini) {
    const method = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
    return {
      path: 'models/' + encodeURIComponent(model) + ':' + method,
      payload: {
        contents: history,
        ...(tools.length
          ? {
              tools: [
                {
                  functionDeclarations: tools.map(({ name, description, inputSchema }) => ({
                    name,
                    description,
                    parametersJsonSchema: inputSchema,
                  })),
                },
              ],
            }
          : {}),
        ...(system.length ? { systemInstruction: { parts: system.map(text) } } : {}),
        generationConfig: {
          maxOutputTokens: limit,
          ...(outputSchema ? { responseMimeType: 'application/json', responseJsonSchema: outputSchema } : {}),
        },
      },
    };
  }
  return {
    path: 'messages',
    payload: {
      model,
      messages: history,
      max_tokens: limit,
      stream: !!stream,
      ...(tools.length
        ? {
            tools: tools.map(({ name, description, inputSchema }) => ({
              name,
              description,
              input_schema: inputSchema,
            })),
            tool_choice: { type: 'auto', disable_parallel_tool_use: true },
          }
        : {}),
      ...(system.length ? { system: system.join('\n\n') } : {}),
      ...(outputSchema ? { output_config: { format: { type: 'json_schema', schema: outputSchema } } } : {}),
    },
  };
}

async function* events(response, signal) {
  const decoder = new TextDecoder();
  let buffer = '';
  function parse(block) {
    const data = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n');
    return data ? JSON.parse(data) : null;
  }
  for await (const chunk of response.body) {
    signal.throwIfAborted();
    buffer += decoder.decode(chunk, { stream: true });
    const blocks = buffer.split(/\r?\n\r?\n/);
    buffer = blocks.pop();
    if (buffer.length > 4 * 1024 * 1024) throw Error('Oversized provider event');
    for (const block of blocks) {
      const event = parse(block);
      if (event) yield event;
    }
  }
  const tail = parse(buffer + decoder.decode());
  if (tail) yield tail;
}

function usageFor(gemini, usage) {
  if (gemini) {
    const { promptTokenCount: input, candidatesTokenCount, thoughtsTokenCount = 0 } = usage;
    return reportedTokens({
      inputTokens: input,
      outputTokens: candidatesTokenCount + thoughtsTokenCount,
      cachedInputTokens: usage.cachedContentTokenCount,
      reasoningOutputTokens: thoughtsTokenCount,
    });
  }
  const cached = usage.cache_read_input_tokens ?? 0;
  return reportedTokens({
    inputTokens: usage.input_tokens + cached + (usage.cache_creation_input_tokens ?? 0),
    cachedInputTokens: cached,
    outputTokens: usage.output_tokens,
  });
}

export async function readReply(provider, response, input, onDelta, signal) {
  const gemini = provider === 'gemini';
  let text = '',
    reason,
    call,
    stopped = false;
  const usage = {};
  function requestedFunction(name, args, id, signature) {
    if (
      call ||
      !input.tools?.some((t) => t.name === name) ||
      !args ||
      typeof args !== 'object' ||
      Array.isArray(args)
    )
      throw fail(502, 'The provider must return at most one declared client function.');
    call = {
      name,
      call_id: typeof id === 'string' && /^[\w-]{1,128}$/.test(id) ? id : 'call_' + randomUUID(),
      arguments: JSON.stringify(args),
      ...(signature ? { extra_content: { google: { thought_signature: signature } } } : {}),
    };
  }
  function append(value) {
    if (typeof value !== 'string' || !value) return;
    text += value;
    if (input.stream) onDelta(value);
  }
  const chunks = input.stream ? events(response, signal) : [await response.json()];
  for await (const item of chunks) {
    signal.throwIfAborted();
    if (item.error || item.type === 'error') throw fail(502, 'The provider interrupted this reply.');
    if (gemini) {
      const candidate = item.candidates?.[0];
      for (const part of candidate?.content?.parts || []) {
        if (part.thought) continue;
        const fn = part.functionCall;
        if (fn) requestedFunction(fn.name, fn.args || {}, fn.id, part.thoughtSignature);
        else append(part.text);
      }
      Object.assign(usage, item.usageMetadata);
      reason = candidate?.finishReason || reason;
      if (item.promptFeedback?.blockReason) throw fail(422, 'Gemini declined this prompt.');
    } else if (!input.stream) {
      for (const part of item.content || []) {
        if (part.type === 'text') append(part.text);
        if (part.type === 'tool_use') requestedFunction(part.name, part.input, part.id);
      }
      Object.assign(usage, item.usage);
      reason = item.stop_reason;
    } else {
      if (item.type === 'message_start') Object.assign(usage, item.message?.usage);
      if (item.type === 'content_block_start' && item.content_block?.type === 'text')
        append(item.content_block.text);
      if (item.type === 'content_block_delta' && item.delta?.type === 'text_delta') append(item.delta.text);
      if (item.type === 'message_delta') {
        Object.assign(usage, item.usage);
        reason = item.delta?.stop_reason || reason;
      }
      if (item.type === 'message_stop') stopped = true;
    }
  }
  const reported = usageFor(gemini, usage);
  function incomplete(message) {
    throw Object.assign(fail(502, message), { usage: reported });
  }
  // Short client probes may use only one token. Preserve any partial text
  // and report the limit explicitly, without executing a truncated call.
  if (!gemini && input.stream && !stopped) incomplete('The provider interrupted this reply.');
  if (reason === 'MAX_TOKENS' || reason === 'max_tokens')
    return { limited: true, text, usage: reported || estimateTokens(JSON.stringify(input.messages), text) };
  if (call && reason === (gemini ? 'STOP' : 'tool_use'))
    return {
      text: '',
      call,
      usage: reported || estimateTokens(JSON.stringify(input.messages), JSON.stringify(call)),
    };
  if (!text || (gemini ? reason !== 'STOP' : !['end_turn', 'stop_sequence'].includes(reason)))
    incomplete('The provider did not finish a text reply.');
  if (input.outputSchema) {
    try {
      JSON.parse(text);
    } catch {
      incomplete('The provider returned invalid JSON.');
    }
  }
  return { text, usage: reported || estimateTokens(JSON.stringify(input.messages), text) };
}
