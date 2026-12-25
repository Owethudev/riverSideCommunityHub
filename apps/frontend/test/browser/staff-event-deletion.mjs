/* global document:readonly */
import assert from 'node:assert/strict';
import console from 'node:console';
import process from 'node:process';
import { URL } from 'node:url';
import { chromium } from 'playwright';

const base = new URL(process.env.RIVERSIDE_BROWSER_URL ?? 'http://localhost:5173');
const api = new URL(process.env.RIVERSIDE_BROWSER_API_URL ?? base.href);
assert.ok([base, api].every((url) => ['localhost', '127.0.0.1'].includes(url.hostname)), 'Use a local fixture only');
const browser = await chromium.launch({
  ...(process.env.RIVERSIDE_CHROMIUM_PATH ? { executablePath: process.env.RIVERSIDE_CHROMIUM_PATH } : {}),
});
try {
  for (const width of [390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 850 }, serviceWorkers: 'block' });
    let release;
    let delayed = Promise.resolve();
    let phase = 'rejected';
    let present = true;
    let reads = 0;
    let deletes = 0;
    const event = { id: 'fixture-event', title: 'Fixture event', starts_at: '2027-01-20T09:00:00Z', venue: 'Fixture venue' };
    const another = { ...event, id: 'fixture-other', title: 'Other fixture event' };
    try {
      await context.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === base.origin && url.pathname === '/src/auth/AuthContext.tsx') {
          return route.fulfill({ contentType: 'text/javascript', body: `
            const auth = { session: { access_token: 'fixture-token', user: { id: 'fixture-user' } }, user: { id: 'fixture-user' }, role: 'staff', loading: false };
            export const useAuth = () => auth;
            export const AuthProvider = ({ children }) => children;
          ` });
        }
        if (url.origin === api.origin && request.method() === 'GET' && url.pathname === '/api/events') {
          reads += 1;
          return route.fulfill({ json: { items: present ? [event, another] : [another] } });
        }
        if (url.origin === api.origin && request.method() === 'DELETE' && url.pathname === '/api/events/fixture-event') {
          assert.equal(request.headers().authorization, 'Bearer fixture-token');
          deletes += 1;
          await delayed;
          if (phase === 'rejected') return route.fulfill({ status: 403, json: { error: 'Fixture permission denied' } });
          if (phase === 'network') return route.abort();
          if (phase === 'server-error') return route.fulfill({ status: 503, json: { error: 'Fixture server error' } });
          if (phase === 'unconfirmed') return route.fulfill({ status: 200, json: {} });
          present = false;
          return route.fulfill({ status: 204 });
        }
        if (request.method() !== 'GET' || url.origin !== base.origin || url.pathname.startsWith('/api/')) return route.abort();
        return route.continue();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(10_000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(new URL('/staff/dashboard', base).href, { waitUntil: 'domcontentloaded' });
      const section = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Posted events', exact: true }) });
      const heading = section.getByRole('heading', { name: 'Posted events', exact: true });
      const remove = section.locator('article').filter({ has: page.getByRole('heading', { name: 'Fixture event', exact: true }) }).getByRole('button', { name: 'Delete event' });
      const removeOther = section.locator('article').filter({ has: page.getByRole('heading', { name: 'Other fixture event', exact: true }) }).getByRole('button', { name: 'Delete event' });
      await remove.waitFor();
      delayed = new Promise((resolve) => { release = resolve; });
      await remove.press('Enter');
      await section.getByRole('status').filter({ hasText: 'Deleting event' }).waitFor({ timeout: 2_000 });
      assert.equal(await remove.isDisabled(), true);
      assert.equal(await removeOther.isDisabled(), true, 'Other deletes must not race the pending one');
      assert.equal(await heading.evaluate((element) => element === document.activeElement), true);
      await remove.press('Enter');
      release();
      await section.getByRole('alert').filter({ hasText: 'Fixture permission denied' }).waitFor();
      assert.equal(deletes, 1);
      assert.equal(await remove.isEnabled(), true);
      for (const failure of ['network', 'server-error', 'unconfirmed']) {
        phase = failure;
        const priorReads = reads;
        await remove.click();
        await section.getByRole('alert').filter({ hasText: 'Could not confirm event deletion' }).waitFor();
        await remove.waitFor();
        assert.ok(reads > priorReads, 'Refresh the list after ambiguous deletion');
        assert.equal(await section.getByText('Event deleted.', { exact: true }).count(), 0);
        assert.equal(await removeOther.isEnabled(), true);
      }
      phase = 'success';
      await remove.click();
      await section.getByText('Event deleted.', { exact: true }).waitFor();
      await remove.waitFor({ state: 'detached' });
      await removeOther.waitFor();
      assert.equal(deletes, 5);
      assert.equal(await heading.evaluate((element) => element === document.activeElement), true);
      assert.deepEqual(errors, []);
      console.log(`Staff event deletion at ${width}px: pending lock, rejected retry, uncertain/network recovery and confirmed deletion passed`);
    } finally {
      release?.();
      await context.close();
    }
  }
} finally {
  await browser.close();
}
