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
  for (const width of [390, 1280]) {
    const page = await browser.newPage({
      viewport: { width, height: 850 },
      ignoreHTTPSErrors: Boolean(proxy),
    });
    try {
      page.setDefaultTimeout(6000);
      await page.route('**/*', (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (request.method() !== 'GET') return route.abort();
        if (['/api/events', '/api/resources'].includes(url.pathname)) {
          return route.fulfill({ json: { items: [] }, headers: { 'access-control-allow-origin': base.origin } });
        }
        return url.origin === base.origin ? route.continue() : route.abort();
      });
      await page.goto(base.href, { waitUntil: 'domcontentloaded', timeout: 30000 });
      const nav = page.getByRole('complementary', { name: 'Main navigation' });
      const toggle = page.locator('button[aria-controls="main-navigation"]');
      const facilities = nav.getByRole('link', { name: 'Facilities' });
      await page.getByRole('heading', { name: 'Welcome to Riverside Community Hub' }).waitFor();
      if (width < 768) {
        assert.equal(await nav.isVisible(), false);
        await toggle.press('Enter');
        await facilities.focus();
        assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
        await facilities.press('Escape');
        assert.equal(await toggle.getAttribute('aria-expanded'), 'false', 'Escape should collapse the mobile menu');
        assert.equal(await nav.isVisible(), false);
        assert.equal(await toggle.evaluate((el) => el === document.activeElement), true, 'Focus should return to Menu');
        await toggle.press('Enter');
        await toggle.press('Escape');
        assert.equal(await nav.isVisible(), false, 'Escape also closes from the toggle');
        await toggle.click();
      } else {
        assert.equal(await toggle.isVisible(), false);
        await facilities.press('Escape');
        assert.equal(await nav.isVisible(), true, 'Desktop navigation stays visible');
      }
      await facilities.press('Enter');
      await page.getByRole('heading', { name: 'Facilities and equipment' }).waitFor();
      await page.getByText('No resources are currently available.').waitFor();
      assert.equal(new URL(page.url()).pathname, '/facilities');
      assert.equal(await nav.isVisible(), width >= 768, 'Mobile navigation closes after following a link');
      console.log(`Navigation regression passed at ${width}px`);
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
