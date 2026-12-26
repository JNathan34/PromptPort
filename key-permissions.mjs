// The legacy scope values keep precisely their old endpoints on upgrade.
// New combinations use new scope values, which older builds deny by default.
const scopes = [null, 'models', 'chat_only', 'chat', 'responses_only', 'models_responses', 'inference', 'all'];

export function keyPermissions(scope, mode) {
  const bits = Math.max(0, scopes.indexOf(scope));
  return {
    mode: mode === 'restricted' ? 'restricted' : bits === 7 ? 'all' : bits === 1 ? 'read_only' : 'restricted',
    models: bits & 1 ? 'read' : 'none',
    chatCompletions: bits & 2 ? 'write' : 'none',
    responses: bits & 4 ? 'write' : 'none',
  };
}

export function parseKeyPermissions(payload) {
  const p = payload?.permissions;
  if (p === undefined && ['chat', 'models'].includes(payload?.scope))
    return { scope: payload.scope, mode: payload.scope === 'chat' ? 'restricted' : 'read_only' };
  if (!p || Array.isArray(p) || typeof p !== 'object') return null;
  if (p.mode === 'all') return { scope: 'all', mode: 'all' };
  if (p.mode === 'read_only') return { scope: 'models', mode: 'read_only' };
  const { models, chatCompletions, responses = 'none' } = p;
  if (
    p.mode !== 'restricted' ||
    !['none', 'read'].includes(models) ||
    !['none', 'write'].includes(chatCompletions) ||
    !['none', 'write'].includes(responses)
  )
    return null;
  const scope =
    scopes[
      Number(models === 'read') + 2 * Number(chatCompletions === 'write') + 4 * Number(responses === 'write')
    ];
  return scope ? { scope, mode: 'restricted' } : null;
}
