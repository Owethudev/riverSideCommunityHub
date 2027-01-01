/* global window:readonly, document:readonly */
import assert from 'node:assert/strict';
import console from 'node:console';
import process from 'node:process';
import { URL } from 'node:url';
import { chromium } from 'playwright';

const base = new URL(process.env.RIVERSIDE_BROWSER_URL ?? 'http://localhost:5173');
const api = new URL(process.env.RIVERSIDE_BROWSER_API_URL ?? base.href);
assert.ok([base, api].every((url) => ['localhost', '127.0.0.1'].includes(url.hostname)), 'Use a local fixture only');
const supabaseModule = `
  export const supabase = { auth: {
    getSession: () => new Promise(() => {}),
    onAuthStateChange: (callback) => {
      window.fixtureAuth = {
        emit: (token, id) => callback(token ? 'SIGNED_IN' : 'SIGNED_OUT', token ? { access_token: token, user: { id } } : null),
      };
      return { data: { subscription: { unsubscribe() {} } } };
    },
  } };
`;
const browser = await chromium.launch({
  ...(process.env.RIVERSIDE_CHROMIUM_PATH ? { executablePath: process.env.RIVERSIDE_CHROMIUM_PATH } : {}),
});
try {
  for (const width of [390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 850 }, serviceWorkers: 'block' });
    let release = () => {};
    const hold = new Promise((resolve) => { release = resolve; });
    let attempts = 0;
    try {
      await context.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === base.origin && url.pathname === '/src/lib/supabase.ts') {
          return route.fulfill({ contentType: 'text/javascript', body: supabaseModule });
        }
        if (url.origin === api.origin && url.pathname === '/api/profile' && request.method() === 'GET') {
          const token = request.headers().authorization;
          if (token === 'Bearer fixture-staff') {
            attempts++;
            if (attempts === 1) {
              await hold;
              return route.fulfill({ json: { role: 'admin' } }).catch(() => {});
            }
            if (attempts === 2) return route.fulfill({ json: { role: 'staff' } });
          }
          if (token === 'Bearer fixture-malformed') return route.fulfill({ json: { role: 'unknown' } });
          if (token === 'Bearer fixture-member') return route.fulfill({ json: { role: 'member', membership_expires_at: '2030-01-01T00:00:00Z' } });
          return route.fulfill({ json: { role: 'staff' } });
        }
        if (url.origin === api.origin && ['/api/events', '/api/notifications'].includes(url.pathname) && request.method() === 'GET') {
          return route.fulfill({ json: { items: [] } });
        }
        if (request.method() !== 'GET' || url.origin !== base.origin || url.pathname.startsWith('/api/')) return route.abort();
        return route.continue();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.clock.install();
      await page.goto(new URL('/staff/dashboard', base).href, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => Boolean(window.fixtureAuth));
      const requestStarted = page.waitForRequest((req) => new URL(req.url()).pathname === '/api/profile');
      // Simulate a session arriving on the protected route without any real login.
      await page.evaluate(() => window.fixtureAuth.emit('fixture-staff', 'staff'));
      await requestStarted;
      await page.getByRole('status').filter({ hasText: 'Loading' }).waitFor();
      await page.clock.fastForward(31_000);
      const roleError = page.getByRole('alert').filter({ hasText: 'Unable to verify your account permissions.' });
      await roleError.waitFor();
      assert.equal(new URL(page.url()).pathname, '/staff/dashboard');
      assert.equal(await page.getByRole('heading', { name: 'Staff dashboard', exact: true }).count(), 0);
      assert.equal(await page.locator('a[href="/staff/members"]').count(), 0);
      await page.getByRole('button', { name: 'Retry account permissions' }).press('Enter');
      await page.getByRole('heading', { name: 'Staff dashboard', exact: true }).waitFor();
      assert.equal(await page.locator('#main-content').evaluate((element) => element === document.activeElement), true);
      assert.equal(attempts, 2);
      assert.equal(await roleError.count(), 0);
      release();
      await page.waitForTimeout(200);
      assert.equal(await page.locator('a[href="/staff/members"]').count(), 0, 'Late admin response must not restore privileges');
      await page.evaluate(() => window.fixtureAuth.emit('fixture-malformed', 'malformed'));
      await roleError.waitFor();
      assert.equal(await page.getByRole('heading', { name: 'Staff dashboard', exact: true }).count(), 0);
      await page.evaluate(() => window.fixtureAuth.emit('fixture-member', 'member'));
      await page.getByRole('heading', { name: 'Member dashboard', exact: true }).waitFor();
      assert.equal(await roleError.count(), 0, 'A previous account error must not survive a session change');
      assert.deepEqual(errors, []);
      console.log(`Account permission deadline, explicit retry, invalid role and session ownership at ${width}px passed`);
    } finally {
      release();
      await context.close();
    }
  }
} finally {
  await browser.close();
}
