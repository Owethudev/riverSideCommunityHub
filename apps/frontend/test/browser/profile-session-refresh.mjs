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
  const initial = { access_token: 'old-token', user: { id: 'first-user' } };
  export const supabase = { auth: {
    getSession: async () => ({ data: { session: initial }, error: null }),
    onAuthStateChange: (callback) => {
      listeners.add(callback);
      window.fixtureAuth = {
        emit: (token, id) => {
          const session = token ? { access_token: token, user: { id } } : null;
          for (const listener of listeners) listener(session ? 'TOKEN_REFRESHED' : 'SIGNED_OUT', session);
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
const waitForRequest = (pending) => Promise.race([pending.promise, delay(5000, undefined, { ref: false }).then(() => { throw new Error('Expected profile save did not start'); })]);
const browser = await chromium.launch({
  ...(process.env.RIVERSIDE_CHROMIUM_PATH ? { executablePath: process.env.RIVERSIDE_CHROMIUM_PATH } : {}),
});
try {
  for (const width of [390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 850 }, serviceWorkers: 'block' });
    const saves = [];
    const firstSave = deferred();
    const firstSaveStarted = deferred();
    const oldSaveStarted = deferred();
    const previousAccountSave = deferred();
    const refreshGate = deferred();
    let refreshReads = 0;
    const oldProfile = { role: 'member', full_name: 'Original name' };
    try {
      await context.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === base.origin && url.pathname === '/src/lib/supabase.ts') {
          return route.fulfill({ contentType: 'text/javascript', body: supabaseModule });
        }
        if (url.origin === api.origin && url.pathname === '/api/profile') {
          const token = request.headers().authorization;
          if (request.method() === 'GET') {
            assert.ok(['Bearer old-token', 'Bearer refreshed-token', 'Bearer refreshed-again', 'Bearer other-token'].includes(token));
            if (token === 'Bearer refreshed-token') {
              refreshReads += 1;
              await refreshGate.promise;
            }
            return route.fulfill({ json: token === 'Bearer other-token' ? { role: 'member', full_name: 'Other member' } : oldProfile }).catch(() => {});
          }
          assert.equal(request.method(), 'PATCH');
          const name = request.postDataJSON().full_name;
          saves.push({ token, name });
          if (name === 'Unsaved draft') { firstSaveStarted.resolve(); await firstSave.promise; }
          if (name === 'Old account edit') { oldSaveStarted.resolve(); await previousAccountSave.promise; }
          return route.fulfill({ json: { full_name: name } }).catch(() => {});
        }
        if (request.method() !== 'GET' || url.origin !== base.origin || url.pathname.startsWith('/api/')) return route.abort();
        return route.continue();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(new URL('/member/profile', base).href, { waitUntil: 'domcontentloaded' });
      const name = page.getByLabel('Full name', { exact: true });
      const submit = page.getByRole('button', { name: 'Save changes', exact: true });
      await name.waitFor();
      assert.equal(await name.inputValue(), 'Original name');
      await name.fill('Unsaved draft');
      await page.evaluate(() => window.fixtureAuth.emit('refreshed-token', 'first-user'));
      await page.getByRole('status').filter({ hasText: 'Loading' }).waitFor();
      refreshGate.resolve();
      await name.waitFor();
      assert.equal(await name.inputValue(), 'Unsaved draft', 'Same-account token refresh must preserve an unsaved draft');
      await submit.click();
      await page.getByRole('button', { name: 'Submitting...' }).waitFor();
      await waitForRequest(firstSaveStarted);
      assert.deepEqual(saves, [{ token: 'Bearer refreshed-token', name: 'Unsaved draft' }]);
      await page.evaluate(() => window.fixtureAuth.emit('refreshed-again', 'first-user'));
      await name.waitFor();
      assert.equal(await name.inputValue(), 'Unsaved draft', 'Refresh must retain a pending save');
      assert.equal(await name.getAttribute('readonly') !== null, true);
      firstSave.resolve();
      await page.getByRole('status').filter({ hasText: 'Profile saved.' }).waitFor();
      await name.fill('Old account edit');
      await submit.click();
      await page.getByRole('button', { name: 'Submitting...' }).waitFor();
      await waitForRequest(oldSaveStarted);
      await page.evaluate(() => window.fixtureAuth.emit('other-token', 'second-user'));
      await name.waitFor();
      await page.waitForFunction(() => document.querySelector('input[autocomplete="name"]')?.value === 'Other member');
      assert.equal(await name.inputValue(), 'Other member', 'A different account must load its own profile');
      assert.equal(await submit.isEnabled(), true);
      const oldResponse = page.waitForResponse((response) => response.request().method() === 'PATCH' && response.request().headers().authorization === 'Bearer refreshed-again');
      previousAccountSave.resolve();
      await oldResponse;
      await page.waitForTimeout(150);
      assert.equal(await name.inputValue(), 'Other member', 'A previous account save must not overwrite the new account');
      assert.equal(await page.getByRole('status').filter({ hasText: 'Profile saved.' }).count(), 0);
      await name.fill('New member edit');
      await submit.click();
      await page.getByRole('status').filter({ hasText: 'Profile saved.' }).waitFor();
      assert.deepEqual(saves, [
        { token: 'Bearer refreshed-token', name: 'Unsaved draft' },
        { token: 'Bearer refreshed-again', name: 'Old account edit' },
        { token: 'Bearer other-token', name: 'New member edit' },
      ]);
      assert.ok(refreshReads >= 1, 'Role verification must still run for the refreshed token');
      assert.deepEqual(errors, []);
      console.log(`Profile session refresh at ${width}px: draft, pending save, account isolation and latest credentials passed`);
    } finally {
      firstSave.resolve();
      previousAccountSave.resolve();
      refreshGate.resolve();
      await context.close();
    }
  }
} finally {
  await browser.close();
}
