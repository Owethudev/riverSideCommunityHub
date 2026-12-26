/* global document:readonly */
import assert from 'node:assert/strict';
import console from 'node:console';
import process from 'node:process';
import { URL } from 'node:url';
import { chromium } from 'playwright';

const base = new URL(process.env.RIVERSIDE_BROWSER_URL ?? 'http://localhost:5173');
const api = new URL(process.env.RIVERSIDE_BROWSER_API_URL ?? base.href);
assert.ok([base, api].every((url) => ['localhost', '127.0.0.1'].includes(url.hostname)), 'Use a local fixture only');
const supabaseModule = `
  let session = { access_token: 'fixture-token', user: { id: 'fixture-user' } };
  let changed = () => {};
  export const supabase = { auth: {
    getSession: async () => ({ data: { session } }),
    onAuthStateChange: (callback) => {
      changed = callback;
      return { data: { subscription: { unsubscribe() {} } } };
    },
    signOut: async () => {
      const result = await fetch('/fixture/logout', { method: 'POST' });
      if (!result.ok) return { error: new Error('Fixture service unavailable') };
      session = null;
      changed('SIGNED_OUT', null);
      return { error: null };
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
    const pending = new Promise((resolve) => { release = resolve; });
    let started = () => {};
    const firstRequest = new Promise((resolve) => { started = resolve; });
    let calls = 0;
    try {
      await context.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === base.origin && url.pathname === '/src/lib/supabase.ts') {
          return route.fulfill({ contentType: 'text/javascript', body: supabaseModule });
        }
        if (url.origin === base.origin && url.pathname === '/fixture/logout' && request.method() === 'POST') {
          calls += 1;
          if (calls === 1) {
            started();
            await pending;
            return route.fulfill({ status: 503 });
          }
          if (calls === 2) return route.abort('failed');
          return route.fulfill({ status: 204 });
        }
        if (url.origin === api.origin && url.pathname === '/api/profile' && request.method() === 'GET') {
          return route.fulfill({ json: { role: 'member', membership_expires_at: new Date(Date.now() + 30 * 86400000).toISOString() } });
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
      await page.goto(new URL('/member/dashboard', base).href, { waitUntil: 'domcontentloaded' });
      await page.getByRole('heading', { name: 'Member dashboard', exact: true }).waitFor();
      if (width < 768) await page.getByRole('button', { name: 'Menu' }).click();
      const logout = page.getByRole('button', { name: 'Log out', exact: true }).filter({ visible: true }).first();
      await logout.press('Enter');
      await page.getByRole('status').filter({ hasText: 'Logging out' }).waitFor();
      await firstRequest;
      // Both menu and header actions are disabled, even if menu is reopened.
      const buttons = page.locator('button').filter({ hasText: 'Logging out' });
      assert.equal(await buttons.count(), 2);
      for (const button of await buttons.all()) {
        assert.equal(await button.isDisabled(), true);
        await button.dispatchEvent('click');
      }
      assert.equal(calls, 1);
      release();
      const error = page.getByRole('alert').filter({ hasText: 'Unable to log out' });
      await error.waitFor();
      const retry = page.getByRole('button', { name: 'Retry log out', exact: true });
      await retry.waitFor();
      assert.ok(await retry.evaluate((element) => element === document.activeElement));
      await retry.press('Enter');
      await error.waitFor();
      assert.equal(calls, 2);
      assert.ok(await retry.evaluate((element) => element === document.activeElement));
      await retry.press('Enter');
      await page.getByRole('heading', { name: 'Log in', exact: true }).waitFor();
      assert.equal(await error.count(), 0);
      assert.equal(calls, 3);
      assert.deepEqual(errors, []);
      console.log(`Logout at ${width}px: pending controls, server and transport failure, retry focus, protected route redirect passed`);
    } finally {
      release();
      await context.close();
    }
  }
} finally {
  await browser.close();
}
