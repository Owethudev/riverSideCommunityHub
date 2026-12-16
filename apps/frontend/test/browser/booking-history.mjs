/* global document:readonly */
import assert from 'node:assert/strict';
import console from 'node:console';
import process from 'node:process';
import { URL } from 'node:url';
import { chromium } from 'playwright';

const base = new URL(process.env.RIVERSIDE_BROWSER_URL ?? 'http://localhost:5173');
const api = new URL(process.env.RIVERSIDE_BROWSER_API_URL ?? base.href);
assert.ok([base, api].every((url) => ['localhost', '127.0.0.1'].includes(url.hostname)), 'Use a local fixture only');
const headers = {
  'access-control-allow-origin': base.origin,
  'access-control-allow-methods': 'GET, OPTIONS',
  'access-control-allow-headers': 'authorization',
};
const browser = await chromium.launch({
  ...(process.env.RIVERSIDE_CHROMIUM_PATH ? { executablePath: process.env.RIVERSIDE_CHROMIUM_PATH } : {}),
});
try {
  for (const [width, path, items] of [
    [390, '/member/bookings', []],
    [1280, '/member/bookings/new', [{
      id: 'fixture-booking', starts_at: '2030-07-01T11:00:00Z', ends_at: '2030-07-01T12:00:00Z',
      status: 'pending', resource: { name: 'Fixture Room' },
    }]],
  ]) {
    const context = await browser.newContext({ viewport: { width, height: 850 }, serviceWorkers: 'block' });
    let releaseFirst = () => {};
    let releaseRetry = () => {};
    const initial = new Promise((resolve) => { releaseFirst = resolve; });
    const retry = new Promise((resolve) => { releaseRetry = resolve; });
    let retryRequested = false;
    let retryReads = 0;
    try {
      await context.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === api.origin && url.pathname.startsWith('/api/')) {
          if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
          if (request.method() !== 'GET') return route.abort();
        } else if (request.method() !== 'GET' || url.origin !== base.origin) return route.abort();
        if (url.pathname === '/src/auth/AuthContext.tsx') {
          return route.fulfill({ contentType: 'text/javascript', body: `
            const auth = { session: { access_token: 'fixture-token' }, user: { id: 'fixture-user' }, role: 'member', loading: false };
            export const useAuth = () => auth;
            export const AuthProvider = ({ children }) => children;
          ` });
        }
        if (url.pathname === '/api/resources') {
          return route.fulfill({ headers, json: { items: [{ id: 'room', name: 'Fixture Room' }] } });
        }
        if (url.pathname === '/api/bookings') {
          assert.equal(request.headers().authorization, 'Bearer fixture-token');
          if (!retryRequested) {
            await initial;
            return route.fulfill({ headers, status: 503, json: { error: 'Booking service fixture unavailable' } });
          }
          retryReads += 1;
          await retry;
          return route.fulfill({ headers, json: { items, total: items.length, page_size: 20, has_more: false } });
        }
        return route.continue();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      await page.goto(new URL(path, base).href, { waitUntil: 'domcontentloaded' });
      const section = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Booking history' }) });
      const heading = section.getByRole('heading', { name: 'Booking history' });
      const loading = section.getByRole('status').filter({ hasText: 'Loading...' });
      const empty = section.locator('.state--empty').filter({ hasText: 'You have no bookings.' });
      await heading.waitFor();
      assert.equal(await empty.count(), 0, 'Pending history cannot claim an empty list');
      await loading.waitFor();
      releaseFirst();
      await section.getByRole('alert').filter({ hasText: 'Booking service fixture unavailable' }).waitFor();
      assert.equal(await empty.count(), 0, 'An unavailable list cannot claim an empty list');
      retryRequested = true;
      await section.getByRole('button', { name: 'Try again' }).press('Enter');
      await loading.waitFor();
      assert.equal(await heading.evaluate((element) => element === document.activeElement), true);
      releaseRetry();
      if (items.length) {
        await section.getByRole('heading', { name: 'Fixture Room' }).waitFor();
        await section.getByRole('button', { name: 'Cancel request' }).waitFor();
        await page.getByRole('combobox', { name: 'Resource' }).getByRole('option', { name: 'Fixture Room' }).waitFor({ state: 'attached' });
      } else {
        await empty.waitFor();
      }
      assert.equal(await section.getByRole('alert').count(), 0);
      assert.equal(retryReads, 1);
      console.log(`Booking history at ${width}px: pending, failure, keyboard retry and recovery passed`);
    } finally {
      releaseFirst();
      releaseRetry();
      await context.close();
    }
  }
} finally {
  await browser.close();
}
