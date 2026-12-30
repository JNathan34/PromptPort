# Install and update PromptPort

## Install from a Docker dashboard

1. In a Docker Compose manager such as Portainer, create a stack from the public PromptPort Git repository. Use the `main` branch and the `compose.yaml` file. The manager must support building an image from the repository; this stack is not a prebuilt registry image.
2. Set `PP_LAN_BIND_IP` to your server’s private IPv4 address in the stack environment. Optionally set `PP_LAN_HOST_PORT` if port 8787 is taken. Do not forward the LAN port on your router.
3. Deploy. From the same network, open `http://SERVER-IP:8787` (or your chosen port) and create your administrator. Do this promptly on a trusted network: the first local visitor can claim an uninitialised instance.
4. For ChatGPT, open **Overview** and select **Connect ChatGPT**. Open the official OpenAI page and enter the displayed code. If you normally use Google, choose **Continue with Google** there. If OpenAI asks for device code authorisation, enable it in your ChatGPT security settings and retry. No terminal, API credit purchase, or Cloudflare email verification is needed for local setup.
5. Once connected, optionally run **Send test prompt**. Then use **API keys** and **Connect** to configure your client.

## Install from a local checkout

Copy `.env.example` to `.env`. Set the same LAN values, then run:

```sh
docker compose up -d --build
```

The initial admin setup and ChatGPT sign-in are still done in the browser. Keep the LAN port off the public Internet. If you leave the LAN bind at its default, only the server itself can use it.

## Signed-in agents

New Compose installations start three services. Only `promptport` publishes ports. The optional Gemini and Claude Code services listen on separate private Unix sockets. They require Linux x64 or arm64. Allow about 2 GB of free disk space for both first-use downloads and additional room for account state. Each container has a 1 GB memory limit.

**Existing installation** — keep the same project name, environment and `promptport-data` volume. Back up the volume and update the checked-out source, then run `docker compose up -d --build` or rebuild and redeploy the Git stack in Portainer. A signed dashboard update alone cannot add services, volumes or terminal assets. Check `docker compose ps` for three healthy services. Existing ChatGPT keys keep working independently.

Open the HTTPS dashboard or use `http://localhost:8787` on the server. Plain HTTP on a LAN IP is disabled for the agent sign-in screens. From another machine you can also forward the LAN listener over SSH to localhost, provided the LAN listener and its configured origin permit it. Follow the [provider guide](clients.md#choose-a-provider).

- Opening a provider panel checks availability. The first connect action downloads a pinned, integrity-checked binary from the vendor’s GitHub release or npm package. Outbound HTTPS to these sources and the provider’s sign-in and service endpoints is required.
- The owner must meet [Anthropic’s requirements](https://code.claude.com/docs/en/legal-and-compliance) before installing and running Claude Code. PromptPort does not bundle the CLI, accept terms on the owner’s behalf or pay for usage.
- Keep `gemini-account` and `claude-account` private. These volumes belong to the official tools and may contain sign-in data, settings and chat history. Stop the corresponding services before backing them up. They are separate from dashboard update snapshots. The two `*-link` volumes contain sockets and need no backup.
- For a ChatGPT-only setup, build and start just the gateway with `docker compose up -d --build --no-deps promptport`. The other panels will show installation guidance. When adding agent services later, rebuild the full stack.

## Optional remote access

No domain is needed on your LAN. For a public hostname, use your own domain or HTTPS hostname; a private VPN is another way to reach your local address without a public domain. Finish local setup first. Set `PP_ORIGIN` to your exact HTTPS address (for example, `https://promptport.example.com`), and point your reverse proxy or tunnel at the **remote** bind address and port (`PP_REMOTE_BIND_IP`, `PP_REMOTE_HOST_PORT`). Create that forwarding rule in your own Cloudflare Tunnel or reverse proxy. PromptPort does not create it or use another installation’s hostname. Cloudflare itself is not required. The remote listener never accepts first-time admin creation. Use HTTPS; an optional additional proxy login is up to the owner. If you add an external access policy to the API, your clients will need a compatible way to pass it or a private route.

| Setting | Default | Purpose |
| --- | --- | --- |
| `PP_LAN_BIND_IP` | `127.0.0.1` | Private host address for LAN access |
| `PP_LAN_HOST_PORT` | `8787` | LAN port on the host |
| `PP_LAN_ORIGIN` | Unset | Optional exact local HTTP origin, e.g. `http://192.168.1.20:8787`; also shows that address in the signed-in remote dashboard |
| `PP_ORIGIN` | Unset / disabled | Exact public HTTPS origin |
| `PP_REMOTE_BIND_IP` | `127.0.0.1` | Host interface the reverse proxy can reach |
| `PP_REMOTE_HOST_PORT` | `18787` | Port for the remote listener on the host |

## Browser clients

`PP_BROWSER_ORIGINS` is a comma-separated list of trusted browser origins. It defaults to `https://web.chatboxai.app`. For example, to keep [Chatbox Web](clients.md#chatbox-web) and add your own web client, set `PP_BROWSER_ORIGINS=https://web.chatboxai.app,https://chat.example.com`. Use exact HTTPS origins or local HTTP origins including any non-default port. Omit paths and wildcards. Set an empty value to disable cross-origin browser access. Recreate the container after changing the environment.

This setting only affects browser access to the three bearer-key API routes. It grants no dashboard access, sends no session cookies and does not restrict server-side clients. Each request still needs its own key. A browser may block an HTTPS page from contacting an HTTP server on your LAN. Use an HTTPS gateway for hosted web clients.

## Dashboard preferences

Use the sun or moon button to switch themes. Choose **Settings → Appearance → System** to follow the device again. On desktop, use the sidebar button beside the PromptPort logo to switch between labels and icons. On phones, Overview, API keys, Connect and Settings are at the bottom of the screen. Preferences are saved in the browser.

![Dashboard settings and release checks](images/settings.webp)

## Optional account profiles

**Main** uses your original Codex home, keys, model settings and activity. For another sign-in, open **Settings → Account profiles**, enter a name and choose **Add profile**. Connect that account in Overview, then create its app keys. The selector appears above the dashboard when multiple profiles exist. Renaming a profile keeps its bindings. The selected profile affects dashboard views and newly created keys only.

The same administrator manages up to five profiles. They share a request queue and keep separate credentials, model lists, defaults, app keys and usage. ChatGPT profiles each use a dedicated Codex process. There is no automatic account switching. If one account is unavailable, its apps must wait for that account. To move an app, create a new key in the destination profile and update the app. Revoke its old key.

To remove an additional profile, export any usage history you need and revoke all of its active keys. Select that profile in Settings and choose **Remove**. This signs it out and hides the profile and its history. It does not erase historical rows or the profile directory from the private data volume. Main can be renamed or disconnected but cannot be removed.

## Request queue

Every app and dashboard test uses the same queue. Configure it in the stack environment and recreate the container to apply changes. The defaults suit a small home server.

| Setting | Default | Range | Purpose |
| --- | --- | --- | --- |
| `PP_CONCURRENCY` | `1` | 1–4 | Maximum active requests across all profiles. |
| `PP_QUEUE_SIZE` | `8` | 0–32 | Waiting requests. Set to zero for immediate rejection when busy. |
| `PP_QUEUE_TIMEOUT_MS` | `30000` | 1000–120000 | Longest time to wait for a slot, in milliseconds. |

The server returns HTTP 429 with `Retry-After` when the queue is full or the wait expires. App keys also allow 30 requests per minute, including model discovery. After queueing, Codex turns have a 90-second timeout. Give client and proxy timeouts room for both the queue and the turn. Disable response buffering on an SSE proxy. More simultaneous turns increase memory use and share the same account allowance.

## Update or recover

**Adding signed-in agents?** Follow the [one-time Compose rebuild](#signed-in-agents).

**Upgrading from 0.4.0?** Gemini and Claude provider-key connections stop working in 0.5.0. [Review the migration guide](clients.md#upgrading-from-040) before updating. ChatGPT device sign-in and app keys are unchanged.

### Update from the dashboard

1. Sign in as the administrator and open **Settings → Server updates**. A dot beside Settings indicates that a newer release is available. Choose **Check for updates** to refresh immediately.
2. Read the summary and select **Update to v…**. You can close the browser after the server accepts the request. The installation runs on the server. An ordinary check never installs anything.
3. PromptPort finishes existing and queued requests. During this time new requests receive HTTP 503 with a retry delay. If requests are still running after four minutes, the update is cancelled and the current version keeps serving them.
4. PromptPort saves a private SQLite snapshot, restarts, checks the database, dashboard files and HTTP listeners, then reconnects the dashboard. **Running v…** and `/healthz` show the active app version. The image tag continues to identify the installed base runtime.

The default `PP_UPDATES=auto` checks GitHub when a signed-in dashboard opens and at six-hour intervals while it stays open. Checks are shared by all profiles in the running server. Set `PP_UPDATES=manual` for button-only checks, or `PP_UPDATES=off` to disable checks and installs. Apply environment changes by recreating the container. An installed release continues to run in all three modes, including without Internet access. A source installation uses `npm start` to enable the launcher.

### First upgrade or a new runtime

Versions before 0.3.0 need a one-time rebuild. A release that changes the launcher protocol, production dependencies, Node or Codex runtime can also require a rebuild. In either case keep the **same Compose project and named volume**.

1. Back up the entire private `promptport-data` volume, including hidden files. Stop the service for a consistent full-volume copy. Protect this backup like a password.
2. In Portainer, pull the latest Git reference and redeploy the existing stack with rebuilding enabled. For a local checkout, pull the new source and run `docker compose up -d --build`. Avoid volume-removing commands.
3. Check the running version and the signed-in profile. After upgrading from 0.1.x, check **API keys → Edit**. Existing keys keep their previous permissions. To use Responses, grant Responses write access. Choose **All** only if the app should have every supported endpoint.

### Recovery

If the trial fails, PromptPort restores the previous server and database before reopening traffic. If power is lost during the trial, the next launch repeats recovery. Check **Settings → Server updates** for the result. The local snapshot covers the gateway database only. Keep separate full-volume backups for provider credentials, hardware failure and manual rollback.

For a manual rollback across a migration, restore the matching image **and** pre-upgrade volume while stopped. Older builds do not understand profile bindings or the new permissions. Secondary profiles issue keys in a distinct format that 0.1.8 rejects. Restoring an old backup also restores its sessions and key permissions. Review and revoke any credentials that should no longer work.

If a saved release fails verification during startup, keep the volume intact and rebuild from the same or a newer trusted release. The launcher prefers the bundled version when it is at least as new as the installed app. Never run two gateways against the same data volume.

## Troubleshooting

- **No update button:** check the installed version, the `PP_UPDATES` setting and whether the release needs a new runtime. The install button appears only for a newer compatible signed release.
- **Release check failed:** allow outbound HTTPS to GitHub and its release asset hosts. Check the server clock and CA certificates. If verification fails, leave the current version in place. Never disable TLS or signature checks.

- **The public page says Set up locally:** open the server’s private IP/port from the same network. Do not route the public tunnel to the LAN listener.
- **No OpenAI sign-in code:** check that the current image is deployed and the container can make outbound HTTPS connections to OpenAI. Don’t disable TLS verification. On the official OpenAI page, follow any device-code authorisation prompt.
- **My app can’t see the model:** confirm the app’s *backend* can reach PromptPort; a container’s localhost is not your host. The URL ends in `/v1`; paste a PromptPort app key. Keep provider credentials on the gateway.
- **The model is listed but chat fails:** check that the correct provider is connected, the app key has Chat access and you have allowance remaining. Run **Send test prompt** in PromptPort to isolate the app connection.
- **Clipboard access was blocked:** use the HTTPS dashboard, **Copy** in the app, or select the code manually.
