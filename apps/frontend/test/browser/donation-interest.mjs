/* global document:readonly, Event:readonly */
import assert from 'node:assert/strict';
import console from 'node:console';
import process from 'node:process';
import { URL } from 'node:url';
import { chromium } from 'playwright';

const base = new URL(process.env.RIVERSIDE_BROWSER_URL ?? 'http://localhost:5173');
assert.ok(['localhost', '127.0.0.1'].includes(base.hostname), 'Use a local fixture only');
const browser = await chromium.launch({
  ...(process.env.RIVERSIDE_CHROMIUM_PATH
    ? { executablePath: process.env.RIVERSIDE_CHROMIUM_PATH }
    : {}),
  ...(process.env.RIVERSIDE_BROWSER_PROXY
    ? { proxy: { server: process.env.RIVERSIDE_BROWSER_PROXY } }
    : {}),
});
const headers = {
  'access-control-allow-origin': base.origin,
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'content-type',
};

try {
  for (const [width, moveAway, incomplete] of [[390, false, { submitted: false }], [1280, false, {}], [1280, true, null]]) {
    const context = await browser.newContext({
      viewport: { width, height: 850 },
      ignoreHTTPSErrors: Boolean(process.env.RIVERSIDE_BROWSER_PROXY),
      serviceWorkers: 'block',
    });
    let release = () => {};
    const pending = new Promise((resolve) => { release = resolve; });
    let posts = 0;
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(12_000);
      await context.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.pathname === '/api/donations/interest') {
          if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
          if (request.method() !== 'POST') return route.abort();
          posts += 1;
          assert.deepEqual(request.postDataJSON(), { email: 'visitor@example.test', amount: '50' });
          if (posts === 1) return route.fulfill({ status: 503, headers, json: { message: 'Please try again.' } });
          if (posts === 2) return route.fulfill({ status: 200, headers, json: incomplete });
          await pending;
          return route.fulfill({ headers, json: { submitted: true } });
        }
        return request.method() === 'GET' && url.origin === base.origin ? route.continue() : route.abort();
      });
      await page.goto(new URL('/donation-drive', base).href, { waitUntil: 'domcontentloaded' });
      const email = page.getByLabel('Email address', { exact: true });
      const amount = page.getByLabel('Pledged amount (R)', { exact: true });
      const submit = page.getByRole('button', { name: 'Submit interest', exact: true });
      await submit.press('Enter');
      assert.equal(await email.evaluate((el) => el === document.activeElement && !el.validity.valid), true);
      assert.equal(posts, 0);
      await email.fill('visitor@example.test');
      await amount.fill('50');
      await submit.press('Enter');
      await page.getByRole('alert').waitFor();
      assert.equal(await email.inputValue(), 'visitor@example.test');
      assert.equal(await amount.inputValue(), '50');
      assert.equal(posts, 1);
      assert.equal(await email.isEditable(), true, 'Email must be editable after failure');
      assert.equal(await amount.isEditable(), true, 'Amount must be editable after failure');

      await submit.press('Enter');
      const unconfirmed = page.getByRole('alert').filter({ hasText: 'Unable to confirm your donation interest' });
      const receipt = page.getByRole('status').filter({ hasText: 'Your interest has been sent' });
      await unconfirmed.or(receipt).waitFor();
      assert.equal(await receipt.count(), 0, 'Incomplete acknowledgement must not display a successful submission');
      assert.equal(await unconfirmed.isVisible(), true);
      assert.equal(await email.inputValue(), 'visitor@example.test');
      assert.equal(await amount.inputValue(), '50');
      assert.equal(await page.getByText('Your interest has been sent', { exact: false }).count(), 0);
      assert.equal(posts, 2);

      await page.locator('form').evaluate((form) => {
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      });
      const busy = page.getByRole('button', { name: 'Submitting...', exact: true });
      await busy.waitFor();
      assert.equal(await busy.isDisabled(), true);
      // A successful receipt belongs to the values sent, not newer unsent edits.
      await email.press('End');
      await email.press('x');
      await amount.press('End');
      await amount.press('5');
      assert.equal(await email.inputValue(), 'visitor@example.test', 'Do not allow email edits while the request is pending');
      assert.equal(await amount.inputValue(), '50', 'Do not allow amount edits while the request is pending');
      assert.equal(await email.isEditable(), false);
      assert.equal(await amount.isEditable(), false);
      await amount.press('Enter');
      assert.equal(posts, 3, 'Do not resubmit in the same tick or while a receipt is pending');
      const outside = page.getByRole('link', { name: 'Skip to main content', exact: true });
      if (moveAway) await outside.focus();
      release();
      const confirmation = page.getByRole('status').filter({ hasText: 'Your interest has been sent' });
      await confirmation.waitFor();
      assert.equal(await (moveAway ? outside : confirmation).evaluate((el) => el === document.activeElement), true);
      assert.equal(await email.count(), 0);
      assert.equal(posts, 3);
      console.log(`Donation interest at ${width}px: ${moveAway ? 'outside focus preserved' : 'confirmation focused'}, pending fields protected`);
    } finally {
      release();
      await context.close();
    }
  }
} finally {
  await browser.close();
}
