#!/usr/bin/env node
// Linux subprocess fixture. It runs with an empty HOME and never calls a network.
const fs = require('node:fs');
const readline = require('node:readline');
const file = __filename + '.signed-in';
const command = process.argv[3];
const send = (msg) => console.log(JSON.stringify({ jsonrpc: '2.0', ...msg }));
if (process.argv[2] !== '--no-server') process.exit(22);
if (command === 'login' && process.argv[4] === '--status') process.exit(fs.existsSync(file) ? 0 : 1);
if (command === 'login' && process.argv[4] === '--no-browser') {
  console.log('Open this URL in a browser to sign in with Google:\n');
  process.stdout.write('  https://accounts.google.com/o/oauth2/auth?');
  setTimeout(
    () =>
      console.log(
        'code_challenge=fixture&state=test&redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback\n'
      ),
    10
  );
  readline.createInterface({ input: process.stdin }).once('line', (line) => {
    if (line !== '4/test-only-approval') process.exit(1);
    fs.writeFileSync(file, 'fixture');
    process.exit(0);
  });
} else if (command === 'logout') {
  fs.unlinkSync(file);
} else if (command === 'usage') {
  if (!fs.existsSync(file) || process.argv[4] !== '--json') process.exit(22);
  console.log(
    JSON.stringify({
      command: {
        name: 'usage',
        data: { groups: [{ name: 'Gemini', buckets: [{ remaining_fraction: 0.25, window: 'weekly' }] }] },
      },
    })
  );
} else if (command === 'acp') {
  let model = '',
    current,
    turn = 0;
  const lines = readline.createInterface({ input: process.stdin });
  const answer = (text, type = 'agent_message_chunk') =>
    send({
      method: 'session/update',
      params: {
        sessionId: 'test',
        update: { sessionUpdate: type, content: { type: 'text', text } },
      },
    });
  lines.on('line', (line) => {
    const { id, method, params, result } = JSON.parse(line);
    if (method === 'initialize') send({ id, result: { protocolVersion: 1 } });
    else if (method === 'session/new') {
      if (!fs.existsSync(file)) return send({ id, error: { code: -32000 } });
      send({
        id,
        result: {
          sessionId: 'test',
          configOptions: [
            {
              id: 'model',
              currentValue: 'other',
              options: [
                { name: 'Other vendor', value: 'other' },
                { name: 'Gemini Fixture', value: 'gemini-demo' },
              ],
            },
          ],
        },
      });
    } else if (method === 'session/set_config_option') {
      model = params.value;
      send({ id, result: {} });
    } else if (method === 'session/prompt') {
      if (model !== 'gemini-demo') return send({ id, error: { code: -32602, message: 'Wrong model' } });
      current = id;
      if (params.prompt[0].text === 'wait') return;
      answer('private', 'agent_thought_chunk');
      answer('Hello ');
      send({ id: 900, method: 'session/request_permission', params: { sessionId: 'test' } });
    } else if (id === 900 && result?.outcome?.outcome === 'cancelled') {
      answer(String(++turn));
      send({ id: current, result: { stopReason: 'end_turn' } });
    } else if (method === 'session/cancel') send({ id: current, result: { stopReason: 'cancelled' } });
    else process.exit(22);
  });
} else process.exit(22);
