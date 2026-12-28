<div align="center">
  <img src="docs/images/banner.svg" alt="PromptPort — self-hosted Codex gateway" width="100%">
</div>

<p align="center">
  <a href="#quick-start"><strong>Install</strong></a> ·
  <a href="https://github.com/JNathan34/PromptPort/releases/latest">Latest release</a> ·
  <a href="docs/clients.md">Client setup</a> ·
  <a href="docs/install.md#update-or-recover">Updates</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

**PromptPort connects your apps to Codex through your own server.** Sign in with ChatGPT, give each app a separate key and point it at one OpenAI-compatible base URL. Your Codex credentials stay on the server. Requests use the connected account’s Codex allowance, with no API billing fallback.

## Dashboard

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/overview.webp">
  <img src="docs/images/overview-light.webp" alt="Overview with a 30-day request trend, app key totals, default model and Codex allowance">
</picture>

Choose **Light**, **Dark** or **System** in Settings. Collapse the sidebar for more room on a desktop, or use the bottom navigation on your phone. Switch the activity chart between lines and bars to inspect requests and tokens.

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

You need a server with Docker Compose and a ChatGPT account that can sign in to Codex. Portainer is optional. This preview is for one administrator on a trusted private network. A local installation needs no domain or Cloudflare account.

1. **Deploy the stack.** In Portainer, create a stack from this Git repository, branch `main`, file `compose.yaml`. Set `PP_LAN_BIND_IP` to your server’s **private** IP. The default host port is `8787`.
2. **Create your admin account.** From the same network, open `http://YOUR-SERVER-IP:8787`. Finish setup before sharing access. Optional authenticator verification is under **Settings**.
3. **Connect ChatGPT.** Use **Connect ChatGPT** in Overview, open the official OpenAI page, and enter the displayed device code. Once connected, **Send test prompt** checks that Codex can reply.
4. **Connect a client.** Create an app key under **API keys**. In Open WebUI, add an OpenAI connection using the base URL from **Connect** and your PromptPort key. Pick a listed model or use `promptport-codex` to follow the gateway default.

See the [full installation guide](docs/install.md) for a local checkout, client networking, troubleshooting, safe updates and optional remote access. For remote use, configure your **own** HTTPS hostname and forwarding, or use a private VPN.

## Update your server

Open **Settings → Server updates**. When a new signed release is available, choose **Update to** followed by the new version number. PromptPort finishes existing requests, backs up the database, restarts and reconnects your dashboard. It restores the previous version if the new one fails its startup checks. Only an administrator can start an installation.

**Already running a version before 0.3.0?** Back up the private data volume and [rebuild the stack once](docs/install.md#update-or-recover) to install the updater. Future app updates use the button. A release that needs a different base image or runtime will tell you to rebuild.

## What’s included

| Feature | What it does |
| --- | --- |
| **App keys** | Create, search, rename, rotate or revoke a key. Allow model discovery, Chat Completions and Responses separately. |
| **Account profiles** | Manage up to three separate sign-ins. Each key stays on its issuing profile, with independent defaults and activity. |
| **Models and thinking effort** | Discover text models listed by Codex, pick supported effort levels, and test the combination before saving it. |
| **Usage** | Track requests and tokens over 7 or 30 days, check Codex allowance and export per-key activity as CSV. Estimated tokens are labelled. |
| **Server management** | Install signed releases from Settings, check the running version and add two-step verification. |
| **Client compatibility** | Model discovery, streaming, inline images, UTF-8 documents, JSON schemas and client functions. Copy examples for JSON, cURL, Python or JavaScript. |
| **Request queue** | See how many requests are running and waiting. Configure parallelism and queue limits in Compose. |

### Limits to know

- PromptPort implements a subset of `GET /v1/models`, `POST /v1/chat/completions` and `POST /v1/responses`. The [client guide](docs/clients.md) covers input formats, limits and unsupported options.
- The model list is what [Codex reports](https://learn.chatgpt.com/docs/app-server#list-models-modellist), not every OpenAI model or a guarantee of account access. Use **Test model** to check a model and effort.
- By default one request runs and up to eight wait for a turn. Each client supplies its conversation history and handles function calls. PromptPort stores aggregate usage without prompt transcripts.
- **Upgrading from 0.1.x?** Existing keys keep their endpoints. A key that previously had full access appears as Restricted until you explicitly enable Responses or select All.
- Keep the data volume private; it holds admin state and the Codex sign-in. App keys are not OpenAI keys.

## Project links

[Installation and updates](docs/install.md) · [Connect a client](docs/clients.md) · [Usage and CSV exports](docs/usage.md) · [Architecture](docs/architecture.md) · [Security notes](SECURITY.md) · [Contributing](CONTRIBUTING.md)

For local development, use Node.js 24 and run `npm ci` followed by `npm test`. See [Contributing](CONTRIBUTING.md) for browser checks. The tests run against a mock Codex process and require no account or API key.
