import { chromium } from 'playwright';
import { gateway } from '../fixtures/gateway.mjs';
import { sampleActivity } from '../fixtures/activity.mjs';
import { join } from 'node:path';
import { mkdir } from 'node:fs/promises';

const directory = process.argv[2];
if (!directory) throw Error('Provide an output directory');
await mkdir(directory, { recursive: true });
const browser = await chromium.launch();
const g = await gateway();
try {
  await g.setup();
  await sampleActivity(g);
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    locale: 'en-GB',
    colorScheme: 'dark',
  });
  page.setDefaultTimeout(6000);
  page.on('pageerror', (err) => console.log(err.message));
  page.on('console', (m) => {
    if (m.type() === 'error') console.log(m.text());
  });
  await page.goto(g.origin);
  await page.fill('#name', 'fixture');
  await page.fill('#password', 'demo-only-pass');
  await page.click('#account button');
  await page.waitForSelector('.bar-slot');
  await page.waitForSelector('#test');
  for (const [view, name, width, colorScheme] of [
    ['overview', 'overview', 1440, 'dark'],
    ['overview', 'overview-light', 1280, 'light'],
    ['access', 'api-keys', 1350, 'light'],
    ['integration', 'connect', 1240, 'dark'],
    ['integration', 'mobile-connect', 390, 'light'],
    ['overview', 'mobile-overview', 375, 'dark'],
    ['access', 'mobile-keys', 320, 'light'],
    ['security', 'settings', 820, 'light'],
  ]) {
    await page.setViewportSize({ width, height: width < 600 ? 820 : 900 });
    await page.emulateMedia({ colorScheme });
    await page.click('nav a[href="#' + view + '"]');
    await page.waitForSelector('#' + view);
    await page.mouse.move(0, 0);
    await page.waitForTimeout(220);
    await page.screenshot({ path: join(directory, name + '.png'), fullPage: true });
  }
} finally {
  await browser.close();
  await g.close();
}
