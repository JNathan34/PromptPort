import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { join } from 'node:path';
import { updateFixture } from '../fixtures/updates.mjs';
import pkg from '../package.json' with { type: 'json' };

export async function checkUpdates(browser, output) {
  const g = await updateFixture(null, { PP_UPDATES: 'auto' });
  const [major, minor, patch] = pkg.version.split('.').map(Number);
  const target = [major, minor, patch + 1].join('.');
  const broken = [major, minor, patch + 2].join('.');
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-GB' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.setDefaultTimeout(25000);
    const wait = (selector, text) => page.locator(selector).filter({ hasText: text }).waitFor();
    async function scan() {
      if (browser.browserType().name() === 'chromium') {
        const result = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        assert.deepEqual(
          result.violations.map((v) => [v.id, v.nodes[0].target, v.nodes[0].failureSummary]),
          []
        );
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    g.offer(target);
    await page.goto(g.origin + '/#security');
    await page.fill('#name', 'fixture');
    await page.fill('#password', 'demo-only-pass');
    await page.click('#account button[type="submit"]');
    await wait('#install-update', target);
    await wait('#update-detail', 'Signature verified');
    assert.ok(await page.isVisible('#update-dot'));
    await scan();
    if (output) await page.screenshot({ path: join(output, 'available.png') });
    await page.setViewportSize({ width: 320, height: 780 });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForFunction(() => document.documentElement.dataset.colour === 'dark');
    await scan();
    if (output) await page.screenshot({ path: join(output, 'mobile.png') });
    await page.click('#install-update');
    await wait('#installed-version', target);
    await wait('#update-status', 'up to date');
    await wait('#update-detail', 'Successfully installed');
    assert.equal(new URL(page.url()).hash, '#security');
    assert.equal(await page.isVisible('#update-dot'), false);
    assert.equal(await page.isVisible('#install-update'), false);
    await scan();

    g.offer(broken, { 'server.mjs': 'process.exit(1);' });
    await page.click('#check-updates');
    await wait('#install-update', broken);
    await page.click('#install-update');
    await wait('#update-detail', 'restored');
    await wait('#installed-version', target);
    await scan();
    await page.click('nav a[href="#overview"]');
    await page.locator('#test').waitFor();
    assert.deepEqual(errors, []);
    await context.close();
    console.log(
      'Verified dashboard discovery, mobile installation, reconnect, preserved login and automatic rollback.'
    );
  } finally {
    await g.close();
  }
}

if (import.meta.main) {
  const browser = await chromium.launch();
  try {
    await checkUpdates(browser, process.argv[2]);
  } finally {
    await browser.close();
  }
}
