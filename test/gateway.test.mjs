import test from 'node:test';
import assert from 'node:assert/strict';
import { gateway } from '../fixtures/gateway.mjs';
import { createQueue } from '../queue.mjs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';

const model = 'promptport-codex',
  responses = '/v1/responses',
  chat = '/v1/chat/completions';
const request = (input, extra = {}) => ({ model, input, ...extra });
const completion = (content, extra = {}) => ({ model, messages: [{ role: 'user', content }], ...extra });
async function events(r) {
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /event-stream/);
  return (await r.text())
    .trim()
    .split('\n\n')
    .map((block, i) => {
      const [name, data] = block.split('\n');
      const payload = JSON.parse(data.slice(6));
      assert.equal(name, 'event: ' + payload.type);
      assert.equal(payload.sequence_number, i);
      return payload;
    });
}
async function start(t, settings) {
  const g = await gateway(t, settings);
  await g.setup();
  return g;
}

test('Responses JSON, replayed history, reasoning, usage, streaming and no transcript storage', async (t) => {
  const g = await start(t);
  const { token } = await g.key();
  const post = (data) => g.call(responses, 'POST', data, token);
  const first = await g.json(responses, 'POST', request('echo:private-example', { store: false }), token);
  assert.equal(first.output[0].content[0].text, 'echo:private-example');
  assert.equal(first.store, false);
  assert.equal(first.status, 'completed');
  assert.equal(first.usage.total_tokens, 260);
  assert.equal(first.usage.input_tokens_details.cached_tokens, 5);
  const history = await g.json(
    responses,
    'POST',
    request([first.output[0], { role: 'user', content: [{ type: 'input_text', text: 'history' }] }], {
      instructions: 'Use the supplied context',
    }),
    token
  );
  assert.deepEqual(JSON.parse(history.output[0].content[0].text), [
    { role: 'developer', content: 'Use the supplied context' },
    { role: 'assistant', content: 'echo:private-example' },
    { role: 'user', content: 'history' },
  ]);
  const stream = await events(await post(request('ping', { stream: true, reasoning: { effort: 'high' } })));
  assert.deepEqual(
    stream.map((x) => x.type),
    [
      'response.created',
      'response.in_progress',
      'response.output_item.added',
      'response.content_part.added',
      'response.output_text.delta',
      'response.output_text.done',
      'response.content_part.done',
      'response.output_item.done',
      'response.completed',
    ]
  );
  assert.equal(stream[4].delta, 'MODEL fixture-sol EFFORT high');
  const last = stream.at(-1).response;
  assert.equal(last.id, stream[0].response.id);
  assert.equal(last.usage.output_tokens_details.reasoning_tokens, 3);
  assert.deepEqual(last.output[0], stream.at(-2).item);
  assert.equal((await post(request('ping')).then((r) => r.json())).usage, null);
  const stats = await g.json('/admin/overview');
  assert.equal(stats.activity.length, 30);
  assert.equal(stats.activity.at(-1).requests, 4);
  assert.equal(stats.activity.at(-1).reported, 780);
  assert.ok(stats.activity.at(-1).estimated > 0);
  const db = new DatabaseSync(join(g.tmp, 'promptport.db'), { readOnly: true });
  try {
    for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all())
      assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM ' + name).all()), /private-example/);
  } finally {
    db.close();
  }
  for (const invalid of [
    { store: true },
    { previous_response_id: 'resp_old' },
    { background: true },
    { input: [] },
    { tools: [{ type: 'web_search' }] },
    { stream: 1 },
    { input: [{ type: 'item_reference', id: 'x' }] },
  ])
    assert.equal((await post(request('ping', invalid))).status, 400);
  const failed = await events(await post(request('fail', { stream: true })));
  assert.equal(failed.at(-1).type, 'response.failed');
  assert.equal((await post(request('fail'))).status, 502);
  const limited = await post(request('limited'));
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('retry-after'), '30');
  assert.doesNotMatch(await limited.text(), /private provider details/);
  assert.equal((await g.json('/admin/overview')).lifetimeCalls, 4);
});

test('separate scopes, rotation, rename and immediate revocation without losing usage', async (t) => {
  const g = await start(t);
  const { id, token } = await g.key('Responses app', {
    mode: 'restricted',
    models: 'none',
    chatCompletions: 'none',
    responses: 'write',
  });
  assert.equal((await g.call('/v1/models', 'GET', null, token)).status, 403);
  assert.equal((await g.call(chat, 'POST', completion('hi'), token)).status, 403);
  assert.equal((await g.call(responses, 'POST', request('hi'), token)).status, 200);
  assert.equal((await g.call(responses, 'POST', request('hi'))).status, 401);
  const path = '/admin/keys/' + id;
  await g.json(path, 'PATCH', { name: 'New name', permissions: { mode: 'all' } });
  const rotated = await g.json(path + '/rotate', 'POST');
  assert.equal((await g.call(responses, 'POST', request('hi'), token)).status, 401);
  assert.equal((await g.call(chat, 'POST', completion('hi'), rotated.token)).status, 200);
  const [row] = await g.json('/admin/keys');
  assert.equal(row.name, 'New name');
  assert.equal(row.requests, 2);
  assert.equal(row.tokens.reportedTurns, 2);
  assert.ok(!JSON.stringify(row).includes(rotated.token));
  await g.json(path, 'DELETE');
  assert.equal((await g.call(path + '/rotate', 'POST')).status, 404);
  assert.equal((await g.call(responses, 'POST', request('hi'), rotated.token)).status, 401);
  const legacy = await g.json('/admin/keys', 'POST', { name: 'old', scope: 'chat' });
  assert.equal((await g.call(responses, 'POST', request('hi'), legacy.token)).status, 403);
});

test('inline image and UTF-8 text input, object schema, model and attachment validation', async (t) => {
  const g = await start(t);
  const { token } = await g.key();
  const url =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const file = {
    filename: 'notes.md',
    file_data: 'data:text/markdown;base64,' + Buffer.from('My notes').toString('base64'),
  };
  const img = { type: 'image_url', image_url: { url } };
  const answer = await g.json(
    chat,
    'POST',
    completion([{ type: 'text', text: 'read' }, img, { type: 'file', file }]),
    token
  );
  assert.deepEqual(JSON.parse(answer.choices[0].message.content), {
    images: ['image'],
    parts: ['read', { type: 'image', index: 1 }, { type: 'document', name: 'notes.md', text: 'My notes' }],
  });
  const other = await g.json(
    responses,
    'POST',
    request([
      {
        role: 'user',
        content: [
          { type: 'input_image', image_url: url },
          { type: 'input_file', ...file },
        ],
      },
    ]),
    token
  );
  assert.equal(JSON.parse(other.output[0].content[0].text).images[0], 'image');
  const schema = {
    type: 'object',
    properties: { result: { type: 'string' } },
    required: ['result'],
    additionalProperties: false,
  };
  const structured = await g.json(
    responses,
    'POST',
    request('test', { text: { format: { type: 'json_schema', name: 'Response', schema } } }),
    token
  );
  assert.deepEqual(JSON.parse(structured.output[0].content[0].text), { result: 'ok' });
  for (const req of [
    completion([img], { model: 'fixture-luna' }),
    completion(Array(5).fill(img)),
    completion([{ type: 'file', file: { file_id: 'file_id' } }]),
    ...[
      'https://example.com/image.jpg',
      'file:///image.png',
      'data:image/png;base64,QQ==',
      'data:image/png;base64,%',
    ].map((url) => completion([{ type: 'image_url', image_url: { url } }])),
  ])
    assert.equal((await g.call(chat, 'POST', req, token)).status, 400);
  assert.equal((await g.call(chat, 'POST', completion('a'.repeat(80100)), token)).status, 413);
  assert.equal((await g.call(chat, 'POST', completion('a'.repeat(4 * 1024 * 1024)), token)).status, 413);
});

test('one client function, streamed arguments and stateless continuation in both formats', async (t) => {
  const g = await start(t);
  const { token } = await g.key();
  const fn = { name: 'weather', parameters: { type: 'object', properties: { city: { type: 'string' } } } };
  const tools = [{ type: 'function', ...fn }];
  const stream = await events(await g.call(responses, 'POST', request('call', { tools, stream: true }), token));
  const item = stream.at(-1).response.output[0];
  assert.equal(item.name, 'weather');
  assert.deepEqual(JSON.parse(item.arguments), { city: 'London' });
  assert.equal(stream.find((x) => x.type === 'response.function_call_arguments.delta').delta, item.arguments);
  assert.ok(!stream.some((x) => x.type.includes('output_text')));
  const next = await g.json(
    responses,
    'POST',
    request([item, { type: 'function_call_output', call_id: item.call_id, output: 'sunny' }], { tools }),
    token
  );
  assert.equal(next.output[0].content[0].text, 'Received sunny');
  const chatTools = [{ type: 'function', function: fn }];
  const c = await g.json(chat, 'POST', completion('call', { tools: chatTools }), token);
  assert.equal(c.choices[0].finish_reason, 'tool_calls');
  const assistant = c.choices[0].message;
  const message = await g.json(
    chat,
    'POST',
    {
      model,
      messages: [assistant, { role: 'tool', tool_call_id: assistant.tool_calls[0].id, content: 'rain' }],
    },
    token
  );
  assert.equal(message.choices[0].message.content, 'Received rain');
  const chunks = await (
    await g.call(chat, 'POST', completion('call', { tools: chatTools, stream: true }), token)
  ).text();
  assert.match(chunks, /"name":"weather"/);
  assert.match(chunks, /"finish_reason":"tool_calls"/);
});

test(
  'queue enforces limits, expiry, cancellation and access changes on live requests',
  { timeout: 15000 },
  async (t) => {
    const g = await start(t, { PP_QUEUE_SIZE: '1', PP_QUEUE_TIMEOUT_MS: '1000' });
    const a = await g.key('A'),
      b = await g.key('B');
    const hold = g.call(responses, 'POST', request('hold'), a.token);
    await g.waitForQueue(1, 0);
    const ac = new AbortController();
    const aborted = g.call(chat, 'POST', completion('ping'), b.token, ac.signal);
    await g.waitForQueue(1, 1);
    const full = await g.call(responses, 'POST', request('ping'), b.token);
    assert.equal(full.status, 429);
    assert.ok(Number(full.headers.get('retry-after')) > 0);
    ac.abort();
    await assert.rejects(aborted, { name: 'AbortError' });
    await g.waitForQueue(1, 0);
    const expired = await g.call(chat, 'POST', completion('ping'), b.token);
    assert.equal(expired.status, 429);
    assert.match(await expired.text(), /expired/);
    const waiting = g.call(responses, 'POST', request('ping'), b.token);
    await g.waitForQueue(1, 1);
    await g.json('/admin/keys/' + b.id, 'PATCH', { permissions: { mode: 'read_only' } });
    assert.equal((await waiting).status, 403);
    const test = g.call('/admin/provider/test', 'POST');
    await g.waitForQueue(1, 1);
    await g.json('/admin/keys/' + a.id, 'DELETE');
    assert.equal((await hold).status, 403);
    assert.equal((await test).status, 200);
    await g.waitForQueue(0, 0);
    assert.equal((await g.json('/admin/overview')).lifetimeCalls, 0);
  }
);

test(
  'simultaneous active threads are isolated and disconnect frees the next slot',
  { timeout: 15000 },
  async (t) => {
    const g = await start(t, { PP_CONCURRENCY: '2' });
    const { token } = await g.key();
    const ac = new AbortController();
    const first = g.call(chat, 'POST', completion('hold'), token, ac.signal);
    await g.waitForQueue(1, 0);
    const second = await g.json(responses, 'POST', request('echo:second'), token);
    assert.equal(second.output[0].content[0].text, 'echo:second');
    assert.equal((await g.call('/admin/provider/disconnect', 'POST')).status, 409);
    ac.abort();
    await assert.rejects(first, { name: 'AbortError' });
    await g.waitForQueue(0, 0);
    assert.equal((await g.json('/admin/overview')).lifetimeCalls, 1);
  }
);

test('queue admits tasks in order and releases slots on failure', async () => {
  const queue = createQueue({});
  const order = [];
  const tasks = [1, 2, 3].map((i) =>
    queue.run(new AbortController(), {}, async () => {
      order.push(i);
      if (i === 2) throw Error('fixture');
      return i;
    })
  );
  const results = await Promise.allSettled(tasks);
  assert.deepEqual(order, [1, 2, 3]);
  assert.equal(results[1].status, 'rejected');
  assert.equal(queue.stats().active, 0);
  assert.throws(() => createQueue({ PP_QUEUE_SIZE: '-1' }));
  assert.throws(() => createQueue({ PP_CONCURRENCY: '0' }));
  queue.close();
  await assert.rejects(
    queue.run(new AbortController(), {}, () => {}),
    { status: 503 }
  );
});
