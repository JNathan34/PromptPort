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

Tests use a mock Codex process and a temporary database. No ChatGPT sign-in is needed. For changes to client compatibility, cover both ordinary and streaming requests. Keep local environment files and databases out of commits.

## Dashboard verification

Install the Playwright browsers once, then run the checks you need.

```sh
npx playwright install chromium firefox webkit
npm run test:ui
npm run test:ui -- firefox
npm run test:ui -- webkit
```

The checks use temporary, loopback-only gateways. They exercise account setup, theme preferences, chart controls, key lifecycle, CSV exports, model tests, example generation and profile switching. Chromium also runs automated accessibility checks. Inspect the layout visually with `node scripts/previews.mjs <output-directory>`. The screenshots use synthetic data.
