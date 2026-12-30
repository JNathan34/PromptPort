# Security notes

PromptPort is an early single-admin preview. Keep it on a trusted private network unless you specifically need remote access.

- **Finish LAN setup promptly.** The first local visitor can claim an unconfigured instance. Never forward the LAN setup port to the public internet.
- **If using a remote hostname, use HTTPS** and forward to the separate remote listener. Prefer a private VPN if public access is unnecessary. See [remote setup](docs/install.md#optional-remote-access).
- **Use a unique admin password and consider authenticator verification.** Keep recovery material private; there is no self-service authenticator reset in this preview.
- **Issue a different key for each client.** Grant only the required endpoints. Rotate an exposed key, update the client and revoke unused keys. Keep secrets out of issues and frontend bundles.
- **Use profiles for separate sign-ins under one administrator.** Anyone with an admin session manages all profiles. Treat the entire installation and volume as one trust boundary.
- **Keep provider keys out of clients.** Enter them only on your HTTPS or localhost dashboard. Check the provider’s billing and data retention terms before connecting. A key with billing enabled can incur charges.
- **Validate function requests in the client.** Check the name, arguments and authorisation for each action before executing it. A model-generated call is never proof of permission. Treat attached documents and tool outputs as untrusted data.
- **Treat backups as credentials.** The `promptport-data` volume contains administrator state, usage and provider credentials. Gemini and Claude require the original secret for outbound calls. Each key lives in a private file with mode `0600` on Linux. Anyone who can read the volume or a backup can use those credentials. Protect backups and revoke exposed keys at the provider.
- **Use the signed update channel.** The administrator can install verified stable PromptPort releases. The server contacts GitHub directly without sending app keys, cookies, prompts or provider credentials. Use `PP_UPDATES=manual` or `off` to control checks. Never mount a Docker socket or give the server host administration rights.

## Reporting a vulnerability

Don’t publish credentials, private logs, database files or exploit details in a public issue. Check the repository’s [Security tab](https://github.com/JNathan34/PromptPort/security) for a private reporting option. If it isn’t available, ask the maintainer for a private contact route without disclosing the details publicly.
