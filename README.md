# PromptPort

A self-hosted bridge between an OpenAI-compatible app and a signed-in Codex agent. It has a web dashboard for account setup, ChatGPT connection, and scoped app keys. This is an early single-admin prototype.

## Start here

- [Install, update, and troubleshoot](docs/install.md)
- [Connect Open WebUI or another compatible app](docs/clients.md)
- [Understand and export token usage](docs/usage.md)
- [Changelog](CHANGELOG.md)

## Install on your home server

No domain or Cloudflare account is required for local use. PromptPort shows the base URL for your own installation under **Connect**.

Import `compose.yaml` into a Docker Compose manager that can build from this Git repository. In its environment settings, set **PP_LAN_BIND_IP** to your server’s private LAN address. The default host port is **8787**; change **PP_LAN_HOST_PORT** if you need another port. If you leave the IP unset, the dashboard is bound only to localhost.

1. On your home network, open `http://SERVER-IP:8787` and create an administrator account. This uses a browser form; no terminal, setup token or Cloudflare account is required. Keep this port on your trusted LAN and create the admin before exposing any remote access; the first local visitor can claim an unconfigured installation.
2. Optionally add a 30-second authenticator under **Settings**. Keep the manual enrolment secret somewhere safe; there is no self-service 2FA reset in this preview.
3. Select **Connect ChatGPT**. On the official verification page, choose your normal sign-in method, including Google. Some accounts need device code authorisation enabled in ChatGPT security settings.
4. Create an app key. In Open WebUI, add an OpenAI connection with the base URL shown in PromptPort and the new app key. Select one of the listed OpenAI models, or `promptport-codex` to use PromptPort’s default. Open WebUI is an example; other clients work if they accept a custom base URL and use the supported Chat Completions endpoints. The client’s backend must be able to reach the displayed address.

## Optional remote access

The remote listener is disabled until you set **PP_ORIGIN** to the HTTPS dashboard URL you expect to use. Route your reverse proxy or tunnel to the **remote** host binding (**PP_REMOTE_BIND_IP**, default localhost; **PP_REMOTE_HOST_PORT**, default 18787). Do not expose the local setup port or point a reverse proxy at it. The remote listener rejects first-run account creation even if it is reachable before setup. Once initialised, sign in remotely with your own PromptPort credentials. An additional access proxy is optional; applications using the gateway also need a route to its API.

## Current scope

- `GET /v1/models` and text-only `POST /v1/chat/completions` with streaming.
- The dashboard shows Codex allowance windows and reset times when OpenAI returns them. Local chat counts are measured separately and do not represent OpenAI usage.
- The official Codex process manages ChatGPT sign-in. App keys authenticate only to PromptPort. Supported usage depends on the account and OpenAI’s limits; no API billing fallback.
- Not supported: embeddings, images, files, function tools, multiple accounts or API credit billing reports.
- Keep the data volume private. It holds admin state and the runner’s credentials. The gateway does not log prompts.

`npm ci && npm test` runs local integration tests with a mock Codex process. Live inference and Open WebUI need a signed-in account.
