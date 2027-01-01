/* global document:readonly */
import assert from 'node:assert/strict';
import console from 'node:console';
import process from 'node:process';
import { URL } from 'node:url';
import { chromium } from 'playwright';

const base = new URL(process.env.RIVERSIDE_BROWSER_URL ?? 'http://localhost:5173');
const api = new URL(process.env.RIVERSIDE_BROWSER_API_URL ?? base.href);
assert.ok([base, api].every((url) => ['localhost', '127.0.0.1'].includes(url.hostname)), 'Use local fixtures only');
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
    const pending = new Promise((resolve) => { release = resolve; });
    const requests = { profile: 0, notifications: 0 };
    let recovered = false;
    try {
      await context.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === base.origin && url.pathname === '/src/auth/AuthContext.tsx') return route.fulfill({ contentType: 'text/javascript', body: authModule });
        if (url.origin === api.origin && ['/api/profile', '/api/notifications'].includes(url.pathname)) {
          if (request.method() !== 'GET') return route.abort();
          assert.equal(request.headers().authorization, 'Bearer fixture-token');
          const kind = url.pathname.split('/').pop();
          requests[kind]++;
          if (!recovered) {
            await pending;
            return route.fulfill({ json: kind === 'profile' ? { membership_expires_at: '2030-01-01T00:00:00Z' } : { items: [{ id: 'old', title: 'Obsolete notification', message: 'Old response' }] } }).catch(() => {});
          }
          return route.fulfill({ json: kind === 'profile' ? { membership_expires_at: new Date(Date.now() + 3 * 86400000).toISOString() } : { items: [{ id: 'new', title: 'Current notification', message: 'Fresh response' }] } }).catch(() => {});
        }
        if (request.method() !== 'GET' || url.origin !== base.origin || url.pathname.startsWith('/api/')) return route.abort();
        return route.continue();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.clock.install();
      const profileStarted = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/profile');
      const notificationsStarted = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/notifications');
      await page.goto(new URL('/member/dashboard', base).href, { waitUntil: 'domcontentloaded' });
      await Promise.all([profileStarted, notificationsStarted]);
      const heading = page.getByRole('heading', { name: 'Member dashboard', exact: true });
      const section = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Notifications', exact: true }) });
      const membershipError = page.getByRole('alert').filter({ hasText: 'Unable to load membership details.' });
      const notificationError = section.getByRole('alert').filter({ hasText: 'Unable to load notifications.' });
      await heading.waitFor();
      await page.clock.fastForward(31_000);
      await membershipError.waitFor();
      await notificationError.waitFor();
      assert.equal(await section.getByText('You have no notifications.').count(), 0);
      recovered = true;
      const before = { ...requests };
      await page.getByRole('button', { name: 'Retry membership details' }).press('Enter');
      await page.getByRole('alert').filter({ hasText: 'Your membership expires in' }).waitFor();
      assert.equal(await heading.evaluate((element) => element === document.activeElement), true);
      assert.equal(requests.notifications, before.notifications, 'Retry membership without reloading notifications');
      await section.getByRole('button', { name: 'Try again' }).press('Enter');
      await section.getByText('Current notification', { exact: true }).waitFor();
      assert.equal(requests.profile, before.profile + 1, 'Retry notifications without reloading membership');
      assert.equal(requests.notifications, before.notifications + 1);
      release();
      await page.clock.runFor(100);
      assert.equal(await section.getByText('Obsolete notification', { exact: true }).count(), 0);
      assert.equal(await section.getByText('Current notification', { exact: true }).count(), 1);
      assert.equal(await page.getByRole('alert').filter({ hasText: 'Your membership expires in 3 days.' }).count(), 1);
      assert.deepEqual(errors, []);
      console.log(`Member dashboard deadlines at ${width}px: stalled requests recover independently, late response discarded`);
    } finally {
      release();
      await context.close();
    }
  }
} finally {
  await browser.close();
}
