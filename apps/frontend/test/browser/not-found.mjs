/* global document:readonly */
import assert from 'node:assert/strict';
import console from 'node:console';
import process from 'node:process';
import { URL } from 'node:url';
import { chromium } from 'playwright';

const base = new URL(process.env.RIVERSIDE_BROWSER_URL ?? 'http://localhost:5173');
const proxy = process.env.RIVERSIDE_BROWSER_PROXY;
const missingPath = '/missing-community-page';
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
      page.setDefaultTimeout(12000);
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

      await page.goto(new URL(missingPath, base).href, {
        waitUntil: 'domcontentloaded',
        timeout: 30000,
      });
      const home = page.getByRole('heading', { name: 'Welcome to Riverside Community Hub' });
      const missing = page.getByRole('heading', { name: 'Page not found', exact: true });
      await missing.waitFor();
      assert.equal(new URL(page.url()).pathname, missingPath);
      assert.equal(await missing.evaluate((element) => element === document.activeElement), true);
      assert.match(await page.title(), /^Page not found/);

      await page.keyboard.press('Tab');
      const returnHome = page.getByRole('link', { name: 'Back to home', exact: true });
      assert.equal(await returnHome.evaluate((element) => element === document.activeElement), true);
      await page.keyboard.press('Enter');
      await home.waitFor();
      assert.equal(new URL(page.url()).pathname, '/');
      assert.equal(await page.title(), 'Home | Riverside Community Hub');
      await page.goBack({ waitUntil: 'domcontentloaded' });
      await missing.waitFor();
      assert.equal(new URL(page.url()).pathname, missingPath);

      assert.equal(await page.title(), 'Page not found | Riverside Community Hub');
      await page.goForward({ waitUntil: 'domcontentloaded' });
      await home.waitFor();
      assert.equal(await page.title(), 'Home | Riverside Community Hub');
      await page.goBack({ waitUntil: 'domcontentloaded' });
      await missing.waitFor();

      const browse = page.getByRole('link', { name: 'Browse facilities', exact: true });
      await browse.press('Enter');
      await page.getByRole('heading', { name: 'Facilities and equipment' }).waitFor();
      assert.equal(new URL(page.url()).pathname, '/facilities');
      assert.equal(await page.title(), 'Facilities and equipment | Riverside Community Hub');
      await page.goto(new URL('/donation-drive', base).href);
      await page.getByRole('heading', { name: 'Donation Drive', exact: true }).waitFor();
      assert.equal(await page.title(), 'Donation Drive | Riverside Community Hub');
      await page.goto(new URL('/member/profile', base).href);
      await page.getByRole('heading', { name: 'Log in', exact: true }).waitFor();
      assert.equal(new URL(page.url()).pathname, '/login', 'Registered routes retain the auth gate');
      assert.equal(await page.title(), 'Log in | Riverside Community Hub');
      const menu = page.getByRole('button', { name: 'Menu', exact: true });
      if (await menu.isVisible()) await menu.click();
      const signUp = page.getByRole('link', { name: 'Sign up', exact: true }).filter({ visible: true }).first();
      await signUp.click();
      await page.getByRole('heading', { name: 'Create an account', exact: true }).waitFor();
      assert.equal(await page.title(), 'Create an account | Riverside Community Hub');
      console.log(`Page titles and missing-page recovery passed at ${width}px`);
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
