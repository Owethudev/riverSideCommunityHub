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
const waitForRequest = (pending) => Promise.race([pending.promise, delay(5000, undefined, { ref: false }).then(() => { throw new Error('Expected booking request did not start'); })]);
const browser = await chromium.launch({
  ...(process.env.RIVERSIDE_CHROMIUM_PATH ? { executablePath: process.env.RIVERSIDE_CHROMIUM_PATH } : {}),
});
try {
  for (const width of [390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 850 }, serviceWorkers: 'block', timezoneId: 'UTC' });
    const oldPostStarted = deferred();
    const oldPostRelease = deferred();
    const refreshGate = deferred();
    const oldCancelStarted = deferred();
    const oldCancelRelease = deferred();
    const posts = [];
    const historyReads = [];
    try {
      await context.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === base.origin && url.pathname === '/src/lib/supabase.ts') {
          return route.fulfill({ contentType: 'text/javascript', body: supabaseModule });
        }
        if (url.origin === api.origin && url.pathname.startsWith('/api/')) {
          const token = request.headers().authorization;
          assert.ok(['Bearer old-token', 'Bearer refreshed-token', 'Bearer other-token'].includes(token));
          const other = token === 'Bearer other-token';
          if (url.pathname === '/api/profile' && request.method() === 'GET') {
            if (token === 'Bearer refreshed-token') await refreshGate.promise;
            return route.fulfill({ json: { role: 'member', full_name: other ? 'Other member' : 'First member' } }).catch(() => {});
          }
          if (url.pathname === '/api/bookings' && request.method() === 'POST') {
            const body = request.postDataJSON();
            posts.push({ token, body });
            if (!other) { oldPostStarted.resolve(); await oldPostRelease.promise; }
            return route.fulfill({ status: 201, json: { id: other ? 'other-booking' : 'old-booking', status: 'pending', resource_id: body.resource_id } }).catch(() => {});
          }
          if (url.pathname === '/api/bookings/old-history-2/cancel' && request.method() === 'POST') {
            assert.equal(token, 'Bearer old-token');
            oldCancelStarted.resolve();
            await oldCancelRelease.promise;
            return route.fulfill({ json: { id: 'old-history-2', status: 'cancelled' } }).catch(() => {});
          }
          assert.equal(request.method(), 'GET');
          if (url.pathname === '/api/bookings') {
            const number = Number(url.searchParams.get('page'));
            historyReads.push({ token, page: number });
            const item = { id: other ? 'other-history' : 'old-history-' + number, starts_at: '2030-07-01T10:00:00Z', ends_at: '2030-07-01T11:00:00Z', status: 'pending', resource: { name: other ? 'Other member booking' : 'First member booking ' + number } };
            return route.fulfill({ json: { items: [item], page: number, page_size: 20, total: other ? 1 : 21, has_more: !other && number === 1 } }).catch(() => {});
          }
          if (url.pathname === '/api/resources') return route.fulfill({ json: { items: [{ id: 'fixture-room', name: 'Fixture Room' }] } }).catch(() => {});
          if (url.pathname === '/api/resources/fixture-room/availability') return route.fulfill({ json: { resource_id: 'fixture-room', start: url.searchParams.get('start'), end: url.searchParams.get('end'), bookings: [] } }).catch(() => {});
          return route.abort();
        }
        if (request.method() !== 'GET' || url.origin !== base.origin) return route.abort();
        return route.continue();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(new URL('/member/bookings/new', base).href, { waitUntil: 'domcontentloaded' });
      const resource = page.getByRole('combobox', { name: 'Resource' });
      const phone = page.getByLabel('Cellphone number');
      const notes = page.getByLabel('Notes');
      const starts = page.getByLabel('Starts', { exact: true });
      const ends = page.getByLabel('Ends', { exact: true });
      const submit = page.getByRole('button', { name: 'Submit request', exact: true });
      const success = page.getByText('Booking request submitted.', { exact: true });
      const oldBooking = page.getByRole('heading', { name: 'First member booking 1' });
      const newBooking = page.getByRole('heading', { name: 'Other member booking' });
      const populate = async (number, text) => {
        await resource.selectOption('fixture-room');
        await starts.fill('2030-07-01T10:00');
        await ends.fill('2030-07-01T11:00');
        await phone.fill(number);
        await notes.fill(text);
      };
      await oldBooking.waitFor();
      await populate('+27000000001', 'First member private fixture draft');
      await page.evaluate(() => window.fixtureAuth.emit('refreshed-token', 'first-user'));
      await page.getByText('Loading...', { exact: true }).first().waitFor();
      refreshGate.resolve();
      await resource.waitFor();
      await oldBooking.waitFor();
      assert.equal(await phone.inputValue(), '+27000000001', 'Same-account renewal must retain draft');
      assert.equal(await notes.inputValue(), 'First member private fixture draft');
      await submit.click();
      await waitForRequest(oldPostStarted);
      assert.equal(posts[0].token, 'Bearer refreshed-token');
      await page.evaluate(() => window.fixtureAuth.emit('other-token', 'second-user'));
      await newBooking.waitFor();
      await resource.waitFor();
      assert.equal(await oldBooking.count(), 0);
      assert.equal(await phone.inputValue(), '', 'New account must not inherit prior member phone');
      assert.equal(await notes.inputValue(), '', 'New account must not inherit prior member notes');
      assert.equal(await resource.inputValue(), '', 'New account must start with a fresh resource selection');
      assert.equal(await starts.inputValue(), '');
      assert.equal(await ends.inputValue(), '');
      await populate('+27000000002', 'Second member own draft');
      assert.equal(await submit.isEnabled(), true, 'Old account pending request must not lock new account');
      const oldResponse = page.waitForResponse((response) => response.request().method() === 'POST' && response.request().headers().authorization === 'Bearer refreshed-token');
      oldPostRelease.resolve();
      await oldResponse;
      await page.waitForTimeout(150);
      assert.equal(await phone.inputValue(), '+27000000002', 'Late old-account success must not erase new member draft');
      assert.equal(await notes.inputValue(), 'Second member own draft');
      assert.equal(await success.count(), 0);
      await submit.click();
      await success.waitFor();
      assert.equal(posts.length, 2);
      assert.equal(posts[1].token, 'Bearer other-token');
      assert.equal(posts[1].body.notes, 'Second member own draft');
      // On the history-only page, account changes must reset the prior pagination.
      await page.goto(new URL('/member/bookings', base).href, { waitUntil: 'domcontentloaded' });
      await oldBooking.waitFor();
      await page.getByRole('button', { name: 'Next', exact: true }).click();
      await page.getByRole('heading', { name: 'First member booking 2' }).waitFor();
      await page.getByRole('button', { name: 'Cancel request', exact: true }).click();
      await waitForRequest(oldCancelStarted);
      await page.evaluate(() => window.fixtureAuth.emit('other-token', 'second-user'));
      await newBooking.waitFor();
      assert.equal(historyReads.at(-1).page, 1, 'New member history must start on page one');
      assert.equal(historyReads.at(-1).token, 'Bearer other-token');
      const cancel = page.getByRole('button', { name: 'Cancel request', exact: true });
      assert.equal(await cancel.getAttribute('aria-disabled'), 'false', 'Previous account cancellation must not lock the new member');
      const cancelResponse = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().endsWith('/old-history-2/cancel'));
      oldCancelRelease.resolve();
      await cancelResponse;
      await page.waitForTimeout(150);
      assert.equal(await page.getByText('Booking cancelled.', { exact: true }).count(), 0, 'Old cancellation receipt must not appear on the new member');
      assert.equal(await newBooking.count(), 1);
      assert.deepEqual(errors, []);
      console.log(`Booking session boundary at ${width}px: token renewal, pending submission/cancellation, account isolation and history reset passed`);
    } finally {
      refreshGate.resolve();
      oldPostRelease.resolve();
      oldCancelRelease.resolve();
      await context.close();
    }
  }
} finally {
  await browser.close();
}
