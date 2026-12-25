# Security notes

PromptPort is an early single-admin preview. Keep it on a trusted private network unless you specifically need remote access.

- **Finish LAN setup promptly.** The first local visitor can claim an unconfigured instance. Never forward the LAN setup port to the public internet.
- **If using a remote hostname, use HTTPS** and forward to the separate remote listener. Prefer a private VPN if public access is unnecessary. See [remote setup](docs/install.md#optional-remote-access).
- **Use a unique admin password and consider authenticator verification.** Keep recovery material private; there is no self-service authenticator reset in this preview.
- **Issue a different key for each client.** Give it only the permissions needed, and revoke unused or exposed keys. Do not paste a key into a public issue or frontend bundle.
- **Treat backups as credentials.** The `promptport-data` volume contains administrator state, usage and the Codex login. Restrict access to it and its backups.

## Reporting a vulnerability

Don’t publish credentials, private logs, database files or exploit details in a public issue. Check the repository’s [Security tab](https://github.com/JNathan34/PromptPort/security) for a private reporting option. If it isn’t available, ask the maintainer for a private contact route without disclosing the details publicly.
