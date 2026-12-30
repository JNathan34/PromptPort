import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gateway, providerFixture } from '../fixtures/gateway.mjs';
import { parseRequest } from '../request.mjs';
import { nativeRequest } from '../provider-wire.mjs';

const cases = [
  ['gemini', 'Gemini', 'google', 'AQ.', 'gemini-3.5-flash-lite'],
  ['claude', 'Claude', 'anthropic', 'sk-ant-api03-', 'claude-haiku-test'],
];
for (const [provider, name, owner, prefix, preferred] of cases) {
  test(
    name + ' connects once, routes only its own keys, streams, handles limits and disconnects',
    async (t) => {
      const g = await gateway(t, providerFixture);
      await g.setup();
      const primary = await g.key();
      const { id } = await g.json('/admin/profiles', 'POST', { name, provider });
      const admin = (path, method, data) => g.json('/admin/' + path, method, data, null, null, id);
      const connect = (payload) => g.call('/admin/provider/connect', 'POST', payload, null, null, id);
      const file = join(g.tmp, 'profiles', id, provider + '.key');
      const apiKey = prefix + 'disposable-fixture-secret';
      const config = { provider, apiKey, noExtraSpend: true };
      const key = await admin('keys', 'POST', { name: 'Browser', permissions: { mode: 'all' } });
      assert.match(key.token, /^pp_v3_/);
      const models = () => g.call('/v1/models', 'GET', null, key.token);
      assert.equal((await models()).status, 503);
      for (const bad of [{ noExtraSpend: false }, { provider: 'codex' }, { apiKey: key.token }])
        assert.equal((await connect({ ...config, ...bad })).status, 400);
      const denied = await connect({ ...config, apiKey: apiKey + 'denied' });
      assert.equal(denied.status, 403);
      assert(!(await denied.text()).includes(apiKey));
      if (provider === 'gemini') {
        const invalid = await connect({ ...config, apiKey: 'AIza' + 'example-key-invalid' });
        assert.equal(invalid.status, 403);
        const error = (await invalid.json()).error.message;
        assert.match(error, /Google AI Studio/);
        assert(!error.includes('example-key-invalid'));
      }
      assert(!existsSync(file));
      assert.deepEqual(await (await connect(config)).json(), { connected: true, model: preferred });
      if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
      assert.equal((await connect(config)).status, 409);
      assert.equal((await admin('provider')).connected, true);
      const { data } = await (await models()).json();
      assert.equal(data.length, 3);
      assert.equal(data[0].id, 'promptport-' + provider);
      assert(data.slice(1).every((m) => m.owned_by === owner));
      assert.equal((await admin('provider/models')).defaultModel, preferred);
      assert.equal((await admin('provider/test', 'POST')).ok, true);
      for (const path of ['state', 'provider', 'provider/models', 'provider/usage', 'overview', 'keys'])
        assert(!JSON.stringify(await admin(path)).includes(apiKey));
      for (const suffix of ['', '-wal']) {
        const db = join(g.tmp, 'promptport.db' + suffix);
        if (existsSync(db)) assert(!readFileSync(db).includes(apiKey));
      }
      const chat = (content, options = {}) =>
        g.call(
          '/v1/chat/completions',
          'POST',
          {
            model: data[0].id,
            messages: [{ role: 'user', content }],
            ...options,
          },
          key.token,
          null,
          'main'
        );
      const json = await (await chat('hello')).json();
      assert.equal(json.choices[0].message.content, name + ' ✓');
      assert.equal(json.usage.total_tokens, 17);
      const streaming = await chat('hi', { stream: true, stream_options: { include_usage: true } });
      const stream = await streaming.text();
      assert.match(stream, /"total_tokens":17/);
      assert.match(stream, /\[DONE\]/);
      assert.doesNotMatch(stream, /private/);
      const responses = (stream) =>
        g.call(
          '/v1/responses',
          'POST',
          {
            model: preferred,
            input: 'hi',
            instructions: 'Brief',
            stream,
          },
          key.token
        );
      assert.equal((await (await responses(false)).json()).output[0].content[0].text, name + ' ✓');
      const events = await (await responses(true)).text();
      assert.match(events, /response.output_text.delta/);
      assert.match(events, /response.completed/);
      assert.doesNotMatch(events, /private/);
      const quota = await chat('quota-error', { stream: true });
      assert.equal(quota.status, 429);
      assert.equal(quota.headers.get('retry-after'), '17');
      assert(!(await quota.text()).includes(apiKey));
      if (provider === 'claude') {
        const empty = await chat('no-credit', { stream: true });
        assert.equal(empty.status, 402);
        const error = (await empty.json()).error.message;
        assert.match(error, /API credits/);
        assert(!error.includes(apiKey));
      }
      const partial = await (await chat('partial-test', { stream: true })).text();
      assert.match(partial, /upstream_error/);
      assert.doesNotMatch(partial, /"finish_reason":"stop"/);
      assert.equal((await chat('test', { model: 'promptport-codex' })).status, 400);
      assert.equal((await admin('overview')).lifetimeCalls, 4);
      assert.equal((await g.json('/admin/overview')).lifetimeCalls, 0);
      const probe = await (await chat('short probe', { max_tokens: 1 })).json();
      assert.equal(probe.choices[0].finish_reason, 'length');
      const short = await (await chat('short probe', { max_completion_tokens: 1, stream: true })).text();
      assert.match(short, /"finish_reason":"length"/);
      for (const stream of [false, true]) {
        const limited = await g.call(
          '/v1/responses',
          'POST',
          {
            model: preferred,
            input: 'short probe',
            max_output_tokens: 1,
            stream,
          },
          key.token
        );
        if (stream) {
          const chunks = await limited.text();
          assert.match(chunks, /response\.incomplete/);
          assert.doesNotMatch(chunks, /response\.completed/);
        } else {
          const reply = await limited.json();
          assert.equal(reply.status, 'incomplete');
          assert.equal(reply.incomplete_details.reason, 'max_output_tokens');
        }
      }
      const fn = { name: 'lookup', parameters: { type: 'object', properties: { id: { type: 'number' } } } };
      const tools = [{ type: 'function', function: fn }];
      const { choices } = await (await chat('lookup', { tools })).json();
      assert.equal(choices[0].finish_reason, 'tool_calls');
      const assistant = choices[0].message;
      const call = assistant.tool_calls[0];
      assert.deepEqual(JSON.parse(call.function.arguments), { id: 5 });
      if (provider === 'gemini') assert.equal(call.extra_content.google.thought_signature, 'YWJj');
      const answer = await (
        await chat(null, {
          tools,
          messages: [
            { role: 'user', content: 'lookup' },
            assistant,
            { role: 'tool', tool_call_id: call.id, content: 'found' },
          ],
        })
      ).json();
      assert.equal(answer.choices[0].message.content, name + ' ✓');
      const toolEvents = await (
        await g.call(
          '/v1/responses',
          'POST',
          {
            model: preferred,
            input: 'lookup',
            stream: true,
            tools: [{ type: 'function', ...fn }],
          },
          key.token
        )
      ).text();
      assert.match(toolEvents, /response.function_call_arguments.done/);
      assert.match(toolEvents, /response.completed/);
      assert.doesNotMatch(toolEvents, /response.output_text/);
      await admin('provider/disconnect', 'POST');
      assert(!existsSync(file));
      assert.equal((await chat('test')).status, 503);
      const codex = await g.json(
        '/v1/responses',
        'POST',
        {
          model: 'promptport-codex',
          input: 'ping',
        },
        primary.token,
        null,
        id
      );
      assert.equal(codex.output[0].content[0].text, 'PONG');
    }
  );
}

test('a restart keeps provider credentials, app keys and accounts separate', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pp-reopen-'));
  const settings = { ...providerFixture, PP_DATA: dir };
  const clients = [];
  let g;
  try {
    g = await gateway(null, settings);
    await g.setup();
    const main = await g.key();
    for (const provider of ['__proto__', 'constructor', 'other', null])
      assert.equal((await g.call('/admin/profiles', 'POST', { name: 'bad', provider })).status, 400);
    for (const [provider, name, , prefix] of cases) {
      const { id } = await g.json('/admin/profiles', 'POST', { name, provider });
      const apiKey = prefix + 'only-a-disposable-fixture';
      const admin = (path, payload) => g.json('/admin/' + path, 'POST', payload, null, null, id);
      await admin('provider/connect', { provider, apiKey, noExtraSpend: true });
      const { token } = await admin('keys', { name: 'App', permissions: { mode: 'all' } });
      clients.push({ token, provider, name });
    }
    await g.close();
    g = await gateway(null, settings);
    for (const { token, provider, name } of clients) {
      const model = 'promptport-' + provider;
      assert.equal((await g.json('/v1/models', 'GET', null, token)).data[0].id, model);
      const reply = await g.json('/v1/responses', 'POST', { model, input: 'hi' }, token);
      assert.equal(reply.output[0].content[0].text, name + ' ✓');
    }
    assert.equal((await g.json('/v1/models', 'GET', null, main.token)).data[0].id, 'promptport-codex');
  } finally {
    await g?.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('provider requests preserve instructions, history, images and schema, with no arbitrary options', () => {
  const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB';
  const schema = { type: 'object', properties: { answer: { type: 'string' } } };
  const req = parseRequest(
    {
      model: 'example',
      instructions: 'Be concise.',
      max_output_tokens: 500,
      input: [
        { role: 'assistant', content: 'Hi' },
        {
          role: 'user',
          content: [
            { type: 'input_text', text: 'Describe' },
            { type: 'input_image', image_url: image },
          ],
        },
      ],
      text: { format: { type: 'json_schema', schema } },
      api_key: 'untrusted',
    },
    true
  );
  const google = nativeRequest('gemini', req).payload;
  assert.equal(google.contents[0].role, 'model');
  assert.equal(google.contents[1].parts[1].inlineData.mimeType, 'image/png');
  assert.equal(google.systemInstruction.parts[0].text, 'Be concise.');
  assert.equal(google.generationConfig.maxOutputTokens, 500);
  assert.deepEqual(google.generationConfig.responseJsonSchema, schema);
  const claude = nativeRequest('claude', req).payload;
  assert.equal(claude.system, 'Be concise.');
  assert.equal(claude.messages[1].content[1].source.media_type, 'image/png');
  assert.deepEqual(claude.output_config.format.schema, schema);
  assert.equal(claude.max_tokens, 500);
  assert(!JSON.stringify([google, claude]).includes('untrusted'));
});
