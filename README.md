<div align="center">
  <img src="docs/images/banner.svg" alt="PromptPort: self-hosted Codex gateway. Your server, your app keys." width="100%">
</div>

# PromptPort

**Connect Open WebUI or a compatible app to a signed-in Codex account on your own server.** PromptPort gives each app a separate key, queues requests and streams replies through Chat Completions or stateless Responses. The Codex sign-in stays on your server. Requests use the connected account’s supported Codex allowance with no API billing fallback.

[Install](#quick-start) · [Updates](docs/install.md#update-or-recover) · [Screenshots](#screenshots) · [Client setup](docs/clients.md) · [Architecture](docs/architecture.md) · [Changelog](CHANGELOG.md)

> [!NOTE]
> Early preview for one administrator on a trusted home network. Start with one account or add separate profiles in Settings. A domain, Cloudflare account and API credits are **not required for local setup**.

## Screenshots

![PromptPort dashboard in dark mode showing the account connection, remaining Codex usage and gateway activity](docs/images/overview.webp)

<details>
<summary>API keys and mobile screenshots</summary>

![API keys table in light mode with app permissions, chat counts and token usage](docs/images/api-keys.webp)

<img src="docs/images/mobile-overview.webp" alt="Mobile dashboard showing daily requests and allowance" width="350">
<img src="docs/images/mobile-connect.webp" alt="Mobile Connect screen showing connection details and model-specific thinking effort" width="350">

</details>

*Captured from the real dashboard with sample data. Model names, allowance and key activity are examples.*

## Quick start

You need a server with Docker Compose and a ChatGPT account that can sign in to Codex. Portainer is optional.

1. **Deploy the stack.** In Portainer, create a stack from this Git repository, branch `main`, file `compose.yaml`. Set `PP_LAN_BIND_IP` to your server’s **private** IP. The default host port is `8787`.
2. **Create your admin account.** From the same network, open `http://YOUR-SERVER-IP:8787`. Finish setup before sharing access. Optional authenticator verification is under **Settings**.
3. **Connect ChatGPT.** Use **Connect ChatGPT** in Overview, open the official OpenAI page, and enter the displayed device code. Once connected, **Send test prompt** checks that Codex can reply.
4. **Connect a client.** Create an app key under **API keys**. In Open WebUI, add an OpenAI connection using the base URL from **Connect** and your PromptPort key. Pick a listed model or use `promptport-codex` to follow the gateway default.

See the [full installation guide](docs/install.md) for a local checkout, client networking, troubleshooting, safe updates and optional remote access. For remote use, configure your **own** HTTPS hostname and forwarding, or use a private VPN.

## Update your server

Open **Settings → Server updates**. When a new signed release is available, choose **Update to v…**. PromptPort finishes existing requests, backs up the database, restarts and reconnects your dashboard. It restores the previous version if the new one fails its startup checks. Only an administrator can start an installation.

**Already running a version before 0.3.0?** Back up the private data volume and [rebuild the stack once](docs/install.md#update-or-recover) to install the updater. Future app updates use the button. A release that needs a different base image or runtime will tell you to rebuild.

## What’s included

| Feature | What it does |
| --- | --- |
| **App keys** | Create, search, rename, rotate or revoke a key. Allow model discovery, Chat Completions and Responses separately. |
| **Account profiles** | Manage up to three separate sign-ins. Each key stays on its issuing profile, with independent defaults and activity. |
| **Models and thinking effort** | Discover text models listed by Codex, pick supported effort levels, and test the combination before saving it. |
| **Usage** | Track requests and tokens over 7 or 30 days, check Codex allowance and export per-key activity as CSV. Estimated tokens are labelled. |
| **Web dashboard** | Set up from a phone or computer. Choose Light, Dark or System appearance and optionally enable an authenticator. |
| **Client compatibility** | Model discovery, streaming, inline images, UTF-8 documents, JSON schemas and client functions. Copy examples for JSON, cURL, Python or JavaScript. |
| **Request queue** | See how many requests are running and waiting. Configure parallelism and queue limits in Compose. |

### Limits to know

- PromptPort implements a subset of `GET /v1/models`, `POST /v1/chat/completions` and `POST /v1/responses`. The [client guide](docs/clients.md) covers input formats, limits and unsupported options.
- The model list is what [Codex reports](https://learn.chatgpt.com/docs/app-server#list-models-modellist), not every OpenAI model or a guarantee of account access. Use **Test model** to check a model and effort.
- By default one request runs and up to eight wait for a turn. Each client supplies its conversation history and handles function calls. PromptPort stores aggregate usage without prompt transcripts.
- **Upgrading from 0.1.x?** Existing keys keep their endpoints. A key that previously had full access appears as Restricted until you explicitly enable Responses or select All.
- Keep the data volume private; it holds admin state and the Codex sign-in. App keys are not OpenAI keys.

## Project links

[Installation and updates](docs/install.md) · [Connect a client](docs/clients.md) · [Usage and CSV exports](docs/usage.md) · [Security notes](SECURITY.md) · [Contributing](CONTRIBUTING.md)

For local development, use Node.js 24 and run `npm ci` followed by `npm test`. See [Contributing](CONTRIBUTING.md) for browser checks. The tests run against a mock Codex process and require no account or API key.
