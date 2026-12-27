/* global document:readonly, Event:readonly, Buffer:readonly */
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
    const context = await browser.newContext({ viewport: { width, height: 850 }, serviceWorkers: 'block', timezoneId: 'UTC' });
    let release;
    let delayed = Promise.resolve();
    let phase = 'rejected';
    let failRead = false;
    let reads = 0;
    const posts = [];
    let published = [];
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
        if (url.origin === api.origin && url.pathname === '/api/events') {
          if (request.method() === 'GET') {
            reads += 1;
            return failRead ? route.fulfill({ status: 500, json: { error: 'Fixture failure' } }) : route.fulfill({ json: { items: published } });
          }
          if (request.method() === 'POST') {
            assert.equal(request.headers().authorization, 'Bearer fixture-token');
            const body = request.postDataJSON();
            posts.push(body);
            await delayed;
            const receipt = { ...body, id: 'fixture-event', title: body.title.trim(), venue: body.venue.trim(), created_by: 'fixture-user' };
            if (phase === 'rejected') return route.fulfill({ status: 400, json: { error: 'Fixture rejected' } });
            if (phase === 'malformed') return route.fulfill({ status: 201, json: {} });
            if (phase === 'mismatched') return route.fulfill({ status: 201, json: { ...receipt, title: 'Wrong title' } });
            if (phase === 'server-error') return route.fulfill({ status: 503, json: { error: 'Fixture failure' } });
            if (phase === 'network') return route.abort();
            published = [receipt];
            return route.fulfill({ status: 201, json: receipt });
          }
        }
        if (request.method() !== 'GET' || url.origin !== base.origin || url.pathname.startsWith('/api/')) return route.abort();
        return route.continue();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(8_000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(new URL('/staff/dashboard', base).href, { waitUntil: 'domcontentloaded' });
      const form = page.locator('form').filter({ has: page.getByRole('heading', { name: 'Post a community event' }) });
      const list = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Posted events' }) });
      const name = form.getByLabel('Event name');
      const venue = form.getByLabel('Venue');
      const submit = form.locator('button[type=submit]');
      const success = form.getByText('Event posted successfully.', { exact: true });
      const resume = form.getByRole('button', { name: 'I checked the posted events' });
      await list.getByText('No upcoming community events have been posted.', { exact: false }).waitFor();
      await name.fill(' Fixture event ');
      await venue.fill(' Fixture venue ');
      await form.getByLabel('Starts', { exact: true }).fill('2030-07-01T10:00');
      const poster = form.getByLabel('Poster image');
      await poster.setInputFiles({ name: 'fixture-poster.png', mimeType: 'image/png', buffer: Buffer.from('synthetic fixture only') });
      const minimize = form.getByRole('button', { name: 'Minimize form' });
      const restore = page.getByRole('button', { name: 'Restore form', exact: true });
      await minimize.press('Enter');
      await restore.waitFor();
      assert.equal(await restore.evaluate((element) => element === document.activeElement), true, 'Minimizing must move focus to Restore');
      assert.equal(await poster.isVisible(), false);
      await restore.press('Enter');
      await minimize.waitFor();
      assert.equal(await minimize.evaluate((element) => element === document.activeElement), true, 'Restoring must return focus to Minimize');
      assert.equal(await poster.evaluate((element) => element.files?.[0]?.name), 'fixture-poster.png', 'Retain the native file selection');
      assert.equal(await name.inputValue(), ' Fixture event ');
      assert.equal(await venue.inputValue(), ' Fixture venue ');
      assert.equal(posts.length, 0);
      await poster.setInputFiles([]);
      console.log(`Event form disclosure at ${width}px: keyboard focus and draft/poster preserved`);
      delayed = new Promise((resolve) => { release = resolve; });
      await submit.click();
      await form.getByText('Submitting...', { exact: true }).waitFor();
      assert.ok(await submit.isDisabled());
      assert.ok(await name.isDisabled());
      assert.ok(await form.getByRole('heading').evaluate((element) => element === document.activeElement));
      assert.ok(await form.getByRole('button', { name: 'Minimize form' }).isDisabled());
      // Repeated programmatic submit while pending must not replay the request.
      await form.evaluate((element) => element.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
      release();
      await form.getByRole('alert').filter({ hasText: 'Fixture rejected' }).waitFor();
      assert.equal(posts.length, 1);
      assert.equal(await name.inputValue(), ' Fixture event ');
      assert.ok(await submit.isEnabled());
      for (const failure of ['malformed', 'mismatched', 'server-error', 'network']) {
        phase = failure;
        failRead = failure === 'malformed';
        const priorReads = reads;
        await submit.click();
        await form.getByRole('alert').filter({ hasText: 'Could not confirm event creation' }).waitFor();
        assert.equal(await success.count(), 0);
        assert.equal(await name.inputValue(), ' Fixture event ');
        assert.ok(await submit.isDisabled());
        if (failRead) {
          await list.getByRole('alert').waitFor();
          assert.ok(await resume.isDisabled());
          failRead = false;
          await list.getByRole('button', { name: 'Try again' }).click();
        }
        await list.getByText('No upcoming community events have been posted.', { exact: false }).waitFor();
        assert.ok(reads > priorReads, 'Refresh the list after ambiguous creation');
        assert.ok(await resume.isEnabled());
        await resume.click();
        assert.ok(await submit.isEnabled());
      }
      phase = 'success';
      await submit.click();
      await success.waitFor();
      await list.getByRole('heading', { name: 'Fixture event', exact: true }).waitFor();
      assert.equal(await name.inputValue(), '');
      assert.equal(await venue.inputValue(), '');
      assert.equal(posts.length, 6);
      assert.deepEqual(errors, []);
      console.log(`Staff event creation at ${width}px: pending lock, rejected retry, uncertain receipt and confirmed creation passed`);
    } finally {
      release?.();
      await context.close();
    }
  }
} finally {
  await browser.close();
}
