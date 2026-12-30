import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { agentFixtures } from '../fixtures/agents.mjs';
import { previousProfiles } from '../fixtures/previous-profiles.mjs';

export async function checkProviders(browser, output) {
  const agents = await agentFixtures();
  const original = await previousProfiles(null, false, agents.settings);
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
        ['gemini', 'antigravity.google'],
        ['claude', 'code.claude.com'],
      ]) {
        const selector = '[data-provider=' + provider + ']';
        await wait(selector, 'Chat here');
        await page.locator(selector).focus();
        await page.keyboard.press('Enter');
        await wait('#agent-dialog', provider === 'gemini' ? 'Connect with Google' : 'Open Claude Code');
        await click('.agent-why summary');
        const source = await page.locator('.agent-why a').getAttribute('href');
        assert.equal(new URL(source).origin, 'https://' + providerHost);
        assert.equal(await page.locator('#agent-dialog input:not([type=checkbox])').count(), 0);
        await check(provider + '-' + scheme);
        await click('#agent-close');
        await click('#show-providers');
      }
      await page.keyboard.press('Escape');
      await page.locator('#providers-dialog').waitFor({ state: 'hidden' });
      assert.equal(await page.inputValue('#profile-choice'), 'main');
      await wait('#status', 'Connected');
    }
    assert(writes.every((url) => /\/agents\/(gemini|claude)\/(status|close)$/.test(url)));
    await page.setViewportSize({ width: 1280, height: 850 });
    await click('#show-providers');
    await click('[data-provider=gemini]');
    await page.getByRole('button', { name: 'Connect with Google' }).click();
    await page.locator('#agent-code').waitFor();
    assert.match(await page.locator('.agent-qr').getAttribute('src'), /^data:image\/png;base64,/);
    assert.match(
      await page.locator('#agent-body > .btn').getAttribute('href'),
      /^https:\/\/accounts.google.com/
    );
    await page.fill('#agent-code', 'wrong');
    await click('.agent-login button[type=submit]');
    await wait('#agent-error', 'Invalid test code');
    assert.equal(await page.inputValue('#agent-code'), '');
    await page.getByRole('button', { name: 'Get a new link' }).click();
    await page.fill('#agent-code', 'fixture-success');
    await click('.agent-login button[type=submit]');
    await wait('.agent-window', '78% left');
    assert.equal(await page.locator('#agent-code').count(), 0);
    await page.getByRole('button', { name: 'Chat with Gemini' }).click();
    for (const [n, message] of ['Hello', '<b>Hi</b>'].entries()) {
      await page.fill('.agent-composer textarea', message);
      await click('.agent-composer button[type=submit]');
      await wait('.agent-answer', 'Reply ' + (n + 1) + ' to ' + message);
    }
    assert.equal(await page.locator('.agent-answer b').count(), 0);
    await page.fill('.agent-composer textarea', 'slow');
    await click('.agent-composer button[type=submit]');
    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    await wait('.agent-answer', 'Stopped');
    await page.setViewportSize({ width: 320, height: 720 });
    await check('gemini-chat-small');
    await page.getByRole('button', { name: 'New chat' }).click();
    await wait('.agent-log', 'Ask Gemini');
    await click('#agent-close');
    await click('#show-providers');
    await click('[data-provider=gemini]');
    await wait('.agent-window', '78% left');
    page.once('dialog', (d) => d.accept());
    await page.locator('#agent-dialog').getByRole('button', { name: 'Sign out' }).click();
    await wait('#agent-body', 'Connect with Google');
    await click('#agent-close');
    await page.setViewportSize({ width: 1280, height: 850 });
    await click('#show-providers');
    await click('[data-provider=claude]');
    const launch = page.getByRole('button', { name: 'Open Claude Code' });
    await launch.waitFor();
    assert(await launch.isDisabled());
    await click('.agent-consent input');
    await launch.click();
    const frame = page.frameLocator('#agent-dialog iframe');
    await frame.locator('.xterm-rows').filter({ hasText: 'Welcome to Claude Code' }).waitFor();
    await frame.locator('.xterm-screen').click();
    await page.keyboard.type('abc');
    await frame.locator('.xterm-rows').filter({ hasText: 'Received input' }).waitFor();
    await page.setViewportSize({ width: 320, height: 720 });
    await click('.agent-terminal button:first-child');
    assert(agents.events.includes('terminal input'));
    await click('#agent-close');
    await page.setViewportSize({ width: 1280, height: 850 });
    console.log(
      'Verified simulated Google sign-in, allowance, chat, stop, sign-out and native terminal transport.'
    );
    await click('nav a[href="#integration"]');
    await wait('#model-provider', 'OpenAI models');
    assert.equal(await page.locator('#models img.provider-logo').getAttribute('src'), '/chatgpt.svg');
    await click('#integration [data-providers]');
    assert.equal(await page.locator('.provider-reason:visible').count(), 0);
    await click('[data-provider=codex]');
    await wait('#provider-title', 'ChatGPT');
    await click('#test');
    await wait('#device', 'Test passed');
    assert.deepEqual(errors, []);
    console.log(
      'Verified three local logos, keyboard explanations, no provider-key setup, stale selection recovery and working ChatGPT.'
    );
  } finally {
    await context.close();
    await original.close();
    await agents.close();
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
