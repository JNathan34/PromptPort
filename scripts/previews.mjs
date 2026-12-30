import { chromium } from 'playwright';
import { updateFixture } from '../fixtures/updates.mjs';
import pkg from '../package.json' with { type: 'json' };
import { sampleActivity } from '../fixtures/activity.mjs';
import { join } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';

const directory = process.argv[2];
if (!directory) throw Error('Provide an output directory');
await mkdir(directory, { recursive: true });
const publish = process.argv.includes('--webp');
const browser = await chromium.launch({ args: ['--disable-lcd-text'] });
const g = await updateFixture(null, { PP_UPDATES: 'auto' });
try {
  g.offer(pkg.version);
  await g.setup();
  await sampleActivity(g);
  await g.json('/admin/provider/models', 'PUT', { model: 'promptport-codex', reasoning_effort: 'medium' });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: publish ? 1.5 : 1,
    locale: 'en-GB',
    colorScheme: 'dark',
  });
  page.setDefaultTimeout(6000);
  page.on('pageerror', (err) => console.log(err.message));
  page.on('console', (m) => {
    if (m.type() === 'error') console.log(m.text());
  });
  const cdp = await page.context().newCDPSession(page);
  async function capture(name) {
    await page.mouse.move(0, 0);
    await page.waitForTimeout(280);
    if (publish) {
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'webp', quality: 94 });
      await writeFile(join(directory, name + '.webp'), Buffer.from(data, 'base64'));
    } else await page.screenshot({ path: join(directory, name + '.png') });
  }
  await page.goto(g.origin);
  await page.waitForSelector('#account');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 960, height: 760 });
  await capture('login');
  await page.fill('#name', 'fixture');
  await page.fill('#password', 'demo-only-pass');
  await page.click('#account button[type="submit"]');
  await page.waitForSelector('.trend');
  await page.waitForSelector('#test');
  await page.waitForFunction(() => document.querySelector('#update-status').textContent.includes('up to date'));
  for (const [view, name, width, height, colorScheme] of [
    ['overview', 'overview', 1360, 930, 'dark'],
    ['overview', 'overview-light', 1360, 930, 'light'],
    ['access', 'api-keys', 1290, 700, 'light'],
    ['integration', 'connect', 1300, 900, 'dark'],
    ['security', 'settings', 1230, 900, 'light'],
    ['integration', 'mobile-connect', 390, 804, 'light'],
    ['overview', 'mobile-overview', 390, 804, 'dark'],
    ['access', 'mobile-keys', 390, 844, 'light'],
  ]) {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme });
    await page.click('nav a[href="#' + view + '"]');
    await page.waitForSelector('#' + view);
    await capture(name);
    if (name === 'overview') {
      await page.click('#show-providers');
      await capture('providers');
      await page.click('#providers-close');
    }
    if (name === 'api-keys') {
      await page.click('#open-key');
      await page.fill('#keyname', 'Writing assistant');
      await page.click('input[value=restricted]');
      await page.selectOption('#perm-responses', 'write');
      await capture('permissions');
      await page.keyboard.press('Escape');
    }
  }
} finally {
  await browser.close();
  await g.close();
}
