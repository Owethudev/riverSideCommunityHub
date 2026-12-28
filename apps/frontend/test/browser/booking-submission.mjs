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
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type',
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
    const context = await browser.newContext({ viewport: { width, height: 850 }, serviceWorkers: 'block', timezoneId: 'UTC' });
    let phase = 'delayed-conflict';
    let release = () => {};
    let markStarted = () => {};
    const delayed = new Promise((resolve) => { release = resolve; });
    const started = new Promise((resolve) => { markStarted = resolve; });
    const posts = [];
    try {
      await context.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.pathname === '/src/auth/AuthContext.tsx' && url.origin === base.origin) {
          return route.fulfill({ contentType: 'text/javascript', body: authModule });
        }
        if (url.origin === api.origin && url.pathname.startsWith('/api/')) {
          if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
          if (url.pathname === '/api/bookings' && request.method() === 'POST') {
            assert.equal(request.headers().authorization, 'Bearer fixture-token');
            const body = request.postDataJSON();
            posts.push(body);
            if (phase === 'delayed-conflict') {
              markStarted();
              await delayed;
              return route.fulfill({ status: 409, headers, json: { error: 'Fixture conflict' } }).catch(() => {});
            }
            if (phase === 'malformed') return route.fulfill({ status: 201, headers, json: {} });
            if (phase === 'server-error') return route.fulfill({ status: 503, headers, json: { error: 'Fixture outage' } });
            if (phase === 'network-error') return route.abort('failed');
            if (phase === 'wrong-resource') return route.fulfill({ status: 201, headers, json: { id: 'fixture-booking', status: 'pending', resource_id: 'other-room' } });
            return route.fulfill({ status: 201, headers, json: { id: 'fixture-booking', status: phase, resource_id: body.resource_id } });
          }
          if (request.method() !== 'GET') return route.abort();
          if (url.pathname === '/api/bookings') return route.fulfill({ headers, json: { items: [], page: 1, page_size: 20, total: 0, has_more: false } });
          if (url.pathname === '/api/resources') return route.fulfill({ headers, json: { items: [{ id: 'fixture-room', name: 'Fixture Room' }] } });
          if (url.pathname === '/api/resources/fixture-room/availability') return route.fulfill({ headers, json: { resource_id: 'fixture-room', start: url.searchParams.get('start'), end: url.searchParams.get('end'), bookings: [] } });
          return route.abort();
        }
        if (request.method() !== 'GET' || url.origin !== base.origin) return route.abort();
        return route.continue();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      const submit = page.getByRole('button', { name: 'Submit request', exact: true });
      const mobile = page.getByLabel('Cellphone number');
      const notes = page.getByLabel('Notes');
      const success = page.getByText('Booking request submitted.', { exact: true });
      const populate = async () => {
        await page.goto(new URL('/member/bookings/new', base).href, { waitUntil: 'domcontentloaded' });
        await page.locator('select').first().selectOption('fixture-room');
        await page.getByLabel('Starts', { exact: true }).fill('2030-07-01T10:00');
        await page.getByLabel('Ends', { exact: true }).fill('2030-07-01T11:00');
        await mobile.fill('+27821234567');
        await notes.fill('Fixture note');
      };
      await populate();
      const minimize = page.getByRole('button', { name: 'Minimize form' });
      const restore = page.getByRole('button', { name: 'Restore booking form' });
      await minimize.press('Enter');
      await restore.waitFor();
      assert.equal(await restore.evaluate((element) => element === document.activeElement), true, 'Minimizing must move focus to Restore');
      assert.equal(await mobile.isVisible(), false);
      await restore.press('Enter');
      await minimize.waitFor();
      assert.equal(await minimize.evaluate((element) => element === document.activeElement), true, 'Restoring must return focus to Minimize');
      assert.equal(await mobile.inputValue(), '+27821234567');
      assert.equal(await notes.inputValue(), 'Fixture note');
      assert.equal(await page.getByRole('combobox', { name: 'Resource' }).inputValue(), 'fixture-room');
      assert.equal(posts.length, 0);
      console.log(`Booking form disclosure at ${width}px: keyboard focus and draft preserved`);
      await submit.click();
      await started;
      assert.equal(await page.locator('select').first().isEnabled(), false, 'Resource must not change while submitting');
      assert.equal(await mobile.getAttribute('readonly'), '');
      assert.equal(await notes.getAttribute('readonly'), '');
      assert.equal(await page.getByRole('button', { name: 'Minimize form' }).isEnabled(), false);
      assert.equal(await page.getByRole('button', { name: 'Submitting...' }).isEnabled(), false);
      release();
      await page.getByRole('alert').filter({ hasText: 'Fixture conflict' }).waitFor();
      assert.equal(await mobile.inputValue(), '+27821234567');
      assert.equal(await notes.inputValue(), 'Fixture note');
      assert.equal(await submit.isEnabled(), true);
      phase = 'malformed';
      await submit.click();
      await page.getByText('Unable to confirm your booking request.', { exact: false }).waitFor();
      assert.equal(await success.count(), 0, 'Incomplete receipt must not show success');
      assert.equal(await mobile.inputValue(), '+27821234567');
      assert.equal(await notes.inputValue(), 'Fixture note');
      assert.equal(await submit.isEnabled(), false, 'Unconfirmed request must not be repeated blindly');
      assert.equal(posts.length, 2);
      for (const failure of ['server-error', 'network-error', 'wrong-resource']) {
        phase = failure;
        await populate();
        await submit.click();
        await page.getByText('Unable to confirm your booking request.', { exact: false }).waitFor();
        assert.equal(await success.count(), 0);
        assert.equal(await mobile.inputValue(), '+27821234567');
        assert.equal(await notes.inputValue(), 'Fixture note');
        assert.equal(await submit.isEnabled(), false);
      }
      for (const status of ['pending', 'approved']) {
        phase = status;
        await populate();
        await submit.click();
        await success.waitFor();
        assert.equal(await mobile.inputValue(), '');
        assert.equal(await notes.inputValue(), '');
        assert.equal(await submit.isEnabled(), true);
      }
      assert.equal(posts.length, 7);
      assert.deepEqual(errors, []);
      console.log(`Booking submission at ${width}px: pending lock, rejected retry, ambiguous/failed receipts and both confirmed statuses passed`);
    } finally {
      release();
      await context.close();
    }
  }
} finally {
  await browser.close();
}
