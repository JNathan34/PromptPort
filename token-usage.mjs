import { getEncoding } from 'js-tiktoken';
let fallbackEncoding;
export function reportedTokens(value) {
  if (
    !value ||
    !Number.isSafeInteger(value.inputTokens) ||
    !Number.isSafeInteger(value.outputTokens) ||
    value.inputTokens < 0 ||
    value.outputTokens < 0
  )
    return null;
  const tokens = value.inputTokens + value.outputTokens;
  if (!Number.isSafeInteger(tokens)) return null;
  const part = (n, max) => (Number.isSafeInteger(n) && n >= 0 && n <= max ? n : 0);
  return {
    source: 'reported',
    input: value.inputTokens,
    output: value.outputTokens,
    cached: part(value.cachedInputTokens, value.inputTokens),
    reasoning: part(value.reasoningOutputTokens, value.outputTokens),
  };
}
export function estimateTokens(input, output) {
  fallbackEncoding ??= getEncoding('o200k_base');
  return {
    source: 'estimated',
    input: fallbackEncoding.encode(input, [], []).length,
    output: fallbackEncoding.encode(output, [], []).length,
    cached: 0,
    reasoning: 0,
  };
}
export function standardUsage(t) {
  return {
    prompt_tokens: t.input,
    completion_tokens: t.output,
    total_tokens: t.input + t.output,
    prompt_tokens_details: { cached_tokens: t.cached },
    completion_tokens_details: { reasoning_tokens: t.reasoning },
  };
}
