<div align="center">
  <img src="docs/images/banner.svg" alt="PromptPort — self-hosted AI gateway" width="100%">
</div>

<p align="center">
  <a href="#quick-start"><strong>Install</strong></a> ·
  <a href="https://github.com/JNathan34/PromptPort/releases/latest">Latest release</a> ·
  <a href="docs/clients.md">Client setup</a> ·
  <a href="docs/install.md#update-or-recover">Updates</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

**Connect ChatGPT, Gemini and Claude to your apps through one OpenAI-compatible URL.** Choose a provider on your own server and give each app a PromptPort key. The key selects the provider and account. Your provider credentials stay on the server.

| Provider | Connect with | What a reply uses |
| --- | --- | --- |
| ChatGPT | OpenAI device sign-in | The signed-in account’s Codex allowance |
| Gemini | Google AI Studio key | Gemini API quota. Use a free project with billing off to avoid charges. |
| Claude | Anthropic Console key | API credits. A free Claude chat account alone is insufficient. |

There is no automatic fallback between accounts. Gemini and Claude chat allowances are separate from API usage. Check [provider setup and billing](docs/clients.md#choose-a-provider) before connecting a key.

## Dashboard

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/overview.webp">
  <img src="docs/images/overview-light.webp" alt="Overview with a 30-day request trend, app key totals, default model and Codex allowance">
</picture>

Choose **Light**, **Dark** or **System** in Settings. Collapse the sidebar for more room on a desktop, or use the bottom navigation on your phone. Switch the activity chart between lines and bars to inspect requests and tokens.

<details>
<summary><strong>Choose a provider</strong> · ChatGPT, Gemini and Claude</summary>

![Provider selection with connection methods for each account](docs/images/providers.webp)

</details>

<details>
<summary><strong>Phone layouts</strong> · Overview, Connect and API keys</summary>

<p align="center">
  <img src="docs/images/mobile-overview.webp" width="31%" alt="Dark mobile dashboard with request totals and a line chart">
  <img src="docs/images/mobile-connect.webp" width="31%" alt="Mobile connection details with local and remote URLs">
  <img src="docs/images/mobile-keys.webp" width="31%" alt="Mobile API key list with usage and edit controls">
</p>
</details>

<details>
<summary><strong>Manage app access</strong> · Keys and permissions</summary>

![API keys showing permissions, last use and per-app totals](docs/images/api-keys.webp)

![Key creation dialog with access limited to Responses](docs/images/permissions.webp)

</details>

<details>
<summary><strong>Connect and manage your server</strong> · Sign-in, client setup and updates</summary>

![PromptPort administrator sign-in](docs/images/login.webp)

![Connection addresses and model settings](docs/images/connect.webp)

![Server updates, appearance, authenticator and account profiles](docs/images/settings.webp)

</details>

*Screenshots use a local test server with sample accounts, addresses and activity.*

## Quick start

You need a server with Docker Compose and access to one supported provider. Portainer is optional. This preview is for one administrator on a trusted private network. Use HTTPS or localhost when entering a Gemini or Claude key.

1. **Deploy the stack.** In Portainer, create a stack from this Git repository, branch `main`, file `compose.yaml`. Set `PP_LAN_BIND_IP` to your server’s **private** IP. The default host port is `8787`.
2. **Create your admin account.** From the same network, open `http://YOUR-SERVER-IP:8787`. Finish setup before sharing access. Optional authenticator verification is under **Settings**.
3. **Choose a provider.** On Overview, select **Connect ChatGPT** for device sign-in or **Providers** to add Gemini or Claude. **Send test prompt** checks whether the provider can reply and consumes usage.
4. **Connect a client.** Create an app key under **API keys** on your selected profile. Add an OpenAI connection in your client using the address from **Connect** and the new PromptPort key. Fetch the model list and pick a model.

See the [full installation guide](docs/install.md) for a local checkout, client networking, troubleshooting, safe updates and optional remote access. For remote use, configure your **own** HTTPS hostname and forwarding, or use a private VPN.

## Update your server

Open **Settings → Server updates**. When a new signed release is available, choose **Update to** followed by the new version number. PromptPort finishes existing requests, backs up the database, restarts and reconnects your dashboard. It restores the previous version if the new one fails its startup checks. Only an administrator can start an installation.

**Already running a version before 0.3.0?** Back up the private data volume and [rebuild the stack once](docs/install.md#update-or-recover) to install the updater. Future app updates use the button. A release that needs a different base image or runtime will tell you to rebuild.

## What’s included

| Feature | What it does |
| --- | --- |
| **App keys** | Create, search, rename, rotate or revoke a key. Allow model discovery, Chat Completions and Responses separately. |
| **Account profiles** | Manage up to five profiles. Each key stays on its issuing profile, with independent defaults and activity. |
| **Models and thinking effort** | Discover provider models, choose a default and test it. Codex also offers supported effort levels. |
| **Usage** | Track requests and tokens over 7 or 30 days, check Codex allowance and export per-key activity as CSV. Estimated tokens are labelled. |
| **Server management** | Install signed releases from Settings, check the running version and add two-step verification. |
| **Client compatibility** | Model discovery, streaming, inline images, UTF-8 documents, JSON schemas and client functions. Copy examples for JSON, cURL, Python or JavaScript. |
| **Request queue** | See how many requests are running and waiting. Configure parallelism and queue limits in Compose. |

### Limits to know

- PromptPort implements a subset of `GET /v1/models`, `POST /v1/chat/completions` and `POST /v1/responses`. The [client guide](docs/clients.md) covers input formats, limits and unsupported options.
- Model discovery shows what the provider lists. A listing does not guarantee access or free usage. **Test model** sends one request.
- By default one request runs and up to eight wait for a turn. Each client supplies its conversation history and handles function calls. PromptPort stores aggregate usage without prompt transcripts.
- **Upgrading from 0.1.x?** Existing keys keep their endpoints. A key that previously had full access appears as Restricted until you explicitly enable Responses or select All.
- Keep the data volume private. It holds admin state, the Codex sign-in and saved provider keys.

## Project links

[Installation and updates](docs/install.md) · [Connect a client](docs/clients.md) · [Usage and CSV exports](docs/usage.md) · [Architecture](docs/architecture.md) · [Security notes](SECURITY.md) · [Contributing](CONTRIBUTING.md)

For local development, use Node.js 24 and run `npm ci` followed by `npm test`. See [Contributing](CONTRIBUTING.md) for browser checks. The tests simulate all three providers and require no account or API key.
