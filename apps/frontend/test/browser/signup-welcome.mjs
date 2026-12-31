/* global window:readonly */
import assert from 'node:assert/strict';
import console from 'node:console';
import process from 'node:process';
import { URL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';

const base = new URL(process.env.RIVERSIDE_BROWSER_URL ?? 'http://localhost:5173');
const api = new URL(process.env.RIVERSIDE_BROWSER_API_URL ?? base.href);
assert.ok([base, api].every((url) => ['localhost', '127.0.0.1'].includes(url.hostname)), 'Use local fixtures only');
const browser = await chromium.launch({
  ...(process.env.RIVERSIDE_CHROMIUM_PATH ? { executablePath: process.env.RIVERSIDE_CHROMIUM_PATH } : {}),
});
const fixture = `
  let listener = null;
  const session = (id, token = id) => ({ access_token: token, user: { id } });
  window.fixtureAuth = {
    emit: (id, token) => listener?.(id ? 'SIGNED_IN' : 'SIGNED_OUT', id ? session(id, token) : null)
  };
  export const supabase = { auth: {
    getSession: async () => ({ data: { session: null } }),
    onAuthStateChange: (callback) => {
      listener = callback;
      return { data: { subscription: { unsubscribe() { if (listener === callback) listener = null; } } } };
    },
    signUp: async () => {
      if (window.fixtureMode === 'reject') return { data: { user: null, session: null }, error: new Error('Fixture registration rejected') };
      const user = { id: 'new-member' };
      const activeSession = window.fixtureMode === 'immediate' ? session(user.id) : null;
      if (activeSession) listener?.('SIGNED_IN', activeSession);
      return { data: { user, session: activeSession }, error: null };
    }
  } };
`;
try {
  for (const width of [390, 1280]) {
    for (const scenario of ['immediate', 'confirmed', 'storage-blocked', 'immediate-storage-blocked', 'legacy', 'rejected']) {
      const context = await browser.newContext({ viewport: { width, height: 850 }, serviceWorkers: 'block' });
      const requests = [];
      const errors = [];
      let reportWelcome;
      const firstWelcome = new Promise((resolve) => { reportWelcome = resolve; });
      const waitForWelcome = () => Promise.race([
        firstWelcome,
        delay(5000, undefined, { ref: false }).then(() => { throw new Error('Expected welcome request did not start'); }),
      ]);
      let release;
      const pending = new Promise((resolve) => { release = resolve; });
      try {
        await context.addInitScript((mode) => {
          window.fixtureMode = mode === 'rejected' ? 'reject' : mode === 'immediate-storage-blocked' ? 'immediate' : mode;
          if (mode === 'legacy') window.localStorage.setItem('riverside.pendingWelcomeEmail', 'true');
          if (mode.includes('storage-blocked')) {
            for (const name of ['getItem', 'setItem', 'removeItem']) {
              const original = window.Storage.prototype[name];
              window.Storage.prototype[name] = function (key, ...args) {
                if (key.startsWith('riverside.pendingWelcomeEmail')) throw new Error('Storage unavailable');
                return original.call(this, key, ...args);
              };
            }
          }
        }, scenario);
        await context.route('**/*', async (route) => {
          const request = route.request();
          const url = new URL(request.url());
          if (url.origin === base.origin && url.pathname === '/src/lib/supabase.ts') {
            return route.fulfill({ contentType: 'text/javascript', body: fixture });
          }
          if (url.origin === api.origin && url.pathname.startsWith('/api/')) {
            if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: {
              'access-control-allow-origin': base.origin,
              'access-control-allow-methods': 'GET, POST, OPTIONS',
              'access-control-allow-headers': 'authorization',
            } });
            if (request.method() === 'GET' && url.pathname === '/api/profile') return route.fulfill({ json: { role: 'member', membership_expires_at: '2030-12-31T00:00:00Z' } });
            if (request.method() === 'POST' && url.pathname === '/api/email/welcome') {
              requests.push(request.headers().authorization);
              reportWelcome();
              await pending;
              return route.abort('failed').catch(() => {});
            }
            return route.abort();
          }
          if (request.method() !== 'GET' || url.origin !== base.origin) return route.abort();
          return route.continue();
        });
        const page = await context.newPage();
        page.setDefaultTimeout(6000);
        page.on('pageerror', (error) => errors.push(error.message));
        await page.goto(new URL('/sign-up', base).href, { waitUntil: 'domcontentloaded' });
        const main = page.getByRole('main');
        await page.waitForFunction(() => Boolean(window.fixtureAuth));
        await main.getByRole('heading', { name: 'Create an account' }).waitFor();
        const signup = async () => {
          await main.getByLabel('Full name').fill('Synthetic Member');
          await main.getByLabel('Email address').fill('signup@example.invalid');
          await main.getByLabel('Password').fill('signup-password');
          await main.getByRole('button', { name: 'Create account', exact: true }).press('Enter');
        };
        if (scenario === 'legacy') {
          await page.evaluate(() => window.fixtureAuth.emit('other-member'));
          await page.waitForTimeout(250);
          assert.deepEqual(requests, [], 'An old unscoped flag must not trigger another account’s welcome email');
          assert.deepEqual(errors, []);
          console.log(`Signup welcome scenario ${scenario} at ${width}px passed`);
          continue;
        }
        await signup();
        if (scenario === 'rejected') {
          await main.getByRole('alert').filter({ hasText: 'Fixture registration rejected' }).waitFor();
          assert.deepEqual(requests, []);
          assert.equal(await main.getByLabel('Password').inputValue(), 'signup-password');
          console.log(`Signup welcome scenario ${scenario} at ${width}px passed`);
          continue;
        }

        const immediate = scenario.startsWith('immediate');
        const success = immediate ? 'Account created.' : 'Check your email to verify your account.';
        await main.getByRole('status').filter({ hasText: success }).waitFor();
        assert.equal(await main.getByLabel('Password').inputValue(), '', 'Clear password after accepted signup');
        assert.equal(await main.getByRole('alert').count(), 0);
        if (immediate) {
          await waitForWelcome();
          assert.deepEqual(requests, ['Bearer new-member']);
        } else {
          assert.deepEqual(requests, [], 'No welcome email before account confirmation');
          await page.evaluate(() => window.fixtureAuth.emit('other-member'));
          await page.waitForTimeout(250);
          assert.deepEqual(requests, [], 'A different account must not consume the pending welcome');
          await page.evaluate(() => window.fixtureAuth.emit('new-member'));
          if (scenario === 'confirmed') await waitForWelcome();
          else await page.waitForTimeout(250);
          assert.deepEqual(requests, scenario === 'confirmed' ? ['Bearer new-member'] : []);
          await page.evaluate(() => window.fixtureAuth.emit('new-member', 'refreshed-token'));
          await page.waitForTimeout(250);
          assert.deepEqual(requests, scenario === 'confirmed' ? ['Bearer new-member'] : [], 'Token refresh must not repeat the welcome request');
        }
        const deliveryFailed = requests.length
          ? page.waitForEvent('requestfailed', (request) => request.url().endsWith('/api/email/welcome'))
          : Promise.resolve();
        release();
        await deliveryFailed;
        await page.waitForTimeout(250);
        assert.deepEqual(errors, [], 'Optional welcome failures must not crash the application');
        await main.getByRole('status').filter({ hasText: success }).waitFor();
        assert.equal(await main.getByRole('alert').count(), 0, 'Optional errors must not overwrite account confirmation');
        console.log(`Signup welcome scenario ${scenario} at ${width}px passed`);
      } finally {
        release();
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
}
