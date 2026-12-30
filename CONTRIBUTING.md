# Contributing

Bug reports and focused pull requests are welcome. Check [the changelog](CHANGELOG.md) before reporting an issue.

## Reproduce a bug

Include the PromptPort version or commit, installation method, browser or API client, steps to reproduce, and the expected and actual result. Mention whether it happens on the LAN or through a reverse proxy. Use redacted screenshots and sample data. **Never include** an app key, device code, auth cookie, provider credentials, personal prompts, or a copy of the data volume.

## Test a change

Use Node.js 24:

```sh
npm ci
npm ci --ignore-scripts --prefix agents/terminal
npm test
```

Tests use a temporary database, a mock Codex process, simulated agent services on private sockets and disposable profiles from the previous version. No real accounts or API credits are required. For changes to client compatibility, cover both ordinary and streaming requests. Keep local environment files and databases out of commits.

## Dashboard verification

The second install above supplies local terminal assets for browser tests. Install the Playwright browsers once, then run the checks you need.

```sh
npx playwright install chromium firefox webkit
npm run test:ui
npm run test:ui -- firefox
npm run test:ui -- webkit
```

The checks use temporary, loopback-only gateways. They exercise account setup, theme preferences, chart controls, key lifecycle, CSV exports, model tests, example generation, provider availability, inactive profile cleanup, key isolation and profile switching. Chromium also runs automated accessibility checks. Inspect the layout visually with `node scripts/previews.mjs <output-directory>`. The screenshots use synthetic data. Regenerate the README images with `node scripts/previews.mjs docs/images --webp`. The preview server uses a temporary signing identity and simulated Codex account.

## Publish a stable release

The update tests sign disposable packages with temporary keys and exercise a real process restart and rollback. They need no release credentials or live GitHub access. Run the backend and dashboard tests before publication.

1. Update `package.json`, both root version fields in `package-lock.json`, the Compose image tag and the changelog. Increment `runtime` in `update-package.mjs` if a release requires a new launcher, Node or Codex runtime. Changes to locked production dependencies already require a rebuild.
2. Commit the reviewed source. From a clean checkout on the signing workstation, run `./scripts/sign-release.ps1 -Summary "Short plain-text summary" -Destination "/path/to/promptport-update.json"` with a new output path outside the repository. The script signs the committed files and verifies the result. Only run this script from trusted source.
3. Push the release commit and a matching `vX.Y.Z` tag. Create a draft GitHub Release for that tag, attach **promptport-update.json**, and publish as the latest stable release. A push to the branch alone does not distribute an update.
4. Verify the published asset in a disposable instance and confirm a restart keeps the new version. Keep the private signing material off GitHub, Docker and application servers. The Windows helper reads a current-user protected key under `%LOCALAPPDATA%\PromptPort`. Maintain a separate protected recovery copy. Losing the signing identity requires a trusted runtime rebuild for existing servers.
