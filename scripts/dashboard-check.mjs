import assert from 'node:assert/strict';
import { chromium, firefox, webkit } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { gateway } from '../fixtures/gateway.mjs';
import { sampleActivity } from '../fixtures/activity.mjs';
import { checkUpdates } from './update-check.mjs';
import { checkBrowserApi } from './browser-api-check.mjs';
import { checkProviders } from './provider-check.mjs';

const browserName = process.argv[2] || 'chromium';
const browser = await { chromium, firefox, webkit }[browserName].launch();
const g = await gateway();
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: 'en-GB',
    colorScheme: 'light',
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.setDefaultTimeout(7500);
  // Keep copy tests inside the test page and off the system clipboard.
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (v) => {
          window.fixtureCopy = v;
        },
      },
    })
  );
  const click = (selector) => page.locator(selector).click();
  const text = (selector) => page.locator(selector).innerText();
  const visible = (selector) => page.locator(selector).waitFor({ state: 'visible' });
  async function tab(name) {
    await click('nav a[href="#' + name + '"]');
    await visible('#' + name + ' h1');
    assert.equal(await page.locator('nav a[aria-current]').getAttribute('href'), '#' + name);
  }
  async function scan(name) {
    if (browserName !== 'chromium') return;
    const result = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    const violations = result.violations.map(
      (x) =>
        x.id +
        ' ' +
        x.nodes
          .slice(0, 3)
          .map((n) => n.target + ' ' + n.failureSummary)
          .join('; ')
    );
    if (violations.length) errors.push(name + ' ' + violations.join(' | '));
  }
  async function fit() {
    const overflow = await page.evaluate(() => {
      const width = document.documentElement.clientWidth;
      const off = [
        ...document.querySelectorAll(
          '.view:not([hidden]) :is(button,select,input:not([type=radio]),a,h1,h2,code,td,th),nav a,dialog[open]'
        ),
      ]
        .filter((el) => el.clientWidth > 0 && el.getBoundingClientRect().right > width + 1)
        .map((el) => el.id || el.tagName);
      return document.documentElement.scrollWidth > width + 1 ? ['document', ...off] : off;
    });
    assert.deepEqual(
      overflow,
      [],
      page.url() + ' at ' + page.viewportSize().width + 'px overflows: ' + overflow
    );
  }
  const credentials = async () => {
    await page.fill('#name', 'fixture');
    await page.fill('#password', 'demo-only-pass');
    await click('#account button[type="submit"]');
    await visible('#test');
  };
  await page.goto(g.origin);
  await visible('#account');
  await click('#reveal-password');
  assert.equal(await page.locator('#password').getAttribute('type'), 'text');
  await click('#reveal-password');
  assert.equal(await page.locator('#password').getAttribute('type'), 'password');
  await scan('setup');
  await fit();
  await credentials();
  await visible('#next-step');
  await visible('.no-activity');
  await scan('first login');
  await tab('access');
  await click('#open-key');
  await page.fill('#keyname', 'Example');
  await click('input[value=restricted]');
  await click('#key-save');
  assert.match(await text('#key-error'), /Allow at least/);
  await page.selectOption('#perm-responses', 'write');
  await scan('restricted key');
  await click('#key-save');
  await visible('#newSecret code');
  await click('#newSecret button');
  await page.waitForFunction(() => window.fixtureCopy?.startsWith('pp_'));
  const first = await text('#newSecret code');
  assert.equal(first, await page.evaluate(() => window.fixtureCopy));
  await click('#close-key');
  assert.equal(await page.locator('#newSecret code').count(), 0);
  assert.match(await text('#keys'), /Responses/);
  await click('#keys button[aria-label^="Edit"]');
  await page.fill('#keyname', 'Renamed');
  await click('#key-save');
  await visible('#keys button[aria-label="Edit Renamed"]');
  await click('#keys button[aria-label^="Edit"]');
  page.once('dialog', (d) => d.accept());
  await click('#rotate-key');
  await visible('#newSecret code');
  assert.notEqual(first, await text('#newSecret code'));
  await click('#close-key');
  await click('#keys button[aria-label^="Edit"]');
  page.once('dialog', (d) => d.accept());
  await click('#revoke-key');
  await visible('#keys-empty');
  await page.selectOption('#key-filter', 'revoked');
  assert.match(await text('#keys'), /Revoked/);
  await click('#logout');
  await visible('#account');
  console.log('Setup, new key, restricted permissions, copy, rename, rotate, revoke and logout passed.');
  // Seed through a separate fixture instance for the activity and chart checks.
  const seeded = await gateway();
  try {
    await seeded.setup();
    await sampleActivity(seeded);
    await page.goto(seeded.origin);
    await credentials();
    await visible('.chart-control');
    await click('#toggle-rail');
    assert.equal(await page.locator('#toggle-rail').getAttribute('aria-expanded'), 'false');
    await fit();
    await scan('compact sidebar');
    await click('#toggle-rail');
    await click('#quick-theme');
    assert.equal(await page.getAttribute('html', 'data-colour'), 'dark');
    await click('#quick-theme');
    assert.equal(await page.getAttribute('html', 'data-colour'), 'light');
    for (const width of [1440, 1024, 961, 820, 776, 768, 560, 390, 375, 320]) {
      await page.setViewportSize({ width, height: 800 });
      for (const name of ['overview', 'access', 'integration', 'security']) {
        await tab(name);
        await fit();
        if ([1440, 375].includes(width)) await scan(name + ' ' + width);
      }
      if (width === 560) await page.selectOption('#theme-picker', 'dark');
    }
    await page.reload();
    await visible('#theme-picker');
    assert.equal(await page.getAttribute('html', 'data-colour'), 'dark');
    await tab('overview');
    await page.selectOption('#period', '30');
    await click('#tokens-chart');
    await visible('.trend');
    await page.selectOption('#period', '7');
    const dayBefore = await text('.selection');
    await page.press('.chart-control', 'ArrowLeft');
    assert.notEqual(dayBefore, await text('.selection'));
    await page.selectOption('#period', '30');
    await click('#chart-type');
    assert.equal(await page.locator('.bar-slot').count(), 30);
    const before = await text('.selection');
    await page.press('.chart-control', 'ArrowLeft');
    assert.notEqual(before, await text('.selection'));
    await fit();
    await click('#test');
    await page.waitForFunction(() => document.querySelector('#device').textContent.includes('passed'));
    await tab('integration');
    await page.selectOption('#model-picker', 'fixture-luna');
    await page.selectOption('#effort-picker', 'low');
    await click('#testModel');
    await page.waitForFunction(() =>
      document.querySelector('#model-result').textContent.includes('returned a reply')
    );
    await click('#saveModel');
    await page.waitForFunction(() => document.querySelector('#model-result').textContent.includes('saved'));
    await page.selectOption('#example-api', 'responses');
    assert.equal(JSON.parse(await text('#example-json')).reasoning.effort, 'low');
    for (const lang of ['JavaScript', 'cURL', 'Python']) {
      await page.selectOption('#example-lang', lang);
      await click('#copyExample');
      await page.waitForFunction(
        () => window.fixtureCopy === document.querySelector('#example-json').textContent
      );
      assert.match(await text('#example-json'), /PROMPTPORT_KEY/);
      await fit();
    }
    await tab('access');
    await page.fill('#key-search', 'notebook');
    assert.equal(await page.locator('#keys tr').count(), 1);
    await click('#keys button[aria-label^="View usage"]');
    await visible('.usage-days');
    await fit();
    await page.selectOption('#usage-range', '7');
    await page.waitForFunction(() => document.querySelectorAll('.usage-days tbody tr').length === 7);
    await scan('usage');
    const download = page.waitForEvent('download');
    await click('#export-usage');
    const csv = await (await download).createReadStream();
    let data = '';
    for await (const chunk of csv) data += chunk;
    assert.equal(data.trim().split('\n').length, 8);
    await click('#close-usage');
    await click('#open-key');
    await click('input[value=restricted]');
    await fit();
    await scan('mobile key');
    await page.keyboard.press('Escape');
    await page.locator('#key-dialog').waitFor({ state: 'hidden' });
    await tab('security');
    await click('#mfa');
    await visible('#mfaCode');
    await fit();
    await page.fill('#new-profile', 'Studio');
    await click('#add-profile button');
    await visible('#next-step');
    await fit();
    assert.equal(await text('#activeKeys'), '0');
    await tab('security');
    await page.fill('#profile-name-input', 'Renamed studio');
    await page.getByRole('button', { name: 'Rename', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#profile-result').textContent.includes('renamed'));
    await scan('profiles');
    page.once('dialog', (d) => d.accept());
    await click('#remove-profile');
    await page.locator('#profile-bar').waitFor({ state: 'hidden' });
    await tab('overview');
    await visible('.chart-control');
    assert.equal(await text('#activeKeys'), '4');
    console.log(
      '10 widths, 4 views, themes, chart, model tests, examples, CSV, key search and MFA form passed.'
    );
  } finally {
    await seeded.close();
  }
  assert.deepEqual(errors, []);
  await checkBrowserApi(browser);
  await checkProviders(browser);
  await checkUpdates(browser);
  console.log(browserName + ' passed' + (browserName === 'chromium' ? ' with axe accessibility checks.' : '.'));
} finally {
  await browser.close();
  await g.close();
}
