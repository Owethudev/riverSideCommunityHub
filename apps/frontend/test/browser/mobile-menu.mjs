/* global document:readonly, window:readonly */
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
      page.setDefaultTimeout(15000);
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
      const isFocused = (locator) =>
        locator.evaluate((element) => element === document.activeElement);
      const main = page.getByRole('main');
      if (width < 768) {
        await page.locator('main:focus').waitFor();
        assert.ok(await isFocused(main), 'Moving to a page should move focus out of the closed menu');
        await toggle.press('Enter');
        await facilities.press('Enter');
        await page.locator('main:focus').waitFor();
        assert.ok(await isFocused(main), 'Selecting the current page also closes the menu and focuses main');
        await toggle.press('Enter');
        await nav.getByRole('link', { name: 'Log in', exact: true }).press('Enter');
        await main.getByRole('heading', { name: 'Log in', exact: true }).waitFor();
        await page.locator('main:focus').waitFor();
        assert.ok(await isFocused(main), 'Entering the login page should focus main');
        await page.keyboard.press('Tab');
        assert.ok(await isFocused(main.getByLabel('Email address', { exact: true })), 'Next Tab should enter the login form');
        await toggle.press('Enter');
        await facilities.focus();
        await page.goBack();
        await main.getByRole('heading', { name: 'Facilities and equipment' }).waitFor();
        await facilities.waitFor({ state: 'hidden' });
        assert.equal(await toggle.getAttribute('aria-expanded'), 'false', 'Back closes an open mobile menu');
        assert.ok(await isFocused(main), 'Focus moves from the dismissed menu into the previous page');

        await toggle.press('Enter');
        await page.goForward();
        await main.getByRole('heading', { name: 'Log in', exact: true }).waitFor();
        await facilities.waitFor({ state: 'hidden' });
        assert.equal(await toggle.getAttribute('aria-expanded'), 'false', 'Forward closes an open mobile menu');
        assert.ok(await isFocused(toggle), 'History navigation does not move focus from the visible toggle');
      } else {
        assert.ok(await isFocused(facilities), 'Desktop focus stays on the visible navigation link');
      }
      // Resizing must not strand keyboard focus on a now-hidden control.
      if (width === 1280) {
        await facilities.focus();
        await page.setViewportSize({ width: 390, height: 850 });
        await page.waitForFunction(() => document.activeElement === document.querySelector('button[aria-controls="main-navigation"]'));
        assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
        await toggle.press('Enter');
        await facilities.focus();
        await page.setViewportSize({ width: 1280, height: 850 });
        await page.locator('button[aria-controls="main-navigation"][aria-expanded="false"]').waitFor({ state: 'attached' });
        assert.ok(await isFocused(facilities), 'A sidebar link remains focused when it stays visible');
        await page.setViewportSize({ width: 390, height: 850 });
        await page.waitForFunction(() => document.activeElement === document.querySelector('button[aria-controls="main-navigation"]'));
        await page.setViewportSize({ width: 1280, height: 850 });
        await page.waitForFunction(() => document.activeElement === document.querySelector('#main-navigation a'));
        const accountLogin = page.getByRole('navigation', { name: 'Account navigation' }).getByRole('link', { name: 'Log in' });
        await accountLogin.focus();
        await page.setViewportSize({ width: 390, height: 850 });
        await page.waitForFunction(() => document.activeElement === document.querySelector('button[aria-controls="main-navigation"]'));
        await main.focus();
        await page.setViewportSize({ width: 1280, height: 850 });
        await page.waitForFunction(() => !window.matchMedia('(max-width: 767px)').matches);
        // Let the browser deliver the desktop media-query change before starting
        // the next independent breakpoint scenario; the CSS query alone can
        // update before the change event is delivered.
        await page.evaluate(() => new Promise((resolve) => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve))));
        assert.ok(await isFocused(main), 'Visible content focus is preserved on resize');
        await facilities.focus();
        await page.setViewportSize({ width: 767, height: 850 });
        await page.waitForFunction(() => document.activeElement === document.querySelector('button[aria-controls="main-navigation"]'));
        await toggle.press('Enter');
        await page.setViewportSize({ width: 768, height: 850 });
        await page.waitForFunction(() => document.activeElement === document.querySelector('#main-navigation a'));
        assert.equal(await toggle.getAttribute('aria-expanded'), 'false', 'Resizing an open menu resets its disclosure state');
        console.log('Responsive navigation focus regression passed');
      }
      console.log(`Navigation regression passed at ${width}px`);
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
