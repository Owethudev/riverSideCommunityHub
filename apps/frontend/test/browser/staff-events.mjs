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
    let resolveInitial;
    const initial = new Promise((resolve) => { resolveInitial = resolve; });
    let phase = 'initial';
    let posts = 0;
    let deletes = 0;
    const fixture = { id: 'fixture-event', title: 'Community workshop', starts_at: '2027-01-20T09:00:00Z', venue: 'Fixture venue' };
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
        if (url.origin === api.origin && url.pathname === '/api/events' && request.method() === 'GET') {
          if (phase === 'initial') {
            await initial;
            return route.fulfill({ status: 500, json: { error: 'Fixture failure' } }).catch(() => {});
          }
          if (phase === 'malformed') return route.fulfill({ json: {} });
          if (phase === 'null-record') return route.fulfill({ json: { items: [null] } });
          if (phase === 'error') return route.fulfill({ status: 500, json: { error: 'Fixture failure' } });
          return route.fulfill({ json: { items: phase === 'empty' ? [] : [fixture] } });
        }
        if (url.origin === api.origin && url.pathname === '/api/events' && request.method() === 'POST') {
          assert.equal(request.headers().authorization, 'Bearer fixture-token');
          posts += 1;
          phase = 'error';
          return route.fulfill({ status: 201, json: { ...request.postDataJSON(), id: 'created-fixture-event', created_by: 'fixture-user' } });
        }
        if (url.origin === api.origin && url.pathname === '/api/events/fixture-event' && request.method() === 'DELETE') {
          assert.equal(request.headers().authorization, 'Bearer fixture-token');
          deletes += 1;
          phase = 'empty';
          return route.fulfill({ status: 204 });
        }
        if (request.method() !== 'GET' || url.origin !== base.origin || url.pathname.startsWith('/api/')) return route.abort();
        return route.continue();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(8_000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(new URL('/staff/dashboard', base).href, { waitUntil: 'domcontentloaded' });
      const section = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Posted events', exact: true }) });
      const heading = section.getByRole('heading', { name: 'Posted events', exact: true });
      const empty = section.getByText('No upcoming community events have been posted.', { exact: false });
      const failure = section.getByRole('alert').filter({ hasText: 'Unable to load posted events.' });
      const retry = section.getByRole('button', { name: 'Try again', exact: true });
      await heading.waitFor();
      assert.equal(await empty.count(), 0, 'Pending event request must not appear empty');
      await section.getByRole('status').waitFor();
      resolveInitial();
      await failure.waitFor();
      assert.equal(await empty.count(), 0, 'Failed event request must not appear empty');
      for (const next of ['malformed', 'null-record']) {
        phase = next;
        await retry.press('Enter');
        await failure.waitFor();
        assert.equal(await empty.count(), 0);
      }
      phase = 'populated';
      await retry.press('Enter');
      await section.getByRole('heading', { name: fixture.title }).waitFor();
      assert.equal(await heading.evaluate((element) => element === document.activeElement), true);
      await page.getByLabel('Event name').fill('New fixture event');
      await page.getByLabel('Starts', { exact: true }).fill('2027-01-20T09:00');
      await page.getByLabel('Venue').fill('Fixture venue');
      await page.getByRole('button', { name: 'Post event', exact: true }).click();
      await page.getByText('Event posted successfully.', { exact: true }).waitFor();
      await failure.waitFor();
      assert.equal(await empty.count(), 0);
      assert.equal(await section.getByRole('button', { name: 'Delete event' }).count(), 0, 'Stale rows must not be actionable');
      phase = 'populated';
      await retry.press('Enter');
      await section.getByRole('heading', { name: fixture.title }).waitFor();
      await section.getByRole('button', { name: 'Delete event' }).click();
      await empty.waitFor();
      assert.equal(posts, 1);
      assert.equal(deletes, 1);
      assert.deepEqual(errors, []);
      console.log(`Staff events at ${width}px: loading, failure, invalid response, retry, post-refresh and delete passed`);
    } finally {
      resolveInitial();
      await context.close();
    }
  }
} finally {
  await browser.close();
}
