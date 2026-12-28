/* global document:readonly */
import assert from 'node:assert/strict';
import console from 'node:console';
import process from 'node:process';
import { setTimeout } from 'node:timers/promises';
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
  for (const width of [390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 850 }, serviceWorkers: 'block', timezoneId: 'UTC' });
    let releaseOld = () => {};
    let releaseFirst = () => {};
    const old = new Promise((resolve) => { releaseOld = resolve; });
    const first = new Promise((resolve) => { releaseFirst = resolve; });
    const checks = [];
    let recoverMalformed = false;
    try {
      await context.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === api.origin && url.pathname.startsWith('/api/')) {
          if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
          if (request.method() !== 'GET') return route.abort();
        } else if (request.method() !== 'GET' || url.origin !== base.origin) return route.abort();
        // Replace only the Vite dev auth module with a synthetic signed-in member.
        if (url.pathname === '/src/auth/AuthContext.tsx') {
          return route.fulfill({ contentType: 'text/javascript', body: `
            const auth = {
              session: { access_token: 'fixture-token' },
              user: { id: 'fixture-user' },
              role: 'member',
              loading: false,
            };
            export const useAuth = () => auth;
            export const AuthProvider = ({ children }) => children;
          ` });
        }
        if (url.pathname === '/api/profile') return route.fulfill({ headers, json: { role: 'member' } });
        if (url.pathname === '/api/bookings') return route.fulfill({ headers, json: { items: [], page: 1, page_size: 20, total: 0, has_more: false } });
        if (url.pathname === '/api/resources') return route.fulfill({ headers, json: { items: [{ id: 'fixture-room', name: 'Fixture Room' }] } });
        if (url.pathname === '/api/resources/fixture-room/availability') {
          const end = url.searchParams.get('end');
          const hour = new Date(end).getUTCHours();
          checks.push(hour);
          const receipt = { resource_id: 'fixture-room', start: url.searchParams.get('start'), end };
          const active = { id: 'fixture-booking', starts_at: receipt.start, ends_at: end, status: 'approved' };
          if (hour === 15) {
            if (!recoverMalformed) return route.fulfill({ headers, json: { ...receipt, bookings: [null] } });
            return route.fulfill({ headers, json: { ...receipt, bookings: [] } });
          }
          if (hour === 16) return route.fulfill({ headers, json: { ...receipt, resource_id: 'other-room', bookings: [] } });
          if (hour === 11) {
            await first;
            return route.fulfill({ headers, json: { ...receipt, bookings: [] } });
          }
          if (hour === 12) return route.fulfill({ headers, status: 503, json: { error: 'fixture outage' } });
          if (hour === 13) {
            await old;
            return route.fulfill({ headers, json: { ...receipt, bookings: [] } }).catch(() => {});
          }
          if (hour === 14) return route.fulfill({ headers, json: { ...receipt, bookings: [active] } });
          return route.fulfill({ headers, json: {} });
        }
        if (url.pathname.startsWith('/api/')) return route.abort();
        return route.continue();
      });
      const page = await context.newPage();
      page.on('pageerror', (error) => console.error(error.message));
      page.setDefaultTimeout(5000);
      await page.goto(new URL('/member/bookings', base).href, { waitUntil: 'domcontentloaded' });
      await page.getByRole('link', { name: 'Create a booking' }).click();
      await page.getByRole('heading', { name: 'Request a booking' }).waitFor();
      await page.locator('select').first().selectOption('fixture-room').catch(async (error) => {
        console.error(await page.locator('body').innerText());
        throw error;
      });
      await page.getByLabel('Starts', { exact: true }).fill('2030-07-01T10:00');
      const ends = page.getByLabel('Ends', { exact: true });
      const clear = page.getByText('No active booking is shown for this range.', { exact: true });
      const unavailable = page.getByText('Availability couldn’t be checked.', { exact: false });
      const busy = page.getByText('Checking availability…', { exact: true });
      await ends.fill('2030-07-01T11:00');
      await busy.waitFor();
      assert.equal(await clear.count(), 0);
      releaseFirst();
      await clear.waitFor();
      await ends.fill('2030-07-01T12:00');
      await unavailable.waitFor();
      assert.equal(await clear.count(), 0);
      assert.equal(await page.getByRole('button', { name: 'Submit request' }).isEnabled(), true);
      await ends.fill('2030-07-01T13:00');
      await busy.waitFor();
      for (let attempt = 0; attempt < 100 && !checks.includes(13); attempt++) await setTimeout(20);
      assert.ok(checks.includes(13));
      await ends.fill('2030-07-01T14:00');
      const conflict = page.getByText('This resource has an active booking in the selected range.', { exact: true });
      await conflict.waitFor();
      releaseOld();
      await page.waitForLoadState('networkidle');
      assert.equal(await clear.count(), 0);
      assert.equal(await conflict.isVisible(), true);
      await ends.fill('2030-07-01T15:00');
      await unavailable.waitFor();
      assert.equal(await conflict.count(), 0);
      const retry = page.getByRole('button', { name: 'Retry availability' });
      await retry.focus();
      recoverMalformed = true;
      await page.keyboard.press('Enter');
      await clear.waitFor();
      assert.equal(await ends.inputValue(), '2030-07-01T15:00');
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('role')), 'status');
      await ends.fill('2030-07-01T16:00');
      await unavailable.waitFor();
      assert.equal(await clear.count(), 0);
      await ends.fill('2030-07-01T09:00');
      assert.equal(await unavailable.count(), 0);
      assert.equal(await clear.count(), 0);
      await page.waitForLoadState('networkidle');
      assert.deepEqual([...new Set(checks)], [11, 12, 13, 14, 15, 16]);
      console.log(`Availability at ${width}px: pending, clear, outage, stale, conflict, malformed rows, same-range retry, wrong resource and reversed range passed`);
    } finally {
      releaseFirst();
      releaseOld();
      await context.close();
    }
  }
} finally {
  await browser.close();
}
