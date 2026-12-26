const rl = require('node:readline').createInterface({ input: process.stdin });
const line = (m) => console.log(JSON.stringify(m));
let turns = 0,
  connected = true,
  threadSeq = 0;
const threads = new Map();
const first = {
  data: [
    {
      model: 'fixture-sol',
      displayName: 'Fixture Sol',
      isDefault: true,
      defaultReasoningEffort: 'medium',
      supportedReasoningEfforts: [
        { reasoningEffort: 'medium', description: 'Balanced' },
        { reasoningEffort: 'high' },
        { reasoningEffort: 'high' },
        { reasoningEffort: ' invalid' },
      ],
      inputModalities: ['text', 'image'],
    },
    { model: 'fixture-hidden', hidden: true },
    { model: 'fixture-image', inputModalities: ['image'] },
  ],
  nextCursor: 'page-two',
};
const second = {
  data: [
    {
      model: 'fixture-luna',
      displayName: 'Fixture Luna',
      defaultReasoningEffort: 'low',
      supportedReasoningEfforts: [{ reasoningEffort: 'low' }],
      inputModalities: ['text'],
    },
    { model: 'fixture-sol' },
    { model: 'promptport-codex' },
    { model: 'bad model' },
  ],
  nextCursor: null,
};

function emit(method, params) {
  line({ method, params });
}
rl.on('line', (text) => {
  const { method, params: p, id } = JSON.parse(text);
  if (id === undefined || !method) return;
  const reply = (result) => line({ id, result });
  if (method === 'account/logout') connected = false;
  if (method === 'thread/start') {
    if (
      !p.ephemeral ||
      !p.isolatedDynamicTools ||
      p.environments?.length !== 0 ||
      p.sandbox !== 'read-only' ||
      p.approvalPolicy !== 'never'
    ) {
      line({ id, error: { message: 'Expected isolated thread' } });
      return;
    }
    const threadId = 't' + ++threadSeq;
    threads.set(threadId, p);
    return reply({ thread: { id: threadId } });
  }
  if (method === 'turn/start') {
    const threadId = p.threadId,
      thread = threads.get(threadId),
      selected = thread.model;
    const turnId = 'r' + ++turns;
    const message = JSON.parse(p.input[0].text).at(-1);
    reply({ turn: { id: turnId } });
    emit('turn/started', { threadId, turn: { id: turnId } });
    const meta = { threadId, turnId };
    if (turns <= 3 || message.content === 'usage')
      for (const input of [10, 240])
        emit('thread/tokenUsage/updated', {
          ...meta,
          tokenUsage: {
            total: { inputTokens: input, outputTokens: 20, cachedInputTokens: 5, reasoningOutputTokens: 3 },
          },
        });
    if (message.content === 'hold') return;
    if (thread.dynamicTools.length && message.content === 'call') {
      line({
        method: 'item/tool/call',
        id: 'client-call-' + turnId,
        params: { ...meta, tool: thread.dynamicTools[0].name, arguments: { city: 'London' } },
      });
      return;
    }
    if (message.content === 'fail' || message.content === 'limited') {
      const error = {
        message: 'private provider details',
        codexErrorInfo: message.content === 'limited' ? 'rateLimitExceeded' : 'other',
      };
      emit('turn/completed', { threadId, turn: { id: turnId, status: 'failed', error } });
      return;
    }
    let output = selected ? 'MODEL ' + selected + (p.effort ? ' EFFORT ' + p.effort : '') : 'PONG';
    if (Array.isArray(message.content))
      output = JSON.stringify({ parts: message.content, images: p.input.slice(1).map((x) => x.type) });
    if (p.outputSchema) output = JSON.stringify({ result: 'ok' });
    if (message.content === 'history') output = p.input[0].text;
    if (message.type === 'function_call_output') output = 'Received ' + message.output;
    if (String(message.content).startsWith('echo:')) output = message.content;
    emit('item/agentMessage/delta', { ...meta, delta: output });
    emit('turn/completed', { threadId, turn: { id: turnId, status: 'completed' } });
    return;
  }
  if (method === 'turn/interrupt') {
    emit('turn/completed', { threadId: p.threadId, turn: { id: p.turnId, status: 'interrupted' } });
  }
  if (method === 'thread/unsubscribe') threads.delete(p.threadId);
  reply(
    {
      'model/list': p.cursor === 'page-two' ? second : first,
      'account/read': { account: connected ? { type: 'chatgpt', planType: 'plus' } : null },
      'account/rateLimits/read': {
        rateLimitsByLimitId: {
          codex: {
            primary: {
              usedPercent: 40,
              windowDurationMins: 300,
              resetsAt: Math.floor(Date.now() / 1000) + 7200,
            },
            secondary: {
              usedPercent: 15,
              windowDurationMins: 10080,
              resetsAt: Math.floor(Date.now() / 1000) + 259200,
            },
          },
        },
      },
      'account/login/start': {
        type: 'chatgptDeviceCode',
        loginId: 'fixture',
        verificationUrl: 'https://auth.openai.com/codex/device',
        userCode: 'TEST-ONLY',
      },
    }[method] || {}
  );
});
