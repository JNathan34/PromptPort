# Reading usage

**Codex allowance** on Overview shows the signed-in account’s remaining percentages and reset times when OpenAI reports them. It is not an API billing statement.

**Tokens by key** are local PromptPort measurements. Open **API keys → Usage** for input, output and total tokens over the last 7 or 30 UTC days. You can export the daily figures as CSV. Tracking begins when you install the usage-enabled release; older requests have no token totals and are not reconstructed.

- **Reported:** PromptPort uses the final cumulative token update for each new Codex thread, not a sum of repeated updates. Codex may include context and internal work beyond the user-visible prompt and reply. Cached input and reasoning output are subsets where reported; they are not added again to totals.
- **Estimated:** If a completed reply has no reported counts, PromptPort counts the text it sent and received with an `o200k_base` tokenizer. It cannot estimate hidden instructions, tool overhead, or reasoning accurately. Totals containing estimates display **~** and the details separate the two sources.
- Interrupted or failed requests are recorded only if a reported usage snapshot arrived. They can consume tokens without counting as a successful chat.
- Chat Completions returns a standard `usage` object when Codex reported it. Streaming clients can request the final usage chunk with `stream_options.include_usage`. PromptPort does not present estimates as provider-reported usage.

The server stores per-day totals and counts by key, not prompt or reply text, and does not display the original key after creation. Key revocation blocks new requests but keeps its historic usage available.
