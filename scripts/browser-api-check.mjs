import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { gateway, providerFixture } from '../fixtures/gateway.mjs';

// Two real loopback origins so the browser itself enforces the preflight.
export async function checkBrowserApi(browser) {
  const client = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<title>Test client</title>');
  });
  client.listen(0, '127.0.0.1');
  await once(client, 'listening');
  const origin = 'http://127.0.0.1:' + client.address().port;
  let g, page;
  try {
    g = await gateway(null, { ...providerFixture, PP_BROWSER_ORIGINS: origin });
    await g.setup();
    page = await browser.newPage();
    await page.goto(origin);
    for (const [provider, name, prefix] of [
      ['codex', 'ChatGPT'],
      ['gemini', 'Gemini', 'AQ.'],
      ['claude', 'Claude', 'sk-ant-api03-'],
    ]) {
      const profile = prefix ? (await g.json('/admin/profiles', 'POST', { provider, name })).id : 'main';
      const admin = (path, data, method = 'POST') =>
        g.json('/admin/' + path, method, data, null, null, profile);
      if (prefix)
        await admin('provider/connect', {
          provider,
          apiKey: prefix + 'local-browser-fixture-key',
          noExtraSpend: true,
        });
      const { token, id } = await admin('keys', { name: 'Browser', permissions: { mode: 'all' } });
      const models = () =>
        page.evaluate(
          async ({ api, token }) => {
            const r = await fetch(api + '/v1/models', {
              headers: { Authorization: 'Bearer ' + token, 'X-Stainless-Lang': 'js' },
            });
            const data = await r.json();
            return [r.status, data.data?.[0].id ?? data.error.message];
          },
          { api: g.origin, token }
        );
      const alias = 'promptport-' + provider;
      assert.deepEqual(await models(), [200, alias]);
      const stream = await page.evaluate(
        async ({ api, token, model }) => {
          const r = await fetch(api + '/v1/chat/completions', {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              model,
              messages: [{ role: 'user', content: 'Hi' }],
              stream: true,
              stream_options: { include_usage: true },
            }),
          });
          return r.text();
        },
        { api: g.origin, token, model: prefix ? alias : 'fixture-sol' }
      );
      const events = stream
        .split('\n')
        .filter((line) => line.startsWith('data: {'))
        .map((line) => JSON.parse(line.slice(6)));
      const answer = events.map((part) => part.choices[0]?.delta.content || '').join('');
      assert.equal(answer, prefix ? name + ' ✓' : 'MODEL fixture-sol');
      assert.equal(events.at(-1).usage.total_tokens, prefix ? 17 : 260);
      assert.match(stream, /data: \[DONE\]\s*$/);
      await admin('keys/' + id, undefined, 'DELETE');
      assert.deepEqual(await models(), [401, 'Invalid or revoked PromptPort key.']);
    }
    console.log(
      'Cross-origin SDK headers, Chatbox model list, stream and revocation passed for all three providers.'
    );
  } finally {
    client.close();
    await page?.close();
    await g?.close();
  }
}
