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
const authModule = `
  const auth = { session: { access_token: 'fixture-token' }, user: { id: 'fixture-user' }, role: 'member', loading: false };
  export const useAuth = () => auth;
  export const AuthProvider = ({ children }) => children;
`;
const browser = await chromium.launch({
  ...(process.env.RIVERSIDE_CHROMIUM_PATH ? { executablePath: process.env.RIVERSIDE_CHROMIUM_PATH } : {}),
});
try {
  for (const width of [390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 850 }, serviceWorkers: 'block' });
    let release = () => {};
    const delayedNotifications = new Promise((resolve) => { release = resolve; });
    let profileCalls = 0;
    let notificationCalls = 0;
    let membershipReady = false;
    let notificationPhase = 'initial';
    try {
      await context.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.pathname === '/src/auth/AuthContext.tsx' && url.origin === base.origin) {
          return route.fulfill({ contentType: 'text/javascript', body: authModule });
        }
        if (url.origin === api.origin && ['/api/profile', '/api/notifications'].includes(url.pathname)) {
          if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
          if (request.method() !== 'GET') return route.abort();
          assert.equal(request.headers().authorization, 'Bearer fixture-token');
          if (url.pathname === '/api/profile') {
            profileCalls += 1;
            if (!membershipReady) return route.fulfill({ status: 503, headers, json: { error: 'Fixture profile failure' } }).catch(() => {});
            return route.fulfill({ headers, json: { membership_expires_at: new Date(Date.now() + 5 * 86400000).toISOString() } });
          }
          notificationCalls += 1;
          if (notificationPhase === 'initial') {
            await delayedNotifications;
            return route.fulfill({ headers, json: { items: [{ id: 'fixture-notification', title: 'Booking update', message: 'Your request is ready.' }] } }).catch(() => {});
          }
          if (notificationPhase === 'error') return route.fulfill({ status: 503, headers, json: { error: 'Fixture notifications failure' } }).catch(() => {});
          if (notificationPhase === 'malformed') return route.fulfill({ headers, json: {} });
          if (notificationPhase === 'null-row') return route.fulfill({ headers, json: { items: [null] } });
          if (notificationPhase === 'invalid-row') return route.fulfill({ headers, json: { items: [{ id: 'fixture-notification', title: 'Booking update', message: {} }] } });
          if (notificationPhase === 'duplicate-row') return route.fulfill({ headers, json: { items: [{ id: 'fixture-notification', title: 'Booking update', message: 'First copy' }, { id: 'fixture-notification', title: 'Booking update', message: 'Second copy' }] } });
          return route.fulfill({ headers, json: { items: [] } });
        }
        if (request.method() !== 'GET' || url.origin !== base.origin || url.pathname.startsWith('/api/')) return route.abort();
        return route.continue();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(10_000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(new URL('/member/dashboard', base).href, { waitUntil: 'domcontentloaded' });
      const heading = page.getByRole('heading', { name: 'Member dashboard', exact: true });
      const section = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Notifications', exact: true }) });
      const notificationHeading = section.getByRole('heading', { name: 'Notifications', exact: true });
      const empty = section.locator('.state--empty').filter({ hasText: 'You have no notifications.' });
      await notificationHeading.waitFor();
      assert.equal(await empty.count(), 0, 'Pending notifications must not appear empty');
      await page.getByRole('alert').filter({ hasText: 'Unable to load membership details.' }).waitFor();
      assert.equal(await empty.count(), 0);
      release();
      await section.getByText('Booking update', { exact: true }).waitFor();
      const membershipRetry = page.getByRole('button', { name: 'Retry membership details' });
      const beforeProfileRetry = profileCalls;
      const initialNotificationCalls = notificationCalls;
      membershipReady = true;
      await membershipRetry.press('Enter');
      await page.getByRole('alert').filter({ hasText: 'Your membership expires in' }).waitFor();
      assert.equal(await heading.evaluate((element) => element === document.activeElement), true);
      assert.equal(await section.getByText('Booking update', { exact: true }).count(), 1);
      assert.equal(notificationCalls, initialNotificationCalls, 'Retry only the failed membership request');
      assert.equal(profileCalls, beforeProfileRetry + 1);

      notificationPhase = 'error';
      await page.reload();
      await page.getByRole('alert').filter({ hasText: 'Your membership expires in' }).waitFor();
      const notificationError = section.getByRole('alert').filter({ hasText: 'Unable to load notifications.' });
      await notificationError.waitFor();
      assert.equal(await empty.count(), 0, 'Failed notifications must not appear empty');
      const retry = section.getByRole('button', { name: 'Try again', exact: true });
      const beforeNotificationRetry = notificationCalls;
      const profileAfterReload = profileCalls;
      notificationPhase = 'malformed';
      await retry.press('Enter');
      await notificationError.waitFor();
      assert.equal(await empty.count(), 0, 'Incomplete successful responses must not appear empty');
      for (const phase of ['null-row', 'invalid-row', 'duplicate-row']) {
        notificationPhase = phase;
        const response = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/notifications');
        await retry.press('Enter');
        await response;
        await notificationError.waitFor();
        assert.equal(await empty.count(), 0, 'Invalid notification rows must not appear empty');
        assert.equal(await section.getByText('Booking update', { exact: true }).count(), 0, 'Invalid notification rows must not render');
      }
      notificationPhase = 'empty';
      await retry.press('Enter');
      await empty.waitFor();
      assert.equal(await notificationHeading.evaluate((element) => element === document.activeElement), true);
      assert.equal(await page.getByRole('alert').filter({ hasText: 'Your membership expires in' }).count(), 1);
      assert.equal(profileCalls, profileAfterReload, 'Retry only the failed notifications request');
      assert.equal(notificationCalls, beforeNotificationRetry + 5);
      assert.deepEqual(errors, []);
      console.log(`Member dashboard at ${width}px: independent errors, loading, retry, malformed response and confirmed empty state passed`);
    } finally {
      release();
      await context.close();
    }
  }
} finally {
  await browser.close();
}
