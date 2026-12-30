# Security notes

PromptPort is an early single-admin preview. Keep it on a trusted private network unless you specifically need remote access.

- **Finish LAN setup promptly.** The first local visitor can claim an unconfigured instance. Never forward the LAN setup port to the public internet.
- **If using a remote hostname, use HTTPS** and forward to the separate remote listener. Prefer a private VPN if public access is unnecessary. See [remote setup](docs/install.md#optional-remote-access).
- **Use a unique admin password and consider authenticator verification.** Keep recovery material private; there is no self-service authenticator reset in this preview.
- **Issue a different key for each client.** Grant only the required endpoints. Rotate an exposed key, update the client and revoke unused keys. Keep secrets out of issues and frontend bundles.
- **Use profiles for separate sign-ins under one administrator.** Anyone with an admin session manages all profiles. Treat the entire installation and volume as one trust boundary.
- **Sign in on official provider pages.** Never enter a provider password in PromptPort. For Gemini, only paste the one-time code or callback link from the Google flow you just opened. Keep the link and QR code private. Claude Code handles its own sign-in within its native terminal.
- **Keep the dashboard personal.** Anyone with administrator access can use the connected accounts and control an interactive terminal. Do not share admin sessions, expose agent sockets, log request bodies or mount host files in the agent containers. Sign out of each provider before transferring or retiring a server. A closed window can leave the account signed in.
- **Protect the agent volumes.** Google and Claude Code may store credentials, conversations and logs in their own volumes. The app’s database snapshot excludes them. Treat the entire server and any backups as sensitive.
- **Validate function requests in the client.** Check the name, arguments and authorisation for each action before executing it. A model-generated call is never proof of permission. Treat attached documents and tool outputs as untrusted data.
- **Treat backups as credentials.** The `promptport-data` volume contains administrator state, usage and provider credentials. An upgrade from 0.4.0 can retain unused provider key files. [Remove saved keys](docs/clients.md#upgrading-from-040) and revoke them with their issuer. Earlier backups may still contain them. Protect backups and revoke exposed keys at the provider.
- **Use the signed update channel.** The administrator can install verified stable PromptPort releases. The server contacts GitHub directly without sending app keys, cookies, prompts or provider credentials. Use `PP_UPDATES=manual` or `off` to control checks. Never mount a Docker socket or give the server host administration rights.

## Reporting a vulnerability

Don’t publish credentials, private logs, database files or exploit details in a public issue. Check the repository’s [Security tab](https://github.com/JNathan34/PromptPort/security) for a private reporting option. If it isn’t available, ask the maintainer for a private contact route without disclosing the details publicly.
