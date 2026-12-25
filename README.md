# PromptPort

Private, self-hosted bridge to a signed-in Codex agent, with a browser dashboard and scoped keys for OpenAI-compatible clients. Early prototype; not a universal OpenAI API key or a multi-user service.

## Browser-only first-run setup

For a remote installation, deploy the Compose stack through your Docker UI. Set the HTTPS dashboard origin and reserve its exact `/setup` path in your existing Cloudflare Access account. Create an allow policy for the intended admin email only. Set `PP_SETUP_EMAIL`, `PP_ACCESS_ISSUER` (your `https://team.cloudflareaccess.com` URL) and `PP_ACCESS_AUDIENCE` (the Access application audience). PromptPort verifies the signed Access assertion, audience and email itself. Open the dashboard and select **Start setup**. Leave API paths outside the setup-only policy so clients can use their own PromptPort keys.

## Local development

```sh
PP_ORIGIN=http://localhost:8787 docker compose up -d --build
docker compose exec -T promptport cat /data/setup-token
```

1. Open the configured dashboard URL. Use the installation token to create your admin account. Use a unique password (at least 14 characters).
2. Optionally enrol a 30-second authenticator in **Admin security**. Save the manual setup secret offline; this preview has no self-service 2FA reset.
3. Select **Connect ChatGPT**. Open the displayed official verification page, choose your normal sign-in method (including Google), and enter the displayed device code. You may need to enable device code authorisation in ChatGPT security settings. PromptPort does not take your Google password. The official runner holds its own sign-in; PromptPort never sends that credential to API clients.
4. Create an app key. In Open WebUI's admin settings add an OpenAI connection with the displayed URL ending in `/v1` and the generated PromptPort key. Choose `promptport-codex`. For containers, use an address the Open WebUI backend can reach, not its own localhost.

For remote access, set `PP_ORIGIN` to the exact HTTPS dashboard origin. Use a private tunnel/reverse proxy with authentication or a trusted private network; do not expose the origin port directly to the Internet. If an access proxy protects the API path too, configure a service identity on the client or use a private network route for Open WebUI. Do not put the installation token or app keys in chat, public logs, or source control.

Supported: `GET /v1/models`, `POST /v1/chat/completions`, text, streaming, revocable app keys. Not supported: embeddings, images, files, function tools, multiple accounts, usage metering, or cloud billing fallback. Availability and usage depend on the authenticated account and OpenAI's limits. Prompts are not logged by the gateway. Protect the persistent volume and backups; it holds administrative state and the runner's private login.

`npm ci && npm test` runs the local HTTP integration test against a mock Codex transport. A real account and live Open WebUI are needed to verify deployment and live inference.
