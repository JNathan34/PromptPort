import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { gateway } from '../fixtures/gateway.mjs';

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
    g = await gateway(null, { PP_BROWSER_ORIGINS: origin });
    await g.setup();
    const { token, id } = await g.key();
    page = await browser.newPage();
    await page.goto(origin);
    const models = () => page.evaluate(async ({ api, token }) => {
      const r = await fetch(api + '/v1/models', {
        headers: { Authorization: 'Bearer ' + token, 'X-Stainless-Lang': 'js' },
      });
      const data = await r.json();
      return [r.status, data.data?.[0].id ?? data.error.message];
    }, { api: g.origin, token });
    assert.deepEqual(await models(), [200, 'promptport-codex']);
    const stream = await page.evaluate(async ({ api, token }) => {
      const r = await fetch(api + '/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'fixture-sol',
          messages: [{ role: 'user', content: 'Hi' }],
          stream: true,
          stream_options: { include_usage: true },
        }),
      });
      return r.text();
    }, { api: g.origin, token });
    assert.match(stream, /MODEL fixture-sol/);
    assert.match(stream, /"total_tokens":260/);
    assert.match(stream, /data: \[DONE\]\s*$/);
    await g.json('/admin/keys/' + id, 'DELETE');
    assert.deepEqual(await models(), [401, 'Invalid or revoked PromptPort key.']);
    console.log('Cross-origin SDK headers, model list, Chatbox stream and revocation passed.');
  } finally {
    client.close();
    await page?.close();
    await g?.close();
  }
}
