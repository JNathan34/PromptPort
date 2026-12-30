// Loaded only by the disposable test gateway. No network requests leave the process.
import assert from 'node:assert/strict';

function stream(items) {
  const data = new TextEncoder().encode(
    ': ping\r\n\r\n' +
      items.map((item) => 'event: update\r\ndata: ' + JSON.stringify(item) + '\r\n\r\n').join('')
  );
  return new Response(
    new ReadableStream({
      start(controller) {
        for (let i = 0; i < data.length; i += 3) controller.enqueue(data.slice(i, i + 3));
        controller.close();
      },
    }),
    { headers: { 'content-type': 'text/event-stream' } }
  );
}

globalThis.fetch = async (url, init) => {
  const { origin, pathname, searchParams } = new URL(url);
  const google = origin === 'https://generativelanguage.googleapis.com';
  assert(google || origin === 'https://api.anthropic.com');
  const key = init.headers[google ? 'x-goog-api-key' : 'x-api-key'];
  assert(key && !url.includes(key) && !init.headers.authorization);
  assert.equal(init.redirect, 'error');
  if (!google) assert.equal(init.headers['anthropic-version'], '2023-06-01');
  if (key.endsWith('denied')) return new Response('Hidden detail ' + key, { status: 403 });
  if (google && key.endsWith('invalid'))
    return Response.json(
      { error: { message: key, details: [{ reason: 'API_KEY_INVALID' }] } },
      { status: 400 }
    );
  if (init.method === 'GET') {
    if (google) {
      assert.equal(pathname, '/v1beta/models');
      const model = (id) => ({
        name: 'models/gemini-' + id,
        supportedGenerationMethods: ['generateContent'],
      });
      return Response.json(
        searchParams.has('pageToken')
          ? { models: [model('3.5-flash-lite'), model('3.5-flash-lite')] }
          : { models: [model('test'), model('test-image')], nextPageToken: 'page two' }
      );
    }
    assert.equal(pathname, '/v1/models');
    return Response.json(
      searchParams.has('after_id')
        ? { data: [{ id: 'claude-haiku-test', display_name: 'Claude Haiku' }], has_more: false }
        : { data: [{ id: 'claude-test' }], last_id: 'claude-test', has_more: true }
    );
  }
  const data = JSON.parse(init.body);
  assert(!init.body.includes(key));
  if (init.body.includes('quota-error'))
    return new Response(key, { status: 429, headers: { 'retry-after': '17' } });
  if (!google && init.body.includes('no-credit'))
    return Response.json({ error: { message: 'Your credit balance is too low ' + key } }, { status: 400 });
  if (google) {
    assert.match(pathname, /^\/v1beta\/models\/gemini-[\w.-]+:(streamGenerateContent|generateContent)$/);
    assert.equal(data.contents.at(-1).role, 'user');
    const usageMetadata = {
      promptTokenCount: 12,
      candidatesTokenCount: 3,
      thoughtsTokenCount: 2,
      cachedContentTokenCount: 1,
    };
    if (data.tools && data.contents.at(-1).parts[0].text === 'lookup') {
      assert.equal(data.tools[0].functionDeclarations[0].name, 'lookup');
      const part = { functionCall: { name: 'lookup', args: { id: 5 } }, thoughtSignature: 'YWJj' };
      return Response.json({
        candidates: [{ content: { parts: [part] }, finishReason: 'STOP' }],
        usageMetadata,
      });
    }
    if (data.contents.at(-1).parts[0].functionResponse) {
      assert.equal(data.contents.at(-2).parts[0].thoughtSignature, 'YWJj');
      assert.equal(data.contents.at(-1).parts[0].functionResponse.response.output, 'found');
    }
    const answer = (text, end) => ({
      candidates: [
        {
          content: { parts: [{ text: 'private', thought: true }, { text }] },
          ...(end
            ? { finishReason: data.generationConfig.maxOutputTokens === 1 ? 'MAX_TOKENS' : 'STOP' }
            : {}),
        },
      ],
      usageMetadata,
    });
    if (pathname.endsWith(':streamGenerateContent')) {
      assert.equal(searchParams.get('alt'), 'sse');
      return stream([answer('Gem', false), answer('ini ✓', !init.body.includes('partial-test'))]);
    }
    return Response.json(answer('Gemini ✓', true));
  }
  assert.equal(pathname, '/v1/messages');
  assert.match(data.model, /^claude-/);
  assert(data.max_tokens > 0);
  const usage = {
    input_tokens: 9,
    cache_read_input_tokens: 2,
    cache_creation_input_tokens: 1,
    output_tokens: 5,
  };
  if (data.tools && data.messages.at(-1).content[0].text === 'lookup') {
    assert.equal(data.tool_choice.disable_parallel_tool_use, true);
    const tool = { type: 'tool_use', name: 'lookup', id: 'toolu_123', input: { id: 5 } };
    return Response.json({ content: [tool], stop_reason: 'tool_use', usage });
  }
  if (data.messages.at(-1).content[0].type === 'tool_result') {
    assert.equal(data.messages.at(-2).content[0].id, 'toolu_123');
    assert.equal(data.messages.at(-1).content[0].content, 'found');
  }
  const stop_reason = data.max_tokens === 1 ? 'max_tokens' : 'end_turn';
  if (!data.stream)
    return Response.json({ content: [{ type: 'text', text: 'Claude ✓' }], usage, stop_reason });
  return stream([
    { type: 'message_start', message: { usage: { ...usage, output_tokens: 1 } } },
    { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'private' } },
    { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Claude ✓' } },
    { type: 'message_delta', delta: { stop_reason }, usage: { output_tokens: 5 } },
    ...(init.body.includes('partial-test') ? [] : [{ type: 'message_stop' }]),
  ]);
};
