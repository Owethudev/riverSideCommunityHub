/* global window:readonly, document:readonly */
import assert from 'node:assert/strict';
import console from 'node:console';
import process from 'node:process';
import { URL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';

const base = new URL(process.env.RIVERSIDE_BROWSER_URL ?? 'http://localhost:5173');
const api = new URL(process.env.RIVERSIDE_BROWSER_API_URL ?? base.href);
assert.ok([base, api].every((url) => ['localhost', '127.0.0.1'].includes(url.hostname)), 'Use a local fixture only');
const supabaseModule = `
  const listeners = new Set();
  let resolveStartup;
  const startup = new Promise((resolve) => { resolveStartup = resolve; });
  export const supabase = { auth: {
    getSession: () => startup,
    onAuthStateChange: (callback) => {
      listeners.add(callback);
      window.fixtureAuth = {
        finishStartup: () => resolveStartup({ data: { session: null }, error: null }),
        emit: (token, id) => {
          const session = token ? { access_token: token, user: { id } } : null;
          for (const listener of listeners) listener(session ? 'SIGNED_IN' : 'SIGNED_OUT', session);
        },
      };
      return { data: { subscription: { unsubscribe() { listeners.delete(callback); } } } };
    },
  } };
`;
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};
const waitForRequest = (pending) => Promise.race([pending.promise, delay(5000, undefined, { ref: false }).then(() => { throw new Error('Expected profile request did not start'); })]);
const browser = await chromium.launch({
  ...(process.env.RIVERSIDE_CHROMIUM_PATH ? { executablePath: process.env.RIVERSIDE_CHROMIUM_PATH } : {}),
});
try {
  for (const width of [390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 850 }, serviceWorkers: 'block' });
    const oldStarted = deferred();
    const oldRelease = deferred();
    const memberStarted = deferred();
    const memberRelease = deferred();
    const logoutStarted = deferred();
    const logoutRelease = deferred();
    const resourceRelease = deferred();
    try {
      await context.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === base.origin && url.pathname === '/src/lib/supabase.ts') {
          return route.fulfill({ contentType: 'text/javascript', body: supabaseModule });
        }
        if (url.origin === api.origin && url.pathname === '/api/profile' && request.method() === 'GET') {
          const token = request.headers().authorization;
          if (token === 'Bearer fixture-old') {
            oldStarted.resolve();
            await oldRelease.promise;
            return route.fulfill({ json: { role: 'admin' } }).catch(() => {});
          }
          if (token === 'Bearer fixture-member') {
            memberStarted.resolve();
            await memberRelease.promise;
            return route.fulfill({ json: { role: 'member', membership_expires_at: '2027-07-01T00:00:00Z' } }).catch(() => {});
          }
          if (token === 'Bearer fixture-logout') {
            logoutStarted.resolve();
            await logoutRelease.promise;
            return route.fulfill({ json: { role: 'admin' } }).catch(() => {});
          }
          if (token === 'Bearer fixture-refresh') return route.fulfill({ json: { role: 'member' } });
          assert.equal(token, 'Bearer fixture-admin');
          return route.fulfill({ json: { role: 'admin' } });
        }
        if (url.origin === api.origin && url.pathname === '/api/resources' && request.method() === 'GET') {
          if (request.headers().authorization === 'Bearer fixture-refresh') await resourceRelease.promise;
          return route.fulfill({ json: { items: [{ id: 'meeting', name: 'Riverside Meeting Room', kind: 'room', capacity: 24, description: 'Fixture facility', approval_required: false }] } });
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
      await page.goto(new URL('/staff/dashboard', base).href, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => Boolean(window.fixtureAuth));
      const staff = page.getByRole('heading', { name: 'Staff dashboard', exact: true });
      const member = page.getByRole('heading', { name: 'Member dashboard', exact: true });
      const login = page.getByRole('heading', { name: 'Log in', exact: true });
      const privilegedLink = page.locator('a[href="/staff/members"]');
      await page.getByRole('status').filter({ hasText: 'Loading' }).waitFor();
      assert.equal(await login.count(), 0, 'Pending startup must not redirect a returning user to login');
      await page.evaluate(() => window.fixtureAuth.emit('fixture-admin', 'admin'));
      await staff.waitFor();
      assert.equal(await privilegedLink.count(), 1);
      await page.evaluate(() => window.fixtureAuth.finishStartup());
      // Allow the deliberately late startup response to settle and commit.
      await page.waitForTimeout(200);
      assert.equal(await staff.count(), 1, 'Late startup response must not replace a newer signed-in session');
      await page.evaluate(() => window.fixtureAuth.emit('fixture-old', 'admin'));
      await waitForRequest(oldStarted);
      await page.evaluate(() => window.fixtureAuth.emit('fixture-member', 'member'));
      await waitForRequest(memberStarted);
      assert.equal(await privilegedLink.count(), 0, 'Previous privileged navigation must not survive an account change');
      assert.equal(await staff.count(), 0, 'Privileged page must wait for the current role');
      memberRelease.resolve();
      await member.waitFor();
      oldRelease.resolve();
      await page.waitForTimeout(200);
      assert.equal(await privilegedLink.count(), 0, 'A slower previous role must not restore admin links');
      await page.evaluate(() => window.fixtureAuth.emit('fixture-logout', 'admin'));
      await waitForRequest(logoutStarted);
      await page.evaluate(() => window.fixtureAuth.emit(null, null));
      await login.waitFor();
      logoutRelease.resolve();
      await page.waitForTimeout(200);
      assert.equal(await privilegedLink.count(), 0, 'A late role must not restore admin links after logout');
      assert.equal(await login.count(), 1);
      assert.deepEqual(errors, []);
      // Session changes can refresh the list and detach the image's original trigger.
      await page.goto(new URL('/facilities', base).href, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => Boolean(window.fixtureAuth));
      await page.evaluate(() => window.fixtureAuth.finishStartup());
      const facilitiesHeading = page.getByRole('heading', { name: 'Facilities and equipment', exact: true });
      const imageTrigger = page.getByRole('button', { name: 'View image of Riverside Meeting Room', exact: true });
      const dialog = page.getByRole('dialog', { name: 'Riverside Meeting Room image' });
      await imageTrigger.press('Enter');
      await dialog.waitFor();
      await page.evaluate(() => window.fixtureAuth.emit('fixture-refresh', 'member'));
      await imageTrigger.waitFor({ state: 'detached' });
      await dialog.getByRole('button', { name: 'Close', exact: true }).waitFor();
      await page.keyboard.press('Escape');
      await page.locator('dialog').waitFor({ state: 'detached' });
      assert.equal(await facilitiesHeading.evaluate((el) => el === document.activeElement), true,
        'When the original trigger is gone, the persistent facilities heading must receive focus');
      resourceRelease.resolve();
      await imageTrigger.waitFor();
      assert.equal(await facilitiesHeading.evaluate((el) => el === document.activeElement), true,
        'Refreshing the list must not move focus again');
      console.log(`Facility image focus after session refresh at ${width}px passed`);
      console.log(`Auth session ordering at ${width}px: startup, account change, role response ordering and sign-out passed`);
    } finally {
      oldRelease.resolve();
      memberRelease.resolve();
      logoutRelease.resolve();
      resourceRelease.resolve();
      await context.close();
    }
  }
} finally {
  await browser.close();
}
