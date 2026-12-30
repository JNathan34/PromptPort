# Reading usage

**Codex allowance** on Overview shows the signed-in account’s remaining percentages and reset times when OpenAI reports them. If a 0.4.0 profile is inactive, use **API keys → Usage** to view and export historical totals.

**Gemini** shows remaining Antigravity percentages and reset times when Google supplies them. Open **Providers → Gemini** and choose **Refresh**. The CLI usage check sends no model message. If Google omits a reading, the panel shows that the allowance is unavailable.

**Claude Code** reports usage through `/usage` in its own terminal. Limits and any extra spending depend on the account and Anthropic’s settings. Neither interactive agent adds to the ChatGPT app counters.

**Activity** shows completed app requests or tokens. It opens with a 30-day line chart. Use the chart icon to switch to bars or choose **7 days** for a shorter view. Hover, tap or use the arrow keys on the chart to inspect a specific day. The chart style is saved in the current browser. Dates are in UTC.

![Request activity and Codex allowance in dark mode](images/overview.webp)

The queue updates every five seconds while Overview is visible. Request totals update every 30 seconds. Refresh also checks Codex allowance where available.

**Tokens by key** are local PromptPort measurements. Open **API keys → Usage** for input, output and total tokens over the last 7 or 30 UTC days. You can export the daily figures as CSV. Older requests from before token tracking have no token totals.

- **Reported:** PromptPort uses the final cumulative token update for each new Codex thread, not a sum of repeated updates. Codex may include context and internal work beyond the user-visible prompt and reply. Cached input and reasoning output are subsets where reported; they are not added again to totals.
- **Estimated** totals display **~**. If a completed reply has no reported counts, PromptPort uses an `o200k_base` tokenizer for the text conversation and reply or function request. It excludes image bytes, hidden instructions, tool definitions and reasoning.
- Interrupted or failed requests are recorded only if a reported usage snapshot arrived. They can consume tokens without counting as a successful chat.
- Chat Completions returns a standard `usage` object when the provider reported it. Streaming clients can request the final usage chunk with `stream_options.include_usage`. Responses uses `usage` on the final response, or `null` when only an estimate is available.
- Each successful app request counts once, including a response asking the client to run a function. Sending the function output is another request. Dashboard test prompts use allowance but do not count towards app totals.

The server stores per-day totals and counts by key without prompt or reply text. Renaming, rotating or revoking a key preserves its historic usage.
