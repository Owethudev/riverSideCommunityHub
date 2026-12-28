/* global document:readonly */
import assert from 'node:assert/strict';
import console from 'node:console';
import process from 'node:process';
import { URL } from 'node:url';
import { chromium } from 'playwright';

const base = new URL(process.env.RIVERSIDE_BROWSER_URL ?? 'http://localhost:5173');
const browser = await chromium.launch({
  ...(process.env.RIVERSIDE_CHROMIUM_PATH
    ? { executablePath: process.env.RIVERSIDE_CHROMIUM_PATH }
    : {}),
  ...(process.env.RIVERSIDE_BROWSER_PROXY
    ? { proxy: { server: process.env.RIVERSIDE_BROWSER_PROXY } }
    : {}),
});
const cases = [
  {
    path: '/',
    api: '/api/events',
    heading: 'Upcoming community events',
    error: 'Could not load upcoming events.',
    empty: 'No upcoming events have been posted yet.',
  },
  {
    path: '/facilities',
    api: '/api/resources',
    heading: 'Facilities and equipment',
    error: 'Could not load facilities.',
    empty: 'No resources are currently available.',
  },
];

try {
  for (const width of [390, 1280]) {
    for (const item of cases) {
      const context = await browser.newContext({
        viewport: { width, height: 850 },
        ignoreHTTPSErrors: Boolean(process.env.RIVERSIDE_BROWSER_PROXY),
      });
      try {
        const page = await context.newPage();
        page.setDefaultTimeout(8_000);
        await page.clock.install();
        let requests = 0;
        let autoRecovery = false;
        let release = () => {};
        const delayedResponse = new Promise((resolve) => { release = resolve; });
        await page.route('**/*', async (route) => {
          const request = route.request();
          const url = new URL(request.url());
          if (request.method() !== 'GET') return route.abort();
          if (url.pathname === item.api) {
            requests += 1;
            const headers = { 'access-control-allow-origin': base.origin };
            if (requests === 1) return route.fulfill({ status: autoRecovery ? 503 : 500, headers });
            await delayedResponse;
            return route.fulfill({ json: { items: [] }, headers });
          }
          return url.origin === base.origin ? route.continue() : route.abort();
        });
        await page.goto(new URL(item.path, base).href);
        const heading = page.getByRole('heading', { name: item.heading, exact: true });
        const retry = page.getByRole('button', { name: 'Try again', exact: true });
        await page.getByRole('alert').filter({ hasText: item.error }).waitFor();
        assert.equal(await heading.evaluate((el) => el === document.activeElement), false);
        await retry.focus();
        await retry.press('Enter');
        await page.getByRole('status').filter({ hasText: 'Loading...' }).waitFor();
        try {
          assert.equal(await heading.evaluate((el) => el === document.activeElement), true,
            'Keyboard focus should stay by the list while it retries');
          assert.equal(await page.locator('.state--empty').filter({ hasText: item.empty }).isVisible(), false);
          const slowMessage = page.getByRole('status').filter({ hasText: 'The server may be starting up.' });
          assert.equal(await slowMessage.count(), 0);
          await page.clock.runFor(8_500);
          assert.equal(await slowMessage.isVisible(), true, 'Explain the delay while the request is still pending');
          assert.equal(requests, 2);
        } finally {
          release();
        }
        await page.locator('.state--empty').filter({ hasText: item.empty }).waitFor();
        assert.equal(await heading.evaluate((el) => el === document.activeElement), true);
        assert.equal(await retry.isVisible(), false);
        assert.equal(await page.getByRole('status').filter({ hasText: 'The server may be starting up.' }).count(), 0);
        assert.equal(requests, 2);
        console.log(`Public retry keeps focus: ${item.path} at ${width}px`);

        autoRecovery = true;
        requests = 0;
        await page.reload();
        await page.getByRole('status').filter({ hasText: 'Loading...' }).waitFor();
        await page.locator('.state--empty').filter({ hasText: item.empty }).waitFor({ timeout: 12_000 });
        assert.equal(requests, 2, 'A temporary gateway failure should recover without a click');
        assert.equal(await retry.isVisible(), false);
        console.log(`Public cold start recovers automatically: ${item.path} at ${width}px`);
      } finally {
        await context.close();
      }
    }
  }
  // The listing renderer must recover from structurally invalid successful responses too.
  for (const width of [390, 1280]) {
    for (const item of cases) {
      const context = await browser.newContext({ viewport: { width, height: 850 }, serviceWorkers: 'block' });
      const valid = item.api === '/api/events'
        ? { id: 'fixture-event', title: 'Fixture workshop', starts_at: '2030-07-01T11:00:00+02:00', venue: 'Fixture venue', poster_url: null }
        : { id: 'fixture-room', name: 'Fixture room', kind: 'room', capacity: 24, description: null, approval_required: true };
      const invalid = item.api === '/api/events' ? { ...valid, starts_at: 'not a date' } : { ...valid, approval_required: 'false' };
      const responses = [[null], [valid, invalid], [valid, valid], [valid]];
      let phase = 0;
      let requests = 0;
      let writes = 0;
      try {
        await context.route('**/*', async (route) => {
          const request = route.request();
          const url = new URL(request.url());
          if (request.method() !== 'GET') { writes += 1; return route.abort(); }
          if (url.pathname === item.api) {
            requests += 1;
            return route.fulfill({ headers: { 'access-control-allow-origin': base.origin }, json: { items: responses[phase] } });
          }
          return url.origin === base.origin ? route.continue() : route.abort();
        });
        const page = await context.newPage();
        page.setDefaultTimeout(5000);
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.goto(new URL(item.path, base).href, { waitUntil: 'domcontentloaded' });
        const heading = page.getByRole('heading', { name: item.heading, exact: true });
        const error = page.getByRole('alert').filter({ hasText: item.error });
        const retry = page.getByRole('button', { name: 'Try again', exact: true });
        const card = page.getByRole('heading', { name: valid.title ?? valid.name, exact: true });
        await error.waitFor();
        const initialReads = requests;
        for (phase = 1; phase < responses.length - 1; phase += 1) {
          await retry.press('Enter');
          await error.waitFor();
          assert.equal(await page.locator('.state--empty').count(), 0);
          assert.equal(await card.count(), 0);
          assert.equal(await heading.evaluate((el) => el === document.activeElement), true);
        }
        await retry.press('Enter');
        await card.waitFor();
        assert.equal(await error.count(), 0);
        assert.equal(await retry.count(), 0);
        assert.equal(await heading.evaluate((el) => el === document.activeElement), true);
        assert.equal(requests, initialReads + 3);
        assert.equal(writes, 0);
        assert.deepEqual(errors, []);
        console.log(`Public catalogue malformed response recovery at ${width}px: ${item.path} passed`);
      } finally {
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
}
