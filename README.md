<div align="center">
  <img src="docs/images/banner.svg" alt="PromptPort: self-hosted Codex gateway. Your server, your app keys." width="100%">
</div>

# PromptPort

**Connect Open WebUI or another compatible chat client to a signed-in Codex account on your own server.** PromptPort gives each app its own key and keeps the Codex sign-in on the server. There’s no OpenAI API billing fallback: requests rely on your connected account’s supported Codex usage and limits.

[Install](#quick-start) · [Screenshots](#screenshots) · [Client setup](docs/clients.md) · [Architecture](docs/architecture.md) · [Changelog](CHANGELOG.md)

> [!NOTE]
> Early preview for a single administrator and one connected account. Best suited to a trusted home network. A domain, Cloudflare account, and API credits are **not required for local setup**.

## Screenshots

![PromptPort dashboard in dark mode showing the account connection, remaining Codex usage and gateway activity](docs/images/overview.webp)

<details>
<summary>API keys and mobile screenshots</summary>

![API keys table in light mode with app permissions, chat counts and token usage](docs/images/api-keys.webp)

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

## What’s included

| Feature | What it does |
| --- | --- |
| **App keys** | Issue and revoke separate keys. Use **All**, **Restricted**, or **Read only** permissions. |
| **Models and thinking effort** | Discover text models listed by Codex, pick supported effort levels, and test the combination before saving it. |
| **Usage** | See provider allowance when reported. View per-key token totals and export recent activity as CSV. Estimated tokens are labelled. |
| **Web dashboard** | Set up from a phone or computer. Choose Light, Dark or System appearance and optionally enable an authenticator. |
| **Client compatibility** | OpenAI-style model discovery and text chat, including streaming. The client must allow a custom base URL. |

### Limits to know

- PromptPort exposes `GET /v1/models` and text-only `POST /v1/chat/completions`. It does not provide embeddings, images, file uploads, function calls or the Responses API.
- The model list is what [Codex reports](https://learn.chatgpt.com/docs/app-server#list-models-modellist), not every OpenAI model or a guarantee of account access. Use **Test model** to check a model and effort.
- The preview handles one inference request at a time. Each client supplies its own conversation context. PromptPort stores aggregate usage, not prompt transcripts.
- Keep the data volume private; it holds admin state and the Codex sign-in. App keys are not OpenAI keys.

## Project links

[Installation and updates](docs/install.md) · [Connect a client](docs/clients.md) · [Usage and CSV exports](docs/usage.md) · [Security notes](SECURITY.md) · [Contributing](CONTRIBUTING.md)

For local development, use Node.js 24: `npm ci` then `npm test`. The tests run against a mock Codex process and do not require an account or API key.
