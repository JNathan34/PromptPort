import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { gateway, providerFixture } from '../fixtures/gateway.mjs';

export async function checkProviders(browser, output) {
  const g = await gateway(null, providerFixture);
  const context = await browser.newContext({ viewport: { width: 1280, height: 850 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.setDefaultTimeout(7500);
  const click = (selector) => page.locator(selector).click();
  const wait = (selector, hasText) => page.locator(selector).filter({ hasText }).waitFor();
  async function check(name) {
    assert(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          [...document.querySelectorAll('dialog[open]')].every((d) => d.scrollWidth <= d.clientWidth + 1)
      )
    );
    if (output) await page.screenshot({ path: join(output, name + '.png') });
    if (browser.browserType().name() === 'chromium') {
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      assert.deepEqual(
        results.violations.map((v) => [v.id, v.nodes[0].target]),
        []
      );
    }
  }
  try {
    await page.goto(g.origin);
    await page.fill('#name', 'test');
    await page.fill('#password', 'temporary-password');
    await click('#account button[type=submit]');
    await wait('#status', 'Connected');
    await click('#show-providers');
    await check('providers');
    for (const [provider, label, prefix] of [
      ['gemini', 'Gemini', 'AQ.'],
      ['claude', 'Claude', 'sk-ant-api03-'],
    ]) {
      if (provider === 'claude') {
        await page.setViewportSize({ width: 320, height: 720 });
        await page.emulateMedia({ colorScheme: 'dark' });
        await click('#show-providers');
        await check('providers-small');
      }
      await click('[data-provider=' + provider + ']');
      await wait('#connect-title', 'Connect ' + label);
      await check(provider + '-setup');
      const fake = prefix + 'disposable-fixture-secret';
      await page.fill('#provider-key', fake + 'denied');
      await click('#connect-save');
      assert.equal(await page.isChecked('#billing-confirm'), false);
      await page.check('#billing-confirm');
      await click('#connect-save');
      await wait('#connect-error', 'denied');
      assert.equal(await page.inputValue('#provider-key'), '');
      await page.fill('#provider-key', fake);
      await click('#connect-save');
      await wait('#status', 'Connected');
      await wait('#provider-title', label);
      await click('#test');
      await wait('#device', 'Test passed');
      await check(provider + '-overview');
      await click('nav a[href="#integration"]');
      await wait('#model-provider', label);
      await wait('#model-id', provider);
      assert.equal(await page.isVisible('#effort-picker'), false);
      await check(provider + '-connect');
      await click('nav a[href="#access"]');
      await wait('#app-key-help', label);
      await click('#open-key');
      await page.fill('#keyname', 'Test client');
      await click('#key-save');
      const token = await page.locator('#newSecret code').innerText();
      assert(token.startsWith('pp_v3_') && !token.includes(fake));
      await click('#close-key');
      const result = await g.json(
        '/v1/responses',
        'POST',
        { model: 'promptport-' + provider, input: 'hi' },
        token
      );
      assert.equal(result.output[0].content[0].text, label + ' ✓');
      await click('nav a[href="#overview"]');
      await page.reload();
      await wait('#provider-title', label);
      await wait('#status', 'Connected');
      assert(!(await page.content()).includes(fake));
      assert(await page.evaluate((s) => !JSON.stringify([localStorage, sessionStorage]).includes(s), fake));
      page.once('dialog', (d) => d.accept());
      await click('#disconnect');
      await wait('#status', 'Not connected');
      assert.equal((await g.call('/v1/models', 'GET', null, token)).status, 503);
    }
    await page.selectOption('#profile-choice', 'main');
    await wait('#provider-title', 'ChatGPT');
    await wait('#status', 'Connected');
    assert.equal(await page.innerText('#activeKeys'), '0');
    assert.deepEqual(errors, []);
    console.log(
      'Gemini and Claude setup, quota confirmation, key isolation, test replies and disconnect passed with fixtures.'
    );
  } finally {
    await context.close();
    await g.close();
  }
}

if (import.meta.main) {
  const browser = await chromium.launch();
  try {
    await checkProviders(browser, process.argv[2]);
  } finally {
    await browser.close();
  }
}
