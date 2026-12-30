import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { previousProfiles } from '../fixtures/previous-profiles.mjs';

export async function checkProviders(browser, output) {
  const original = await previousProfiles(null, false);
  const { g } = original;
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
    await page.evaluate((id) => sessionStorage.setItem('promptport.profile', id), original.entries[0].id);
    await page.fill('#name', 'test');
    await page.fill('#password', 'temporary-password');
    await click('#account button[type=submit]');
    await wait('#status', 'Connected');
    await page.evaluate((id) => sessionStorage.setItem('promptport.profile', id), original.entries[1].id);
    await page.reload();
    await wait('#status', 'Connected');
    assert.equal(await page.inputValue('#profile-choice'), 'main');
    assert.equal(await page.isVisible('#profile-bar'), false);
    assert.equal(await page.locator('#provider-key-form, #new-provider, #provider-key').count(), 0);
    const writes = [];
    page.on('request', (r) => {
      if (r.method() !== 'GET') writes.push(r.url());
    });
    for (const [width, height, scheme] of [
      [1280, 850, 'light'],
      [320, 720, 'dark'],
    ]) {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: scheme });
      await click('#show-providers');
      const marks = page.locator('#provider-list .provider-logo');
      await page.waitForFunction(() =>
        [...document.querySelectorAll('.provider-logo')].every((img) => img.naturalWidth > 0)
      );
      assert.equal(await marks.count(), 3);
      assert.deepEqual(await marks.evaluateAll((list) => list.map((img) => img.getAttribute('src'))), [
        '/chatgpt.svg',
        '/gemini.svg',
        '/claude.svg',
      ]);
      assert.equal(
        await marks.first().evaluate((img) => getComputedStyle(img).filter === 'none'),
        scheme === 'light'
      );
      await check(width === 320 ? 'providers-small' : 'providers');
      for (const [provider, providerHost] of [
        ['gemini', 'aistudio.google.com'],
        ['claude', 'code.claude.com'],
      ]) {
        const selector = '[data-provider=' + provider + ']';
        await wait(selector, 'API keys unavailable');
        await page.locator(selector).focus();
        await page.keyboard.press('Enter');
        const row = '#source-' + provider;
        await wait(row, 'Unavailable');
        assert.equal(await page.evaluate(() => document.activeElement.id), 'source-' + provider);
        const source = await page.locator(row + ' a').getAttribute('href');
        assert.equal(new URL(source).origin, 'https://' + providerHost);
        assert.equal(await page.locator(row + ' :is(button,input,select)').count(), 0);
        assert.equal(await page.locator('iframe, #agent-dialog, #chatbox-host').count(), 0);
        assert.equal(await page.locator('#provider-models .provider-logo').count(), 3);
        await check(provider + '-' + scheme);
        await click('nav a[href="#overview"]');
        await click('#show-providers');
      }
      await page.keyboard.press('Escape');
      await page.locator('#providers-dialog').waitFor({ state: 'hidden' });
      assert.equal(await page.inputValue('#profile-choice'), 'main');
      await wait('#status', 'Connected');
    }
    assert.deepEqual(writes, []);
    await click('nav a[href="#security"]');
    await click('#source-codex button');
    await page.locator('#model-editor #model-picker').waitFor();
    await page.selectOption('#model-picker', 'fixture-luna');
    await page.selectOption('#effort-picker', 'low');
    await check('settings-edit-small');
    await click('#saveModel');
    await wait('#settings-model', 'Fixture Luna');
    await wait('#model-result', 'Default saved');
    await page.setViewportSize({ width: 1280, height: 850 });
    await check('settings-edit');
    await click('nav a[href="#integration"]');
    await page.locator('#integration #models').waitFor();
    assert.equal(await page.inputValue('#model-picker'), 'fixture-luna');
    assert.equal(await page.inputValue('#effort-picker'), 'low');
    await page.selectOption('#model-picker', 'promptport-codex');
    await click('#saveModel');
    await wait('#model-result', 'Default saved');
    await click('nav a[href="#security"]');
    await wait('#settings-model', 'Codex automatic');
    await click('#source-codex button');
    assert.equal(await page.locator('#models:visible').count(), 0);
    await click('nav a[href="#integration"]');
    await page.locator('#integration #models').waitFor();
    assert.equal(await page.locator('#models').count(), 1);
    await wait('#model-provider', 'OpenAI models');
    assert.equal(await page.locator('#models img.provider-logo').getAttribute('src'), '/chatgpt.svg');
    await click('#integration [data-providers]');
    assert.equal(await page.locator('#providers-dialog [data-provider]').count(), 3);
    await click('[data-provider=codex]');
    await wait('#provider-title', 'ChatGPT');
    await click('#test');
    await wait('#device', 'Test passed');
    assert.deepEqual(errors, []);
    console.log(
      'Verified provider icons, Settings model selection, key availability, stale profile recovery and ChatGPT.'
    );
  } finally {
    await context.close();
    await original.close();
  }
  const previous = await previousProfiles(null);
  const old = await browser.newPage({ viewport: { width: 390, height: 821 } });
  old.setDefaultTimeout(7000);
  old.on('pageerror', (e) => errors.push(e.message));
  try {
    await old.goto(previous.g.origin);
    await old.fill('#name', 'test');
    await old.fill('#password', 'temporary-password');
    await old.click('#account button[type=submit]');
    await old.locator('#status', { hasText: 'Connected' }).waitFor();
    const legacy = previous.entries[0];
    await old.selectOption('#profile-choice', legacy.id);
    await old.locator('#provider-title', { hasText: 'Gemini' }).waitFor();
    await old.locator('#status', { hasText: 'Inactive' }).waitFor();
    assert(!(await old.isVisible('#connect')));
    assert(!(await old.isVisible('#test')));
    await old.click('nav a[href="#integration"]');
    assert(!(await old.isVisible('#models')));
    await old.click('nav a[href="#access"]');
    await old.locator('#keys').getByText('Legacy app').waitFor();
    assert(!(await old.isVisible('#open-key')));
    assert(!(await old.getByRole('button', { name: 'Edit Legacy app' }).isVisible()));
    await old.click('nav a[href="#overview"]');
    old.once('dialog', (d) => d.accept());
    await old.click('#disconnect');
    await old.locator('#device', { hasText: 'Saved key removed' }).waitFor();
    await old.click('nav a[href="#access"]');
    old.once('dialog', (d) => d.accept());
    await old.getByRole('button', { name: 'Revoke Legacy app' }).click();
    await old.locator('#keys').getByText('Revoked').waitFor();
    await old.click('nav a[href="#overview"]');
    await old.click('#show-providers');
    await old.click('[data-provider=codex]');
    await old.locator('#status', { hasText: 'Connected' }).waitFor();
    assert.equal(await old.inputValue('#profile-choice'), 'main');
    assert.deepEqual(errors, []);
    console.log('Verified previous profile cleanup and return to ChatGPT.');
  } finally {
    await old.close();
    await previous.close();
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
