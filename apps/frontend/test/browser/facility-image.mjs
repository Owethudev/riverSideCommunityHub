/* global document:readonly */
import assert from 'node:assert/strict';
import console from 'node:console';
import process from 'node:process';
import { URL } from 'node:url';
import { chromium } from 'playwright';

const base = new URL(process.env.RIVERSIDE_BROWSER_URL ?? 'http://localhost:5173');
const browser = await chromium.launch({
  ...(process.env.RIVERSIDE_CHROMIUM_PATH
    ? { executablePath: process.env.RIVERSIDE_CHROMIUM_PATH }
    : {}),
  ...(process.env.RIVERSIDE_BROWSER_PROXY
    ? { proxy: { server: process.env.RIVERSIDE_BROWSER_PROXY } }
    : {}),
});
const facilities = ['Riverside Meeting Room', 'Community Hall'].map((name, index) => ({
  id: String(index + 1),
  name,
  kind: 'Room',
  capacity: 24,
  description: 'Fixture facility',
  approval_required: false,
}));

try {
  for (const width of [390, 1280]) {
    const context = await browser.newContext({
      viewport: { width, height: 850 },
      ignoreHTTPSErrors: Boolean(process.env.RIVERSIDE_BROWSER_PROXY),
    });
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(6000);
      await page.route('**/*', async (route) => {
        const req = route.request();
        const target = new URL(req.url());
        if (req.method() !== 'GET') return route.abort();
        if (target.pathname === '/api/resources') {
          return route.fulfill({
            json: { items: facilities },
            headers: { 'access-control-allow-origin': base.origin },
          });
        }
        return target.origin === base.origin ? route.continue() : route.abort();
      });
      const photoRequests = [];
      page.on('request', (req) => {
        if (new URL(req.url()).pathname.startsWith('/images/')) photoRequests.push(new URL(req.url()).pathname);
      });
      await page.goto(new URL('/facilities', base).href);
      const first = page.getByRole('button', { name: 'View image of Riverside Meeting Room', exact: true });
      const second = page.getByRole('button', { name: 'View image of Community Hall', exact: true });
      await first.waitFor();
      assert.deepEqual(photoRequests, [], 'Photos should not load until opened');
      assert.equal(await first.innerText(), 'View image', 'Visible text stays unchanged');
      assert.equal(await page.getByRole('button', { name: 'View image', exact: true }).count(), 0);
      const dialog = page.getByRole('dialog', { name: 'Riverside Meeting Room image' });
      await first.focus();
      await first.press('Enter');
      await dialog.waitFor({ state: 'visible' });
      await page.keyboard.press('Escape');
      assert.equal(await dialog.isVisible(), false, 'Escape should dismiss the image');
      assert.equal(await first.evaluate((el) => el === document.activeElement), true);

      await first.click();
      const close = dialog.getByRole('button', { name: 'Close', exact: true });
      await close.waitFor();
      assert.equal(await close.evaluate((el) => el === document.activeElement), true);
      await page.keyboard.press('Tab');
      assert.equal(
        await page.evaluate(() => document.activeElement === document.body ||
          Boolean(document.activeElement?.closest('dialog[open]'))),
        true,
        'Tab must not move focus into the page behind the modal',
      );
      const poster = dialog.getByRole('img', { name: 'Riverside Meeting Room' });
      assert.equal(await poster.getAttribute('src'), '/images/meetingRoom.jpg');
      await page.waitForFunction(() => document.querySelector('dialog[open] img')?.naturalWidth > 0);
      assert.equal(new URL(await poster.evaluate((el) => el.currentSrc)).pathname, '/images/meetingRoom.webp');
      assert.deepEqual([...new Set(photoRequests)], ['/images/meetingRoom.webp']);
      const box = await dialog.boundingBox();
      assert.ok(box && box.x >= 0 && box.x + box.width <= width, 'Dialog fits the viewport');
      await close.click();
      await dialog.waitFor({ state: 'hidden' });
      assert.equal(await first.evaluate((el) => el === document.activeElement), true);

      await second.click();
      const otherDialog = page.getByRole('dialog', { name: 'Community Hall image' });
      const otherPoster = otherDialog.getByRole('img', { name: 'Community Hall' });
      await otherPoster.waitFor();
      await page.waitForFunction(() => document.querySelector('dialog[open] img')?.naturalWidth > 0);
      assert.equal(new URL(await otherPoster.evaluate((el) => el.currentSrc)).pathname, '/images/communityHall.webp');
      await otherDialog.getByRole('button', { name: 'Close', exact: true }).click();
      await otherDialog.waitFor({ state: 'hidden' });
      assert.equal(await second.evaluate((el) => el === document.activeElement), true);
      console.log(`Facilities image keyboard and pointer regression passed at ${width}px`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
