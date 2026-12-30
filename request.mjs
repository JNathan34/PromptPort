import { fail } from './queue.mjs';

const object = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const invalid = (message) => {
  throw fail(400, message);
};
const validName = (name) => typeof name === 'string' && /^[\w-]{1,64}$/.test(name);
const validId = (id) => typeof id === 'string' && /^[\w-]{1,128}$/.test(id);

function decode(url, mediaTypes) {
  if (typeof url !== 'string') invalid('Provide an inline base64 data URL.');
  const comma = url.indexOf(',');
  const header = comma < 0 || comma > 64 ? '' : url.slice(0, comma);
  const type = mediaTypes.find((t) => header === 'data:' + t + ';base64');
  if (!type)
    invalid(
      'Use a base64 data URL for ' + mediaTypes.join(', ') + '. Remote URLs and file IDs are not supported.'
    );
  const encoded = url.slice(comma + 1);
  if (!encoded || encoded.length % 4 || /[^A-Za-z0-9+/=]/.test(encoded))
    invalid('Invalid base64 attachment.');
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.toString('base64') !== encoded) invalid('Invalid base64 attachment.');
  return { type, bytes };
}

function imageInput(source) {
  const { type, bytes } = decode(source?.url, ['image/png', 'image/jpeg', 'image/webp']);
  const valid = {
    'image/png': bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a',
    'image/jpeg': bytes.subarray(0, 3).toString('hex') === 'ffd8ff',
    'image/webp': bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP',
  };
  if (!valid[type]) invalid('The image header does not match its media type.');
  const detail = source.detail ?? 'auto';
  if (!['auto', 'low', 'high', 'original'].includes(detail)) invalid('Unsupported image detail.');
  return { type: 'image', url: source.url, detail };
}

function documentText(source) {
  const { bytes } = decode(source?.file_data, [
    'text/plain',
    'text/markdown',
    'text/csv',
    'application/json',
  ]);
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    invalid('Use a UTF-8 text attachment.');
  }
  if (text.includes('\0')) invalid('Binary documents are not supported.');
  return {
    type: 'document',
    name: typeof source.filename === 'string' ? source.filename.slice(0, 128) : 'attachment',
    text,
  };
}

function functionSpecs(b, responses) {
  if (b.functions != null || b.function_call != null) invalid('Use tools with function definitions.');
  if (b.tool_choice != null && !['auto', 'none'].includes(b.tool_choice))
    invalid('Use auto or none for tool_choice.');
  if (b.tools == null || b.tool_choice === 'none') return [];
  if (!Array.isArray(b.tools) || b.tools.length > 32) invalid('Provide up to 32 function tools.');
  const names = new Set();
  return b.tools.map((t) => {
    const f = responses ? t : t?.function;
    if (t?.type !== 'function' || !validName(f?.name) || names.has(f.name))
      invalid('Only client functions with distinct names are supported.');
    if (f.strict === true)
      invalid('Strict function calls are not supported. Validate arguments in your client.');
    const inputSchema = f.parameters ?? { type: 'object', properties: {} };
    if (!object(inputSchema) || inputSchema.type !== 'object' || typeof (f.description ?? '') !== 'string')
      invalid('Use a text description and object parameters for each function.');
    names.add(f.name);
    return { type: 'function', name: f.name, description: f.description ?? '', inputSchema };
  });
}

function historyCall(callId, fn, signature) {
  if (!validId(callId) || !validName(fn?.name) || typeof fn.arguments !== 'string')
    invalid('Invalid function call in history.');
  const item = { type: 'function_call', call_id: callId, name: fn.name, arguments: fn.arguments };
  if (signature != null) {
    if (typeof signature !== 'string' || !/^[A-Za-z0-9+/_=-]+$/.test(signature))
      invalid('Invalid function metadata.');
    item.signature = signature;
  }
  return item;
}
function historyResult(id, output) {
  if (!validId(id) || typeof output !== 'string') invalid('Supply a call ID and text function output.');
  return { type: 'function_call_output', call_id: id, output };
}

// Convert both wire formats to the same stateless conversation. Binary data goes
// in dedicated Codex input items, never in the text prompt or token estimator.
export function parseRequest(b, responses, provider = 'codex') {
  const signature = (call) =>
    provider === 'gemini' ? call?.extra_content?.google?.thought_signature : undefined;
  if (typeof b.model !== 'string' || !/^[A-Za-z0-9][\w.:-]{0,127}$/.test(b.model))
    invalid('Select a model from the PromptPort model list.');
  if (b.stream !== undefined && typeof b.stream !== 'boolean') invalid('stream must be a boolean.');
  if (b.store || b.background || b.previous_response_id != null || b.conversation != null || b.prompt != null)
    invalid('PromptPort is stateless. Send the full conversation and use store: false.');
  if (b.n !== undefined && b.n !== 1) invalid('Only one reply per request is supported.');
  if (b.modalities && (!Array.isArray(b.modalities) || b.modalities.some((x) => x !== 'text')))
    invalid('PromptPort returns text or client function calls.');
  if (responses && b.reasoning != null && !object(b.reasoning)) invalid('Use a reasoning object.');
  const tools = functionSpecs(b, responses);
  const format = responses ? b.text?.format : b.response_format;
  let outputSchema;
  if (format != null && format.type !== 'text') {
    outputSchema = responses ? format.schema : format.json_schema?.schema;
    if (format.type !== 'json_schema' || !object(outputSchema) || outputSchema.type !== 'object')
      invalid('Use a text response or an object JSON schema.');
    if (tools.length) invalid('Use a JSON schema or client functions separately.');
  }

  const input = !responses
    ? b.messages
    : typeof b.input === 'string'
      ? [{ role: 'user', content: b.input }]
      : b.input;
  if (!Array.isArray(input) || !input.length || input.length > 100)
    invalid('Send between 1 and 100 messages.');
  const messages = [],
    images = [];
  let attachments = 0;
  if (responses && b.instructions != null) {
    if (typeof b.instructions !== 'string') invalid('instructions must be text.');
    messages.push({ role: 'developer', content: b.instructions });
  }
  for (const item of input) {
    if (!object(item)) invalid('Invalid message.');
    if (responses && item.type === 'function_call') {
      messages.push(historyCall(item.call_id, item, signature(item)));
      continue;
    }
    if (responses && item.type === 'function_call_output') {
      messages.push(historyResult(item.call_id, item.output));
      continue;
    }
    if (!responses && item.role === 'tool') {
      messages.push(historyResult(item.tool_call_id, item.content));
      continue;
    }
    if (
      (responses && item.type != null && item.type !== 'message') ||
      !['user', 'assistant', 'developer', 'system'].includes(item.role)
    )
      invalid('Unsupported message type or role.');
    let { content } = item;
    if (Array.isArray(content) && content.length) {
      const parts = content.map((p) => {
        if (!object(p)) invalid('Invalid message part.');
        if (
          p.type === (responses ? 'input_text' : 'text') ||
          (responses && item.role === 'assistant' && p.type === 'output_text')
        ) {
          if (typeof p.text !== 'string') invalid('Invalid message text.');
          return p.text;
        }
        if (item.role !== 'user' || ++attachments > 4)
          invalid('Use up to four attachments in user messages.');
        if (p.type === (responses ? 'input_image' : 'image_url')) {
          images.push(imageInput(responses ? { url: p.image_url, detail: p.detail } : p.image_url));
          return { type: 'image', index: images.length };
        }
        if (p.type === (responses ? 'input_file' : 'file')) return documentText(responses ? p : p.file);
        invalid('Unsupported content. Use text, inline images or UTF-8 text files.');
      });
      content = parts.every((x) => typeof x === 'string') ? parts.join('\n') : parts;
    } else if (
      typeof content !== 'string' &&
      !(item.role === 'assistant' && item.tool_calls?.length && content == null && !responses)
    ) {
      invalid('Provide message text or supported content parts.');
    }
    if (content != null) messages.push({ role: item.role, content });
    if (!responses && item.tool_calls != null) {
      if (item.role !== 'assistant' || !Array.isArray(item.tool_calls))
        invalid('Invalid function call history.');
      for (const call of item.tool_calls)
        messages.push(historyCall(call?.id, call?.function, signature(call)));
    }
  }
  if (JSON.stringify([messages, tools, outputSchema]).length > 80000)
    throw fail(413, 'Conversation and tool definitions exceed 80,000 characters.');
  return {
    messages,
    images,
    tools,
    outputSchema,
    outputLimit: responses ? b.max_output_tokens : (b.max_completion_tokens ?? b.max_tokens),
    model: b.model,
    effort: responses ? b.reasoning?.effort : b.reasoning_effort,
    stream: b.stream === true,
    includeUsage: b.stream_options?.include_usage === true,
    responses,
  };
}
