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
  kind: 'room',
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
      let failWebp = false;
      let failJpeg = false;
      const failedPhotos = [];
      let photoGate = null;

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
        if (target.origin === base.origin && target.pathname.startsWith('/images/')) {
          if (photoGate) await photoGate;
          if ((failWebp && target.pathname.endsWith('.webp')) ||
              (failJpeg && target.pathname.endsWith('.jpg'))) {
            failedPhotos.push(target.pathname);
            return route.fulfill({ status: 503, headers: { 'cache-control': 'no-store' } });
          }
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

      // A new document prevents a previously loaded photo satisfying this test from cache.
      failWebp = true;
      await page.reload();
      let releasePhoto = () => {};
      photoGate = new Promise((resolve) => { releasePhoto = resolve; });
      await first.click();
      await dialog.waitFor({ state: 'visible' });
      try {
        await dialog.getByRole('status').filter({ hasText: 'Loading...' }).waitFor();
        assert.equal(await dialog.getByRole('button', { name: 'Close', exact: true }).evaluate((el) => el === document.activeElement), true);
        assert.equal(await dialog.getByRole('img').count(), 0, 'Loading image must not show broken alt text');
      } finally {
        photoGate = null;
        releasePhoto();
      }
      await page.waitForFunction(() => {
        const img = document.querySelector('dialog[open] img');
        return img?.naturalWidth > 0 && img.currentSrc.endsWith('/images/meetingRoom.jpg');
      });
      assert.deepEqual(failedPhotos, ['/images/meetingRoom.webp']);
      await dialog.getByRole('status').waitFor({ state: 'hidden' });
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      assert.equal(await first.evaluate((el) => el === document.activeElement), true);
      console.log(`Facilities image fallback regression passed at ${width}px`);

      failJpeg = true;
      failedPhotos.length = 0;
      await second.click();
      await otherDialog.waitFor({ state: 'visible' });
      const failure = otherDialog.getByRole('alert');
      const retry = otherDialog.getByRole('button', { name: 'Try again', exact: true });
      await failure.filter({ hasText: 'Could not load this image.' }).waitFor();
      assert.deepEqual(failedPhotos, ['/images/communityHall.webp', '/images/communityHall.jpg']);
      assert.equal(await otherDialog.locator('img').count(), 0, 'Do not leave a broken image');
      assert.equal(await retry.isVisible(), true);
      // Repeated failure must stay recoverable, not start a background request loop.
      const secondJpegFailure = page.waitForResponse((response) =>
        new URL(response.url()).pathname === '/images/communityHall.jpg' && response.status() === 503,
      );
      await retry.press('Enter');
      await secondJpegFailure;
      await failure.waitFor();
      assert.deepEqual(failedPhotos, [
        '/images/communityHall.webp', '/images/communityHall.jpg',
        '/images/communityHall.webp', '/images/communityHall.jpg',
      ]);
      failWebp = false;
      failJpeg = false;
      await retry.press('Enter');
      await page.waitForFunction(() => {
        const img = document.querySelector('dialog[open] img');
        return img?.naturalWidth > 0 && img.currentSrc.endsWith('/images/communityHall.webp');
      });
      await otherDialog.getByRole('status').waitFor({ state: 'hidden' });
      assert.equal(await failure.count(), 0);
      assert.equal(await otherDialog.getByRole('button', { name: 'Close', exact: true }).evaluate((el) => el === document.activeElement), true);
      await page.keyboard.press('Escape');
      await otherDialog.waitFor({ state: 'hidden' });
      assert.equal(await second.evaluate((el) => el === document.activeElement), true);
      console.log(`Facilities image error and keyboard retry regression passed at ${width}px`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
