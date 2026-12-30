# Changelog

## 0.6.0

- Choose your ChatGPT model and thinking effort from **Settings → Models** or **Connect**. Both pages share the same editor and saved profile default.
- Gemini and Claude show their API key availability in Settings. Only supported providers can issue a key. A request that names a different provider from the active profile fails before key creation.
- Removed the built-in chat, Claude terminal, related routes, downloads and extra Compose services. Existing ChatGPT accounts, keys, model IDs, browser clients and endpoint permissions stay unchanged.
- [Retire the old services](docs/install.md#upgrading-from-050) when updating a 0.5.0 installation. Back up private volumes. The dashboard update alone cannot stop containers.

## 0.5.0

- ChatGPT device sign-in, existing ChatGPT app keys and the Chatbox server address stay the same. **Providers** now shows local icons for all three providers.
- Connect to Gemini through Google’s Antigravity CLI. Use a sign-in link or QR code, paste the one-time code, inspect remaining usage and chat in the dashboard.
- Open the official Claude Code terminal with your own eligible account. The first download is opt-in. Each agent uses its own private Docker service and account volume.
- [Rebuild the stack once](https://github.com/JNathan34/PromptPort/blob/v0.5.0/docs/install.md#signed-in-agents) to add the services. Both agents are interactive and stay outside the app-key API.
- **Breaking change for 0.4.0 provider-key profiles.** Gemini and Claude connections using upstream API keys are disabled. Existing app keys on those profiles cannot make requests or switch to ChatGPT. Empty placeholders are hidden without deleting data. [Review past usage and remove old credentials](docs/clients.md#upgrading-from-040).

## 0.4.0

- Choose **Providers** on Overview to add Gemini or Claude alongside ChatGPT. Each profile has separate credentials, models, app keys, defaults and activity. Up to five profiles can share the same gateway.
- Connect Gemini with a Google AI Studio key or Claude with an Anthropic Console key. These use API quota or credits, separate from chat plans. Setup checks model access without generating a reply. Confirm the provider’s billing settings before connecting.
- Use the same OpenAI-compatible client, URLs and permissions for every profile. Chat Completions and Responses support plain replies, streaming, inline images and text files, structured output and a single client function per turn.
- Preserve existing ChatGPT profiles and keys. New Gemini and Claude keys are rejected by older PromptPort releases. Requests never switch profiles automatically.

## 0.3.2

- Fix Chatbox Web connection checks, model discovery and streaming. Browser preflight no longer requires an API key. Every actual API call still requires a valid key with permission for that endpoint.
- Set `PP_BROWSER_ORIGINS` to allow other trusted browser apps. The default allows only Chatbox Web. Dashboard sessions stay separate.
- Accept the Bearer scheme regardless of capitalisation and allow a trailing slash on API routes. Browser clients can read authentication errors and retry delays.

## 0.3.1

- Introduce a new PromptPort mark and monochrome light and dark themes across sign-in, Overview, API keys, Connect and Settings.
- Switch themes from any dashboard page. Collapse the desktop sidebar or use bottom navigation on phones.
- Explore the last 30 days in a line chart or switch to bars. Keep the same keyboard, pointer and touch controls in either view.
- Reveal or hide the password while signing in. Put setup actions first when the account or its first key still needs configuring.
- Make Docker builds from private checkouts readable by the container user. Existing 0.3.0 installations can install the dashboard from **Settings → Server updates**.

## 0.3.0
- Check for signed stable releases in **Settings → Server updates**. Select **Update to v…** to install a compatible release on the server.
- Finish existing requests, snapshot SQLite, check every listener and reconnect the dashboard. Restore the previous application and database automatically if the trial fails or is interrupted.
- Keep installed app updates in the private volume across container restarts. Run the gateway as the existing unprivileged user with a read-only image and no Docker socket.
- Set `PP_UPDATES` to `manual` for on-demand checks or `off` to disable checks and installation. The default is `auto`. Installation always requires an administrator.
- Expose the running application version at `/healthz`. Servers on older versions need a [one-time rebuild](docs/install.md#update-or-recover).

## 0.2.0
- Add optional account profiles with independent sign-ins, defaults and usage. Existing installations keep their original data under Main.
- Queue incoming requests, limit parallel turns and cancel requests when a client leaves or loses access.
- Add stateless Responses with typed streaming events alongside Chat Completions.
- Accept inline images, UTF-8 documents, object output schemas and client-defined function calls on both endpoints.
- Give Responses its own permission. Existing keys retain their previous access and may now appear as Restricted.
- Rename or rotate a key without losing usage history. Search active and revoked keys.
- Show live queue counts and 7 or 30 days of UTC activity. Generate JSON, cURL, Python and JavaScript examples.
- Update the responsive dashboard, improve keyboard navigation and run the test fixture on Windows as well as Unix.

## 0.1.8
- Choose model-specific thinking effort, save it as the gateway default, or send a per-request override.
- Model tests show latency and reported or estimated tokens; copy a ready-to-edit request example.
- Light, Dark and System themes, remembered in each browser.

## 0.1.7
- Discover text models through Codex and list them in compatible clients.
- Copy model IDs, test models individually, and choose a default without reissuing keys.

## 0.1.6
- Clearly separate local and optional remote base URLs per installation.
- Document user-managed forwarding and optional private-network access.

## 0.1.5
- OpenAI-style All, Restricted and Read only API key presets.
- Restricted keys can independently list models or write chat completions.
- Edit active key permissions without rotating the key. Existing permissions are preserved.

## 0.1.4
- Per-key token counts, 7/30-day history and CSV export.
- Reported counts and estimates are labelled separately; no retroactive estimates.
- Reports native usage to compatible non-streaming and streaming clients.
- Expanded installation, update, troubleshooting and client documentation.

## 0.1.3
- Dashboard improvements, per-key chat activity, and Codex allowance windows.
- Dedicated API keys, client setup and settings views.
