# Contributing

Bug reports and focused pull requests are welcome. Check [the changelog](CHANGELOG.md) before reporting an issue.

## Reproduce a bug

Include the PromptPort version or commit, installation method, browser or API client, steps to reproduce, and the expected and actual result. Mention whether it happens on the LAN or through a reverse proxy. Use redacted screenshots and sample data. **Never include** an app key, device code, auth cookie, OpenAI credentials, personal prompts, or a copy of the data volume.

## Test a change

Use Node.js 24:

```sh
npm ci
npm test
```

Tests use a mock Codex process and a temporary database. No ChatGPT sign-in is needed. For dashboard changes, also check a narrow touch viewport and a desktop viewport. For changes to client compatibility, describe how you tested both ordinary and streaming chat requests. Keep local environment files and databases out of commits.
