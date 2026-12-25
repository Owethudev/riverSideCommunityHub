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
    let responseDelay = Promise.resolve();
    let phase = 'conflict';
    let inQueue = true;
    let confirmedStatus = null;
    let decisions = 0;
    let queueReads = 0;
    let historyReads = 0;
    const booking = { id: 'fixture-booking', member_id: 'fixture-member', resource_id: 'fixture-room',
      starts_at: '2027-01-20T09:00:00Z', ends_at: '2027-01-20T10:00:00Z', status: 'pending',
      resources: { name: 'Fixture room' }, profiles: { full_name: 'Fixture member' } };
    const list = (items) => ({ items, page: 1, page_size: 20, total: items.length, has_more: false });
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
        if (url.origin === api.origin && request.method() === 'GET' && url.pathname === '/api/staff/bookings') {
          queueReads += 1;
          return route.fulfill({ json: list(inQueue ? [booking] : []) });
        }
        if (url.origin === api.origin && request.method() === 'GET' && url.pathname === '/api/staff/dashboard/booking-decisions') {
          historyReads += 1;
          return route.fulfill({ json: list(confirmedStatus ? [{ ...booking, status: confirmedStatus }] : []) });
        }
        if (url.origin === api.origin && request.method() === 'PATCH' && url.pathname === '/api/staff/bookings/fixture-booking') {
          assert.equal(request.headers().authorization, 'Bearer fixture-token');
          const { status } = request.postDataJSON();
          decisions += 1;
          await responseDelay;
          if (phase === 'conflict') return route.fulfill({ status: 409, json: { error: 'This booking conflicts with another active booking' } });
          if (phase === 'network') return route.abort();
          if (phase === 'server-error') return route.fulfill({ status: 503, json: { error: 'Fixture service error' } });
          if (phase === 'malformed') return route.fulfill({ json: { status } });
          if (phase === 'wrong-status') return route.fulfill({ json: { ...booking, status: status === 'approved' ? 'declined' : 'approved' } });
          inQueue = false;
          confirmedStatus = status;
          return route.fulfill({ json: { ...booking, status } });
        }
        if (request.method() !== 'GET' || url.origin !== base.origin || url.pathname.startsWith('/api/')) return route.abort();
        return route.continue();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(10_000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(new URL('/staff/booking-requests', base).href, { waitUntil: 'domcontentloaded' });
      const approve = page.getByRole('button', { name: 'Approve', exact: true });
      const reject = page.getByRole('button', { name: 'Reject', exact: true });
      const heading = page.getByRole('heading', { name: 'Pending requests', exact: true });
      await approve.waitFor();
      await page.getByText('No booking decisions have been recorded.', { exact: false }).waitFor();
      responseDelay = new Promise((resolve) => { release = resolve; });
      await approve.press('Enter');
      await page.getByRole('status').filter({ hasText: 'Saving booking decision' }).waitFor({ timeout: 2_000 });
      assert.equal(await approve.isDisabled(), true, 'Do not send a second approval while pending');
      assert.equal(await reject.isDisabled(), true, 'Do not race a rejection against a pending approval');
      assert.equal(await heading.evaluate((element) => element === document.activeElement), true);
      await reject.press('Enter');
      release();
      await page.getByRole('alert').filter({ hasText: 'This booking conflicts with another active booking' }).waitFor();
      assert.equal(decisions, 1);
      assert.equal(await approve.isEnabled(), true, 'Explicit rejection permits a deliberate retry');
      assert.equal(await approve.count(), 1);
      for (const failure of ['network', 'server-error', 'malformed', 'wrong-status']) {
        phase = failure;
        const reads = [queueReads, historyReads];
        await approve.click();
        await page.getByRole('alert').filter({ hasText: 'Could not confirm the booking decision' }).waitFor();
        await approve.waitFor();
        await page.getByText('No booking decisions have been recorded.', { exact: false }).waitFor();
        assert.ok(queueReads > reads[0], 'Refresh the pending queue after an ambiguous response');
        assert.ok(historyReads > reads[1], 'Refresh booking history after an ambiguous response');
        assert.equal(await page.getByText('Booking decision saved.', { exact: true }).count(), 0);
      }
      phase = 'success';
      await reject.click();
      await page.getByText('Booking decision saved.', { exact: true }).waitFor();
      await page.getByText('There are no pending booking requests.', { exact: false }).waitFor();
      await page.getByText('Fixture room: declined', { exact: true }).waitFor();
      assert.equal(decisions, 6);
      assert.deepEqual(errors, []);
      console.log(`Staff decision at ${width}px: in-flight lock, conflict retry, ambiguous/network recovery and confirmed rejection passed`);
    } finally {
      release?.();
      await context.close();
    }
  }
} finally {
  await browser.close();
}
