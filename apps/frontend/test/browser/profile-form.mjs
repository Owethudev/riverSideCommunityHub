/* global Event:readonly */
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
  'access-control-allow-methods': 'GET, PATCH, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type',
};
const authModule = `
  const auth = {
    session: { access_token: 'fixture-token' },
    user: { id: 'fixture-user' },
    role: 'member',
    loading: false,
  };
  export const useAuth = () => auth;
  export const AuthProvider = ({ children }) => children;
`;

const browser = await chromium.launch({
  ...(process.env.RIVERSIDE_CHROMIUM_PATH ? { executablePath: process.env.RIVERSIDE_CHROMIUM_PATH } : {}),
});
try {
  for (const width of [390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 850 }, serviceWorkers: 'block' });
    let releaseLoad = () => {};
    const delayedLoad = new Promise((resolve) => { releaseLoad = resolve; });
    let releaseStalled = () => {};
    const stalledLoad = new Promise((resolve) => { releaseStalled = resolve; });
    let stalling = true;
    let initialLoads = 0;
    let retryLoads = 0;
    let retryRequested = false;
    let saves = 0;
    let releaseSave = () => {};
    const delayedSave = new Promise((resolve) => { releaseSave = resolve; });
    try {
      await context.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.pathname === '/src/auth/AuthContext.tsx' && url.origin === base.origin) {
          return route.fulfill({ contentType: 'text/javascript', body: authModule });
        }
        if (url.pathname === '/api/profile' && url.origin === api.origin) {
          if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
          assert.equal(request.headers().authorization, 'Bearer fixture-token');
          if (request.method() === 'GET') {
            if (!retryRequested) {
              initialLoads += 1;
              if (stalling) {
                await stalledLoad;
                return route.fulfill({ headers, json: { full_name: 'Obsolete name' } }).catch(() => {});
              }
              return route.fulfill({ status: 503, headers, json: { error: 'Fixture unavailable' } }).catch(() => {});
            }
            retryLoads += 1;
            await delayedLoad;
            return route.fulfill({ headers, json: { full_name: 'Original name' } });
          }
          assert.equal(request.method(), 'PATCH');
          saves += 1;
          const body = request.postDataJSON();
          if (saves === 1) {
            assert.equal(body.full_name, 'First edit');
            await delayedSave;
            return route.fulfill({ headers, json: { full_name: 'First edit' } });
          }
          assert.equal(body.full_name, 'Second edit');
          if (saves === 2) return route.abort('failed');
          if (saves === 3) return route.fulfill({ status: 400, headers, json: { error: 'Fixture rejected' } });
          if (saves === 4) return route.fulfill({ headers, json: {} });
          return route.fulfill({ headers, json: { full_name: 'Second edit' } });
        }
        if (request.method() !== 'GET' || url.origin !== base.origin || url.pathname.startsWith('/api/')) return route.abort();
        return route.continue();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(10_000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.clock.install();
      const requestStarted = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/profile');
      await page.goto(new URL('/member/profile', base).href, { waitUntil: 'domcontentloaded' });
      await requestStarted;
      const name = page.getByLabel('Full name', { exact: true });
      const submit = page.getByRole('button', { name: 'Save changes', exact: true });
      const alert = page.getByRole('alert');
      const success = page.getByRole('status').filter({ hasText: 'Profile saved.' });
      await page.getByRole('status').filter({ hasText: 'Loading' }).waitFor();
      await page.clock.fastForward(31_000);
      await alert.filter({ hasText: 'Loading your profile took too long.' }).waitFor();
      assert.equal(await name.count(), 0);
      stalling = false;
      const retry = page.getByRole('button', { name: 'Try again', exact: true });
      await retry.press('Enter');
      await alert.filter({ hasText: 'Fixture unavailable' }).waitFor();
      assert.equal(await name.count(), 0, 'Do not show an editable empty form when the profile failed to load');
      retryRequested = true;
      await retry.press('Enter');
      await page.getByRole('status').filter({ hasText: 'Loading' }).waitFor();
      assert.equal(await name.count(), 0);
      assert.equal(saves, 0);
      releaseLoad();
      await name.waitFor();
      assert.equal(await name.inputValue(), 'Original name');
      releaseStalled();
      await page.waitForTimeout(200);
      assert.equal(await name.inputValue(), 'Original name', 'A timed-out response must not replace the recovered profile');

      await name.fill('First edit');
      await page.locator('form').evaluate((form) => {
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      });
      await page.getByRole('button', { name: 'Submitting...' }).waitFor();
      await name.press('End');
      await name.press('x');
      assert.equal(await name.inputValue(), 'First edit');
      assert.equal(saves, 1, 'Same-tick profile save must send only one request');
      releaseSave();
      await success.waitFor();
      await name.fill('Second edit');
      assert.equal(await success.count(), 0, 'Editing must clear the previous save confirmation');
      await submit.press('Enter');
      await alert.filter({ hasText: 'Unable to confirm' }).waitFor();
      assert.equal(await name.inputValue(), 'Second edit');
      assert.equal(await success.count(), 0);
      assert.equal(await submit.isEnabled(), true);

      await submit.press('Enter');
      await alert.filter({ hasText: 'Fixture rejected' }).waitFor();
      assert.equal(await name.inputValue(), 'Second edit');
      await submit.press('Enter');
      await alert.filter({ hasText: 'Unable to confirm' }).waitFor();
      assert.equal(await success.count(), 0, 'Incomplete response cannot confirm a save');
      await submit.press('Enter');
      await success.waitFor();
      assert.equal(await alert.count(), 0);
      assert.equal(await name.inputValue(), 'Second edit');
      assert.ok(initialLoads >= 1);
      assert.equal(retryLoads, 1);
      assert.equal(saves, 5);
      assert.deepEqual(errors, []);
      console.log(`Profile at ${width}px: load deadline, retry, retained edits, transport/server errors, incomplete receipt, success passed`);
    } finally {
      releaseStalled();
      releaseLoad();
      releaseSave();
      await context.close();
    }
  }
} finally {
  await browser.close();
}
