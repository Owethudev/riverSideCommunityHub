/* global document:readonly */
import assert from 'node:assert/strict';
import console from 'node:console';
import process from 'node:process';
import { URL } from 'node:url';
import { chromium } from 'playwright';

const base = new URL(process.env.RIVERSIDE_BROWSER_URL ?? 'http://localhost:5173');
const proxy = process.env.RIVERSIDE_BROWSER_PROXY;
const browser = await chromium.launch({
  ...(process.env.RIVERSIDE_CHROMIUM_PATH
    ? { executablePath: process.env.RIVERSIDE_CHROMIUM_PATH }
    : {}),
  ...(proxy ? { proxy: { server: proxy } } : {}),
});

try {
  for (const width of [320, 390, 1280]) {
    const page = await browser.newPage({
      viewport: { width, height: 850 },
      ignoreHTTPSErrors: Boolean(proxy),
    });
    try {
      page.setDefaultTimeout(10000);
      await page.route('**/*', (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (request.method() !== 'GET') return route.abort();
        if (['/api/events', '/api/resources'].includes(url.pathname)) {
          return route.fulfill({
            json: { items: [] },
            headers: { 'access-control-allow-origin': base.origin },
          });
        }
        return url.origin === base.origin ? route.continue() : route.abort();
      });

      const loginUrl = new URL('/login', base).href;
      await page.goto(loginUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      const main = page.getByRole('main');
      await main.getByRole('heading', { name: 'Log in', exact: true }).waitFor();
      const skip = page.getByRole('link', { name: 'Skip to main content' });
      const isFocused = (locator) =>
        locator.evaluate((element) => element === document.activeElement);

      const clipPath = () =>
        skip.evaluate((element) => document.defaultView.getComputedStyle(element).clipPath);
      assert.notEqual(await clipPath(), 'none', 'Skip link is hidden before keyboard focus');
      await page.keyboard.press('Tab');
      assert.equal(await clipPath(), 'none', 'Skip link becomes visible on focus');
      assert.ok(await isFocused(skip), 'Skip link should be the first tab stop');
      const box = await skip.boundingBox();
      assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= width);
      await page.keyboard.press('Enter');
      assert.ok(await isFocused(main), 'Activating the link should move focus to main');
      assert.equal(page.url(), loginUrl, 'Skipping should not change the route or add a hash');
      await page.keyboard.press('Tab');
      assert.ok(
        await isFocused(main.getByLabel('Email address', { exact: true })),
        'Next Tab should enter the form',
      );

      if (width < 768) {
        const menu = page.getByRole('button', { name: 'Menu', exact: true });
        await menu.press('Enter');
        await skip.focus();
        await page.keyboard.press('Enter');
        assert.equal(await menu.getAttribute('aria-expanded'), 'false');
        assert.ok(await isFocused(main), 'Focus remains in main when the open menu closes');
      }

      console.log(`Skip to main content passed at ${width}px`);
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
