/* global window:readonly, document:readonly, Event:readonly */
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
  for (const width of [390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 850 }, serviceWorkers: 'block' });
    try {
      await context.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === api.origin && url.pathname.startsWith('/api/')) {
          if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
          if (request.headers().authorization !== 'Bearer fixture-token') return route.abort();
          if (request.method() === 'GET' && url.pathname === '/api/profile') {
            return route.fulfill({ headers, json: { role: 'member', membership_expires_at: '2030-12-31T00:00:00Z' } });
          }
          if (request.method() === 'GET' && url.pathname === '/api/notifications') {
            return route.fulfill({ headers, json: { items: [] } });
          }
          if (request.method() === 'POST' && url.pathname === '/api/email/welcome') {
            return route.fulfill({ headers, json: { sent: true } });
          }
          return route.abort();
        }
        if (request.method() !== 'GET' || url.origin !== base.origin) return route.abort();
        if (url.pathname === '/src/lib/supabase.ts') {
          return route.fulfill({ contentType: 'text/javascript', body: `
            let listener = null;
            let finishLogin;
            let finishSignup;
            let finishRejectedLogin;
            window.fixtureSignup = { started: false, calls: 0, finish: () => finishSignup() };
            window.fixtureRejectedLogin = { started: false, calls: 0, finish: () => finishRejectedLogin() };
            window.fixtureLogin = { started: false, finish: () => finishLogin() };
            export const supabase = { auth: {
              getSession: async () => ({ data: { session: null } }),
              onAuthStateChange: (callback) => {
                listener = callback;
                return { data: { subscription: { unsubscribe() { if (listener === callback) listener = null; } } } };
              },
              signInWithPassword: async ({ email, password }) => {
                if (password === 'login-password') {
                  window.fixtureRejectedLogin.calls += 1;
                  await new Promise((resolve) => { finishRejectedLogin = resolve; window.fixtureRejectedLogin.started = true; });
                }
                if (email !== 'login@example.invalid' || !['valid-login-password', 'slow-login-password'].includes(password)) {
                  return { error: new Error('Fixture login rejected') };
                }
                if (password === 'slow-login-password') {
                  await new Promise((resolve) => { finishLogin = resolve; window.fixtureLogin.started = true; });
                }
                listener?.('SIGNED_IN', { access_token: 'fixture-token', user: { id: 'fixture-user' } });
                return { error: null };
              },
              signUp: async ({ email, password, options }) => {
                window.fixtureSignup.calls += 1;
                if (email !== 'signup@example.invalid' || password !== 'signup-password' || options?.data?.full_name !== 'Synthetic Member')
                  return { error: new Error('Fixture signup details invalid') };
                await new Promise((resolve) => { finishSignup = resolve; window.fixtureSignup.started = true; });
                return { data: { session: null }, error: null };
              },
            } };
          ` });
        }
        if (url.pathname.startsWith('/api/')) return route.abort();
        return route.continue();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      await page.goto(new URL('/login', base).href, { waitUntil: 'domcontentloaded' });
      const main = page.getByRole('main');
      const toggle = page.locator('button[aria-controls="main-navigation"]');
      const nav = page.getByRole('complementary', { name: 'Main navigation' });
      const go = async (name) => {
        if (await toggle.isVisible()) await toggle.press('Enter');
        await nav.getByRole('link', { name, exact: true }).press('Enter');
      };
      const email = main.getByLabel('Email address', { exact: true });
      const password = main.getByLabel('Password', { exact: true });
      const login = main.getByRole('heading', { name: 'Log in', exact: true });
      const signup = main.getByRole('heading', { name: 'Create an account', exact: true });
      await login.waitFor();
      assert.equal(await password.getAttribute('autocomplete'), 'current-password');
      await email.fill('login@example.invalid');
      await password.fill('login-password');
      await main.locator('form').evaluate((form) => {
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      });
      await page.waitForFunction(() => window.fixtureRejectedLogin.started);
      assert.equal(await page.evaluate(() => window.fixtureRejectedLogin.calls), 1, 'Same-tick login must send only one request');
      await email.focus();
      await email.press('End');
      await email.press('x');
      assert.equal(await email.inputValue(), 'login@example.invalid', 'Pending login must preserve the submitted email');
      assert.equal(await email.evaluate((el) => el === document.activeElement), true);
      await password.press('End');
      await password.press('x');
      assert.equal(await password.inputValue(), 'login-password', 'Pending login must preserve submitted password');
      assert.equal(await main.getByRole('button', { name: 'Submitting...' }).isDisabled(), true);
      await page.evaluate(() => window.fixtureRejectedLogin.finish());
      await main.getByRole('alert').filter({ hasText: 'Fixture login rejected' }).waitFor();
      assert.equal(await email.isEditable(), true);
      assert.equal(await password.isEditable(), true);
      console.log(`Pending login at ${width}px: submitted credentials preserved and editable after failure`);

      await go('Sign up');
      await signup.waitFor();
      assert.equal(await password.inputValue(), '', 'Do not transfer the login password into sign-up');
      assert.equal(await main.getByRole('alert').count(), 0, 'A failed login must not become a sign-up error');
      assert.equal(await password.getAttribute('autocomplete'), 'new-password');
      await main.getByLabel('Full name', { exact: true }).fill('Synthetic Member');
      await email.fill('signup@example.invalid');
      await password.fill('signup-password');
      await main.locator('form').evaluate((form) => {
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      });
      await page.waitForFunction(() => window.fixtureSignup.started);
      assert.equal(await page.evaluate(() => window.fixtureSignup.calls), 1, 'Same-tick signup must send only one request');
      const fullName = main.getByLabel('Full name', { exact: true });
      for (const [field, expected] of [[fullName, 'Synthetic Member'], [email, 'signup@example.invalid'], [password, 'signup-password']]) {
        await field.press('End');
        await field.press('x');
        assert.equal(await field.inputValue(), expected, 'Pending signup must preserve submitted details');
      }
      assert.equal(await main.getByRole('button', { name: 'Submitting...' }).isDisabled(), true);
      await page.evaluate(() => window.fixtureSignup.finish());
      await main.getByRole('status').filter({ hasText: 'Check your email to verify your account.' }).waitFor();
      assert.equal(await fullName.isEditable(), true);
      assert.equal(await email.isEditable(), true);
      assert.equal(await password.isEditable(), true);
      console.log(`Pending signup at ${width}px: submitted details preserved and editable after confirmation`);
      assert.equal(await password.inputValue(), '', 'Clear the password after signup succeeds');

      await go('Log in');
      await login.waitFor();
      assert.equal(await password.inputValue(), '', 'Do not transfer a sign-up password into login');
      assert.equal(await main.getByRole('status').count(), 0, 'Do not show a previous sign-up confirmation during login');
      assert.equal(await main.getByRole('alert').count(), 0);
      await page.goBack();
      await signup.waitFor();
      assert.equal(await password.inputValue(), '');
      assert.equal(await main.getByRole('status').count(), 0);
      await page.goForward();
      await login.waitFor();
      await email.fill('login@example.invalid');
      await password.fill('new-login-password');
      await main.getByRole('button', { name: 'Log in', exact: true }).press('Enter');
      await main.getByRole('alert').filter({ hasText: 'Fixture login rejected' }).waitFor();
      await password.fill('valid-login-password');
      await main.getByRole('button', { name: 'Log in', exact: true }).press('Enter');
      await main.getByRole('heading', { name: 'Member dashboard', exact: true }).waitFor();
      assert.equal(new URL(page.url()).pathname, '/member/dashboard');
      assert.equal(await main.getByRole('alert').count(), 0);
      console.log(`Auth form at ${width}px: isolated errors/credentials, signup confirmation, history navigation and successful login passed`);
      // A delayed successful login should not redirect away from a newer public form.
      await page.goto(new URL('/login', base).href, { waitUntil: 'domcontentloaded' });
      await login.waitFor();
      await email.fill('login@example.invalid');
      await password.fill('slow-login-password');
      await main.getByRole('button', { name: 'Log in', exact: true }).press('Enter');
      await page.waitForFunction(() => window.fixtureLogin?.started);
      await go('Donation Drive');
      await main.getByRole('heading', { name: 'Register your interest', exact: true }).waitFor();
      await email.fill('draft@example.invalid');
      const amount = main.getByLabel('Pledged amount (R)');
      await amount.fill('25.50');
      await amount.focus();
      await page.evaluate(() => window.fixtureLogin.finish());
      await page.locator('button').filter({ hasText: /^Log out$/ }).first().waitFor({ state: 'attached' });
      await page.waitForTimeout(200);
      assert.equal(new URL(page.url()).pathname, '/donation-drive', 'A completed login must not leave a page the user navigated to');
      assert.equal(await email.inputValue(), 'draft@example.invalid');
      assert.equal(await amount.inputValue(), '25.50');
      assert.equal(await amount.evaluate((el) => el === document.activeElement), true, 'Do not steal focus from the current form');
      console.log(`Late login at ${width}px: session accepted and donation draft/focus preserved`);

    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
