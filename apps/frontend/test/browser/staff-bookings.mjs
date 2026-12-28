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
    const delayed = new Promise((resolve) => { release = resolve; });
    let pendingPhase = 'initial';
    let pendingCalls = 0;
    let historyCalls = 0;
    let historyPhase = 'ready';
    let decisions = 0;
    const booking = { id: 'fixture-booking', member_id: 'fixture-member', resource_id: 'fixture-room',
      starts_at: '2027-01-20T09:00:00Z', ends_at: '2027-01-20T10:00:00Z', status: 'pending',
      resources: { name: 'Fixture room' }, profiles: { full_name: 'Fixture member' } };
    const list = (items, page = 1, total = items.length, has_more = false) => ({ items, page, page_size: 20, total, has_more });
    try {
      await context.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === base.origin && url.pathname === '/src/auth/AuthContext.tsx') {
          return route.fulfill({ contentType: 'text/javascript', body: `
            const auth = { session: { access_token: 'fixture-token' }, user: { id: 'fixture-user' }, role: 'staff', loading: false };
            export const useAuth = () => auth;
            export const AuthProvider = ({ children }) => children;
          ` });
        }
        if (url.origin === api.origin && url.pathname === '/api/staff/bookings' && request.method() === 'GET') {
          assert.equal(request.headers().authorization, 'Bearer fixture-token');
          pendingCalls += 1;
          if (pendingPhase === 'initial') {
            await delayed;
            return route.fulfill({ status: 500, json: { error: 'Fixture failure' } }).catch(() => {});
          }
          if (pendingPhase === 'malformed') return route.fulfill({ json: {} });
          if (pendingPhase === 'invalid') return route.fulfill({ json: list([null]) });
          if (pendingPhase === 'duplicates') return route.fulfill({ json: list([booking, booking]) });
          if (pendingPhase === 'blank-id') return route.fulfill({ json: list([{ ...booking, id: ' ' }]) });
          if (pendingPhase === 'reversed') return route.fulfill({ json: list([{ ...booking, ends_at: booking.starts_at }]) });
          if (pendingPhase === 'invalid-name') return route.fulfill({ json: list([{ ...booking, resources: { name: {} } }]) });
          if (pendingPhase === 'wrong-size') return route.fulfill({ json: { ...list([booking]), page_size: 10 } });
          if (pendingPhase === 'too-many') return route.fulfill({ json: list(Array.from({ length: 21 }, (_, index) => ({ ...booking, id: 'booking-' + index }))) });
          const page = Number(url.searchParams.get('page'));
          if (pendingPhase === 'paginated') return route.fulfill({ json: list([booking], page, 41, page < 3) });
          if (pendingPhase === 'shrunk') return route.fulfill({ json: list(page === 1 ? [{ ...booking, id: 'fixture-remaining' }] : [], page, 20, false) });
          return route.fulfill({ json: list(pendingPhase === 'empty' ? [] : [booking]) });
        }
        if (url.origin === api.origin && url.pathname === '/api/staff/dashboard/booking-decisions' && request.method() === 'GET') {
          assert.equal(request.headers().authorization, 'Bearer fixture-token');
          historyCalls += 1;
          if (historyPhase === 'error') return route.fulfill({ status: 500, json: { error: 'Fixture history failure' } });
          if (historyPhase === 'malformed') return route.fulfill({ json: {} });
          if (historyPhase === 'invalid-reviewer') return route.fulfill({ json: list([{ ...booking, status: 'approved', reviewer: { full_name: {} } }], Number(url.searchParams.get('page')), 21) });
          if (historyPhase === 'invalid-review-date') return route.fulfill({ json: list([{ ...booking, status: 'approved', reviewed_at: 'invalid' }], Number(url.searchParams.get('page')), 21) });
          const page = Number(url.searchParams.get('page'));
          if (historyPhase === 'empty-page' && page === 2) return route.fulfill({ json: list([], page, 20, false) });
          return route.fulfill({ json: list([{ ...booking, id: 'fixture-history-' + page, status: 'approved',
            resources: { name: 'History room ' + page } }], page, 21, page === 1) });
        }
        if (url.origin === api.origin && url.pathname === '/api/staff/bookings/fixture-booking' && request.method() === 'PATCH') {
          assert.deepEqual(request.postDataJSON(), { status: 'approved' });
          decisions += 1;
          pendingPhase = pendingPhase === 'paginated' ? 'shrunk' : 'empty';
          return route.fulfill({ json: { ...booking, status: 'approved' } });
        }
        if (request.method() !== 'GET' || url.origin !== base.origin || url.pathname.startsWith('/api/')) return route.abort();
        return route.continue();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(10_000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(new URL('/staff/booking-requests', base).href, { waitUntil: 'domcontentloaded' });
      const pending = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Pending requests', exact: true }) });
      const history = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Booking history', exact: true }) });
      const pendingHeading = pending.getByRole('heading', { name: 'Pending requests' });
      const historyHeading = history.getByRole('heading', { name: 'Booking history' });
      const empty = pending.getByText('There are no pending booking requests.', { exact: false });
      const failure = pending.getByRole('alert').filter({ hasText: 'Unable to load pending booking requests.' });
      const retry = pending.getByRole('button', { name: 'Try again' });
      await pendingHeading.waitFor();
      assert.equal(await empty.count(), 0, 'Pending request must not appear empty');
      await pending.getByRole('status').waitFor();
      await history.getByText('History room 1: approved', { exact: true }).waitFor();
      release();
      await failure.waitFor();
      assert.equal(await empty.count(), 0);
      const historyBeforeRetry = historyCalls;
      for (const phase of ['malformed', 'invalid', 'duplicates', 'blank-id', 'reversed', 'invalid-name', 'wrong-size', 'too-many']) {
        pendingPhase = phase;
        await retry.press('Enter');
        await failure.waitFor();
        assert.equal(await empty.count(), 0);
        assert.equal(await pending.getByRole('button', { name: 'Approve', exact: true }).count(), 0);
        assert.equal(await history.getByText('History room 1: approved', { exact: true }).count(), 1);
      }
      pendingPhase = 'populated';
      await retry.press('Enter');
      await pending.getByRole('heading', { name: 'Fixture room' }).waitFor();
      assert.equal(await pendingHeading.evaluate((element) => element === document.activeElement), true);
      assert.equal(historyCalls, historyBeforeRetry, 'Only failed list should retry');
      const pendingBeforePage = pendingCalls;
      historyPhase = 'error';
      await history.getByRole('button', { name: 'Next' }).press('Enter');
      const historyFailure = history.getByRole('alert').filter({ hasText: 'Unable to load booking history.' });
      await historyFailure.waitFor();
      assert.equal(await history.getByText('No booking decisions have been recorded.', { exact: false }).count(), 0);
      assert.equal(await pending.getByRole('heading', { name: 'Fixture room' }).count(), 1);
      for (const phase of ['malformed', 'invalid-reviewer', 'invalid-review-date']) {
        historyPhase = phase;
        await history.getByRole('button', { name: 'Try again' }).press('Enter');
        await historyFailure.waitFor();
        assert.equal(await pending.getByRole('heading', { name: 'Fixture room' }).count(), 1);
      }
      historyPhase = 'ready';
      await history.getByRole('button', { name: 'Try again' }).press('Enter');
      await history.getByText('History room 2: approved', { exact: true }).waitFor();
      assert.equal(await historyHeading.evaluate((element) => element === document.activeElement), true);
      assert.equal(pendingCalls, pendingBeforePage, 'History pagination should not refetch pending');
      await pending.getByRole('button', { name: 'Approve', exact: true }).click();
      await empty.waitFor();
      await history.getByText('History room 2: approved', { exact: true }).waitFor();
      assert.equal(decisions, 1);
      assert.ok(historyCalls > historyBeforeRetry + 3, 'Successful decision refreshes both lists');
      assert.equal(await page.getByRole('button', { name: 'Export booking history' }).count(), 0, 'Staff export remains unavailable');
      await history.getByRole('button', { name: 'Previous' }).press('Enter');
      await history.getByText('History room 1: approved', { exact: true }).waitFor();
      historyPhase = 'empty-page';
      await history.getByRole('button', { name: 'Next' }).press('Enter');
      await history.getByText('No booking decisions on this page.', { exact: false }).waitFor();
      assert.equal(await history.getByRole('navigation', { name: 'Pagination' }).getByText('Page 2 is outside the current range.', { exact: true }).count(), 1);
      assert.equal(await history.getByRole('button', { name: 'Next' }).isDisabled(), true);
      await history.getByRole('button', { name: 'Previous' }).press('Enter');
      await history.getByText('History room 1: approved', { exact: true }).waitFor();
      assert.deepEqual(errors, []);
      pendingPhase = 'paginated';
      historyPhase = 'ready';
      await page.reload({ waitUntil: 'domcontentloaded' });
      await pending.getByText('Page 1 of 3', { exact: true }).waitFor();
      await pending.getByRole('button', { name: 'Next' }).press('Enter');
      await pending.getByText('Page 2 of 3', { exact: true }).waitFor();
      await pending.getByRole('button', { name: 'Next' }).press('Enter');
      await pending.getByText('Page 3 of 3', { exact: true }).waitFor();
      await pending.getByRole('button', { name: 'Approve', exact: true }).press('Enter');
      await pending.getByText('Page 3 is outside the current range.', { exact: true }).waitFor();
      assert.equal(await pending.getByRole('status').filter({ hasText: 'Booking decision saved.' }).count(), 1);
      assert.equal(await pending.getByRole('button', { name: 'Next' }).isDisabled(), true);
      await pending.getByRole('button', { name: 'Previous' }).press('Enter');
      await pending.getByText('Page 1 of 1', { exact: true }).waitFor();
      assert.equal(await pendingHeading.evaluate((element) => element === document.activeElement), true);
      assert.equal(decisions, 2);
      assert.deepEqual(errors, []);
      console.log(`Staff pending page shrink at ${width}px: decision receipt, direct Previous recovery and keyboard focus passed`);
      console.log(`Staff booking queue at ${width}px: independent loading, failure, retry, pagination and decision refresh passed`);
    } finally {
      release();
      await context.close();
    }
  }
} finally {
  await browser.close();
}
