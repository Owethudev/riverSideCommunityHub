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
  'access-control-allow-methods': 'GET, OPTIONS',
  'access-control-allow-headers': 'authorization',
};
const browser = await chromium.launch({
  ...(process.env.RIVERSIDE_CHROMIUM_PATH ? { executablePath: process.env.RIVERSIDE_CHROMIUM_PATH } : {}),
});
try {
  for (const [width, path, items] of [
    [390, '/member/bookings', []],
    [1280, '/member/bookings/new', [{
      id: 'fixture-booking', starts_at: '2030-07-01T11:00:00Z', ends_at: '2030-07-01T12:00:00Z',
      status: 'pending', resource: { name: 'Fixture Room' },
    }]],
  ]) {
    const context = await browser.newContext({ viewport: { width, height: 850 }, serviceWorkers: 'block' });
    let releaseFirst = () => {};
    let releaseRetry = () => {};
    const initial = new Promise((resolve) => { releaseFirst = resolve; });
    const retry = new Promise((resolve) => { releaseRetry = resolve; });
    let retryRequested = false;
    let retryReads = 0;
    try {
      await context.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === api.origin && url.pathname.startsWith('/api/')) {
          if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
          if (request.method() !== 'GET') return route.abort();
        } else if (request.method() !== 'GET' || url.origin !== base.origin) return route.abort();
        if (url.pathname === '/src/auth/AuthContext.tsx') {
          return route.fulfill({ contentType: 'text/javascript', body: `
            const auth = { session: { access_token: 'fixture-token' }, user: { id: 'fixture-user' }, role: 'member', loading: false };
            export const useAuth = () => auth;
            export const AuthProvider = ({ children }) => children;
          ` });
        }
        if (url.pathname === '/api/resources') {
          return route.fulfill({ headers, json: { items: [{ id: 'room', name: 'Fixture Room' }] } });
        }
        if (url.pathname === '/api/bookings') {
          assert.equal(request.headers().authorization, 'Bearer fixture-token');
          if (!retryRequested) {
            await initial;
            return route.fulfill({ headers, status: 503, json: { error: 'Booking service fixture unavailable' } });
          }
          retryReads += 1;
          await retry;
          return route.fulfill({ headers, json: { items, total: items.length, page: 1, page_size: 20, has_more: false } });
        }
        return route.continue();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      await page.goto(new URL(path, base).href, { waitUntil: 'domcontentloaded' });
      const section = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Booking history' }) });
      const heading = section.getByRole('heading', { name: 'Booking history' });
      const loading = section.getByRole('status').filter({ hasText: 'Loading...' });
      const empty = section.locator('.state--empty').filter({ hasText: 'You have no bookings.' });
      await heading.waitFor();
      assert.equal(await empty.count(), 0, 'Pending history cannot claim an empty list');
      await loading.waitFor();
      releaseFirst();
      await section.getByRole('alert').filter({ hasText: 'Booking service fixture unavailable' }).waitFor();
      assert.equal(await empty.count(), 0, 'An unavailable list cannot claim an empty list');
      if (items.length) {
        const resource = page.getByRole('combobox', { name: 'Resource' });
        await resource.getByRole('option', { name: 'Fixture Room' }).waitFor({ state: 'attached' });
        assert.equal(await resource.isEnabled(), true, 'History failure must not block the resource catalogue');
        await resource.selectOption('room');
        await page.getByLabel('Notes').fill('Fixture draft');
      }
      retryRequested = true;
      await section.getByRole('button', { name: 'Try again' }).press('Enter');
      await loading.waitFor();
      assert.equal(await heading.evaluate((element) => element === document.activeElement), true);
      releaseRetry();
      if (items.length) {
        await section.getByRole('heading', { name: 'Fixture Room' }).waitFor();
        await section.getByRole('button', { name: 'Cancel request' }).waitFor();
        const resource = page.getByRole('combobox', { name: 'Resource' });
        assert.equal(await resource.inputValue(), 'room');
        assert.equal(await page.getByLabel('Notes').inputValue(), 'Fixture draft');
      } else {
        await empty.waitFor();
      }
      assert.equal(await section.getByRole('alert').count(), 0);
      assert.equal(retryReads, 1);
      console.log(`Booking history at ${width}px: pending, failure, keyboard retry and recovery passed`);
    } finally {
      releaseFirst();
      releaseRetry();
      await context.close();
    }
  }
  for (const width of [390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 850 }, serviceWorkers: 'block' });
    let resourceReads = 0;
    let resourcePhase = 'outage';
    let historyReads = 0;
    let writes = 0;
    let release = () => {};
    const pending = new Promise((resolve) => { release = resolve; });
    try {
      await context.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (request.method() === 'OPTIONS' && url.origin === api.origin) return route.fulfill({ status: 204, headers });
        if (request.method() !== 'GET') { writes += 1; return route.abort(); }
        if (url.origin !== base.origin && url.origin !== api.origin) return route.abort();
        if (url.pathname === '/src/auth/AuthContext.tsx') return route.fulfill({ contentType: 'text/javascript', body: `
          const auth = { session: { access_token: 'fixture-token' }, user: { id: 'fixture-user' }, role: 'member', loading: false };
          export const useAuth = () => auth;
          export const AuthProvider = ({ children }) => children;
        ` });
        if (url.pathname === '/api/bookings') {
          historyReads += 1;
          return route.fulfill({ headers, json: { items: [{ id: 'fixture-booking', starts_at: '2030-07-01T11:00:00Z', ends_at: '2030-07-01T12:00:00Z', status: 'pending', resource: { name: 'Existing booking' } }], total: 1, page: 1, page_size: 20, has_more: false } });
        }
        if (url.pathname === '/api/resources') {
          resourceReads += 1;
          if (resourcePhase === 'outage') { await pending; return route.fulfill({ headers, status: 503, json: { error: 'Fixture catalogue unavailable' } }).catch(() => {}); }
          if (resourcePhase === 'malformed') return route.fulfill({ headers, json: { items: [null] } });
          return route.fulfill({ headers, json: { items: [{ id: 'room', name: 'Fixture Room' }] } });
        }
        if (url.pathname.startsWith('/api/')) return route.abort();
        return route.continue();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      await page.goto(new URL('/member/bookings/new', base).href, { waitUntil: 'domcontentloaded' });
      const form = page.locator('form').filter({ has: page.getByRole('heading', { name: 'Request a booking' }) });
      const resource = form.getByRole('combobox', { name: 'Resource' });
      const submit = form.getByRole('button', { name: 'Submit request' });
      await page.getByRole('heading', { name: 'Existing booking' }).waitFor();
      await form.getByText('Loading resources…', { exact: true }).waitFor();
      assert.equal(await resource.isDisabled(), true);
      assert.equal(await submit.isDisabled(), true);
      await form.getByLabel('Notes').fill('Keep my draft');
      release();
      const error = form.getByRole('alert').filter({ hasText: 'Unable to load resources' });
      const retry = form.getByRole('button', { name: 'Retry resources' });
      await error.waitFor();
      const initialHistoryReads = historyReads;
      const initialResourceReads = resourceReads;
      resourcePhase = 'malformed';
      await retry.press('Enter');
      await error.waitFor();
      assert.equal(await resource.isDisabled(), true, 'Incomplete catalogue cannot enable booking');
      assert.equal(await submit.isDisabled(), true);
      assert.equal(await form.getByRole('heading', { name: 'Request a booking' }).evaluate((element) => element === document.activeElement), true);
      resourcePhase = 'ready';
      await retry.press('Enter');
      await resource.getByRole('option', { name: 'Fixture Room' }).waitFor({ state: 'attached' });
      assert.equal(await resource.isEnabled(), true);
      await resource.selectOption('room');
      assert.equal(await submit.isEnabled(), true);
      assert.equal(await form.getByLabel('Notes').inputValue(), 'Keep my draft');
      assert.equal(await page.getByRole('heading', { name: 'Existing booking' }).count(), 1);
      assert.equal(historyReads, initialHistoryReads, 'Resource retries must not refetch history');
      assert.equal(resourceReads, initialResourceReads + 2);
      assert.equal(writes, 0);
      console.log(`Independent booking resources at ${width}px: loading, failure, malformed response, recovery and retained history/draft passed`);
    } finally {
      release();
      await context.close();
    }
  }
  for (const width of [390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 850 }, serviceWorkers: 'block' });
    let writes = 0;
    let firstPageEmpty = false;
    try {
      await context.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (request.method() === 'OPTIONS' && url.origin === api.origin) return route.fulfill({ status: 204, headers });
        if (request.method() !== 'GET') { writes += 1; return route.abort(); }
        if (url.origin !== base.origin && url.origin !== api.origin) return route.abort();
        if (url.pathname === '/src/auth/AuthContext.tsx') return route.fulfill({ contentType: 'text/javascript', body: `
          const auth = { session: { access_token: 'fixture-token' }, user: { id: 'fixture-user' }, role: 'member', loading: false };
          export const useAuth = () => auth;
          export const AuthProvider = ({ children }) => children;
        ` });
        if (url.pathname === '/api/bookings') {
          assert.equal(request.headers().authorization, 'Bearer fixture-token');
          const pageNumber = Number(url.searchParams.get('page'));
          const items = pageNumber === 1 && !firstPageEmpty ? [{
            id: 'fixture-booking', starts_at: '2030-07-01T11:00:00Z', ends_at: '2030-07-01T12:00:00Z',
            status: 'pending', resource: { name: 'Fixture Room' },
          }] : [];
          return route.fulfill({ headers, json: { items, total: pageNumber === 1 && !firstPageEmpty ? 21 : 0, page: pageNumber, page_size: 20, has_more: pageNumber === 1 && !firstPageEmpty } });
        }
        if (url.pathname.startsWith('/api/')) return route.abort();
        return route.continue();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      await page.goto(new URL('/member/bookings', base).href, { waitUntil: 'domcontentloaded' });
      const history = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Booking history' }) });
      const heading = history.getByRole('heading', { name: 'Booking history' });
      const next = history.getByRole('button', { name: 'Next' });
      const previous = history.getByRole('button', { name: 'Previous' });
      await history.getByRole('heading', { name: 'Fixture Room' }).waitFor();
      assert.equal(await history.getByText('Page 1 of 2', { exact: true }).count(), 1);
      await next.press('Enter');
      await history.locator('.state--empty').filter({ hasText: 'No bookings on this page.' }).waitFor();
      assert.equal(await history.locator('.state--empty').filter({ hasText: 'You have no bookings.' }).count(), 0);
      assert.equal(await history.getByRole('navigation', { name: 'Pagination' }).getByText('Page 2 is outside the current range.', { exact: true }).count(), 1);
      assert.equal(await heading.evaluate((element) => element === document.activeElement), true);
      assert.equal(await previous.isEnabled(), true);
      assert.equal(await next.isDisabled(), true);
      await previous.press('Enter');
      await history.getByRole('heading', { name: 'Fixture Room' }).waitFor();
      assert.equal(await heading.evaluate((element) => element === document.activeElement), true);
      assert.equal(await previous.isDisabled(), true);
      assert.equal(await next.isEnabled(), true);
      firstPageEmpty = true;
      await next.press('Enter');
      await history.locator('.state--empty').filter({ hasText: 'No bookings on this page.' }).waitFor();
      await previous.press('Enter');
      await history.locator('.state--empty').filter({ hasText: 'You have no bookings.' }).waitFor();
      assert.equal(await history.getByRole('navigation', { name: 'Pagination' }).count(), 0);
      assert.equal(await writes, 0);
      console.log(`Member history pagination recovery at ${width}px: empty later page, keyboard Previous, truly empty first page passed`);
    } finally {
      await context.close();
    }
  }
  for (const [width, path] of [[390, '/member/bookings'], [1280, '/member/bookings/new']]) {
    const context = await browser.newContext({ viewport: { width, height: 850 }, serviceWorkers: 'block' });
    const valid = { id: 'fixture-booking', starts_at: '2030-07-01T11:00:00Z', ends_at: '2030-07-01T12:00:00Z', status: 'pending', resource: { name: 'Fixture Room' } };
    const receipt = { items: [valid], page: 1, page_size: 20, total: 1, has_more: false };
    const responses = [
      { ...receipt, items: [null] },
      { ...receipt, items: [{ ...valid, starts_at: 'not a date' }] },
      { ...receipt, items: [{ ...valid, status: 'unknown' }] },
      { ...receipt, items: [{ ...valid, resource: { name: {} } }] },
      { ...receipt, items: [valid, valid] },
      { ...receipt, page: 2 },
      { ...receipt, total: -1 },
      { ...receipt, has_more: 'false' },
      receipt,
    ];
    let phase = 0;
    let writes = 0;
    let resourceReads = 0;
    try {
      await context.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (request.method() === 'OPTIONS' && url.origin === api.origin) return route.fulfill({ status: 204, headers });
        if (request.method() !== 'GET') { writes += 1; return route.abort(); }
        if (url.origin !== base.origin && url.origin !== api.origin) return route.abort();
        if (url.pathname === '/src/auth/AuthContext.tsx') return route.fulfill({ contentType: 'text/javascript', body: `
          const auth = { session: { access_token: 'fixture-token' }, user: { id: 'fixture-user' }, role: 'member', loading: false };
          export const useAuth = () => auth;
          export const AuthProvider = ({ children }) => children;
        ` });
        if (url.pathname === '/api/bookings') return route.fulfill({ headers, json: responses[phase] });
        if (url.pathname === '/api/resources') {
          resourceReads += 1;
          return route.fulfill({ headers, json: { items: [{ id: 'room', name: 'Fixture Room' }] } });
        }
        if (url.pathname.startsWith('/api/')) return route.abort();
        return route.continue();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      await page.goto(new URL(path, base).href, { waitUntil: 'domcontentloaded' });
      const history = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Booking history' }) });
      const heading = history.getByRole('heading', { name: 'Booking history' });
      const error = history.getByRole('alert').filter({ hasText: 'The booking service returned an incomplete response.' });
      const retry = history.getByRole('button', { name: 'Try again' });
      await error.waitFor();
      if (path.endsWith('/new')) {
        await page.getByRole('combobox', { name: 'Resource' }).selectOption('room');
        await page.getByLabel('Notes').fill('Keep this fictional draft');
      }
      const initialResourceReads = resourceReads;
      for (phase = 1; phase < responses.length - 1; phase += 1) {
        await retry.press('Enter');
        await error.waitFor();
        assert.equal(await history.getByRole('button', { name: 'Cancel request' }).count(), 0);
        assert.equal(await history.locator('.state--empty').count(), 0);
        assert.equal(await heading.evaluate((element) => element === document.activeElement), true);
      }
      await retry.press('Enter');
      await history.getByRole('heading', { name: 'Fixture Room' }).waitFor();
      await history.getByRole('button', { name: 'Cancel request' }).waitFor();
      assert.equal(await error.count(), 0);
      assert.equal(await resourceReads, initialResourceReads);
      if (path.endsWith('/new')) {
        assert.equal(await page.getByRole('combobox', { name: 'Resource' }).inputValue(), 'room');
        assert.equal(await page.getByLabel('Notes').inputValue(), 'Keep this fictional draft');
      }
      assert.equal(writes, 0);
      console.log(`Member history malformed response recovery at ${width}px: eight invalid responses, retry, valid booking and retained draft passed`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
