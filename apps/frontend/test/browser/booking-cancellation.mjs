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
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'authorization',
};
const browser = await chromium.launch({
  ...(process.env.RIVERSIDE_CHROMIUM_PATH ? { executablePath: process.env.RIVERSIDE_CHROMIUM_PATH } : {}),
});
try {
  for (const [width, path] of [[390, '/member/bookings'], [1280, '/member/bookings/new']]) {
    const context = await browser.newContext({ viewport: { width, height: 850 }, serviceWorkers: 'block' });
    const booking = { id: 'fixture-booking', starts_at: '2030-07-01T11:00:00Z', ends_at: '2030-07-01T12:00:00Z', status: 'pending', resource: { name: 'Fixture Room' } };
    let requests = 0;
    let release = () => {};
    const delayed = new Promise((resolve) => { release = resolve; });
    try {
      await context.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === api.origin && url.pathname.startsWith('/api/')) {
          if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
          if (request.method() !== 'GET' && !(request.method() === 'POST' && url.pathname === '/api/bookings/fixture-booking/cancel')) {
            return route.abort();
          }
        } else if (request.method() !== 'GET' || url.origin !== base.origin) return route.abort();
        if (url.pathname === '/src/auth/AuthContext.tsx') {
          return route.fulfill({ contentType: 'text/javascript', body: `
            const auth = { session: { access_token: 'fixture-token' }, user: { id: 'fixture-user' }, role: 'member', loading: false };
            export const useAuth = () => auth;
            export const AuthProvider = ({ children }) => children;
          ` });
        }
        if (url.pathname === '/api/resources') return route.fulfill({ headers, json: { items: [{ id: 'room', name: 'Fixture Room' }] } });
        if (url.pathname === '/api/bookings') {
          return route.fulfill({ headers, json: { items: [booking], total: 1, page: 1, page_size: 20, has_more: false } });
        }
        if (url.pathname === '/api/bookings/fixture-booking/cancel') {
          assert.equal(request.headers().authorization, 'Bearer fixture-token');
          requests += 1;
          if (requests === 1) return route.abort('failed');
          if (requests === 2) return route.fulfill({ headers, status: 409, json: { error: 'Only pending bookings can be cancelled' } });
          if (requests === 3) return route.fulfill({ headers, json: {} });
          await delayed;
          booking.status = 'cancelled';
          return route.fulfill({ headers, json: booking });
        }
        return route.continue();
      });
      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', (error) => pageErrors.push(error.message));
      page.setDefaultTimeout(8000);
      await page.goto(new URL(path, base).href, { waitUntil: 'domcontentloaded' });
      const section = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Booking history' }) });
      const button = section.getByRole('button', { name: 'Cancel request' });
      const error = section.getByRole('alert');
      const success = section.getByRole('status').filter({ hasText: 'Booking cancelled.' });

      await button.press('Enter');
      await error.filter({ hasText: 'Unable to confirm cancellation' }).waitFor();
      assert.equal(await button.isEnabled(), true);
      assert.equal(await success.count(), 0);
      await button.press('Enter');
      await error.filter({ hasText: 'Only pending bookings can be cancelled' }).waitFor();
      assert.equal(await button.isEnabled(), true);
      await button.press('Enter');
      await error.filter({ hasText: 'Unable to confirm cancellation' }).waitFor();
      assert.equal(await success.count(), 0, 'Incomplete success response cannot claim cancellation');

      await button.press('Enter');
      const pending = section.getByRole('button', { name: 'Cancelling...' });
      await pending.waitFor();
      assert.equal(await pending.getAttribute('aria-disabled'), 'true');
      await page.keyboard.press('Enter');
      release();
      await success.waitFor();
      await section.getByText('Status: cancelled', { exact: true }).waitFor();
      assert.equal(await error.count(), 0);
      assert.equal(requests, 4, 'Repeated activation must not send another cancellation');
      assert.equal(await button.count(), 0);
      assert.equal(await section.getByRole('heading', { name: 'Booking history' }).evaluate((element) => element === document.activeElement), true);
      assert.deepEqual(pageErrors, []);
      console.log(`Booking cancellation at ${width}px: network failure, server rejection, malformed response, retry, duplicate protection, confirmation and focus passed`);
    } finally {
      release();
      await context.close();
    }
  }
} finally {
  await browser.close();
}
