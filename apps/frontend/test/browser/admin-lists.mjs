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
  for (const width of [320, 390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 850 }, serviceWorkers: 'block' });
    let release = () => {};
    let started = () => {};
    let wait = Promise.resolve();
    let observed = Promise.resolve();
    const postpone = () => {
      wait = new Promise((resolve) => { release = resolve; });
      observed = new Promise((resolve) => { started = resolve; });
    };
    postpone();
    let phase = 'initial';
    const member = { id: 'fixture-member', email: null, full_name: 'Fixture member', role: 'member', membership_expires_at: '2030-01-01T10:00:00Z' };
    const longEmail = 'long.community.member.name@example.test';
    const donor = { id: 'fixture-donor', email: longEmail, created_at: '2026-12-01T10:00:00Z' };
    const reads = [];
    try {
      await context.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === base.origin && url.pathname === '/src/auth/AuthContext.tsx') {
          return route.fulfill({ contentType: 'text/javascript', body: `
            const auth = { session: { access_token: 'fixture-token', user: { id: 'fixture-user' } }, user: { id: 'fixture-user' }, role: 'admin', loading: false };
            export const useAuth = () => auth;
            export const AuthProvider = ({ children }) => children;
          ` });
        }
        if (url.origin === api.origin && ['/api/admin/members', '/api/admin/donation-interests'].includes(url.pathname) && request.method() === 'GET') {
          assert.equal(request.headers().authorization, 'Bearer fixture-token');
          const pg = Number(url.searchParams.get('page'));
          const isMember = url.pathname.endsWith('/members');
          reads.push({ route: url.pathname, page: pg, search: url.searchParams.get('search'), role: url.searchParams.get('role') });
          const list = (items, page = pg, total = items.length) => ({ items, page, page_size: 20, total, has_more: page * 20 < total });
          if (phase === 'initial') {
            started();
            await wait;
            return route.fulfill({ status: 503, json: { error: 'Fixture failure' } }).catch(() => {});
          }
          if (phase === 'malformed') return route.fulfill({ json: {} });
          if (phase === 'null-item') return route.fulfill({ json: list([null]) });
          if (phase === 'wrong-page') return route.fulfill({ json: list([isMember ? member : donor], pg + 1) });
          if (phase === 'bad-row') return route.fulfill({ json: list([{ ...(isMember ? member : donor), ...(isMember ? { membership_expires_at: 'invalid' } : { email: 123 }) }]) });
          if (phase === 'race' && url.searchParams.get('search') === 'old') {
            started();
            await wait;
            return route.fulfill({ json: list([{ ...member, full_name: 'Old filter result' }]) }).catch(() => {});
          }
          if (phase === 'long-content' && isMember) return route.fulfill({ json: list([{ ...member, email: longEmail }]) });
          if (phase === 'empty' || pg === 2) return route.fulfill({ json: list([], pg, pg === 2 ? 20 : 0) });
          const row = isMember && url.searchParams.get('search') === 'new' ? { ...member, full_name: 'New filter result' } : isMember ? member : donor;
          return route.fulfill({ json: list([row], pg, 21) });
        }
        if (request.method() !== 'GET' || url.origin !== base.origin || url.pathname.startsWith('/api/')) return route.abort();
        return route.continue();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(8_000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(new URL('/staff/members', base).href, { waitUntil: 'domcontentloaded' });
      const heading = page.getByRole('heading', { name: 'Members', exact: true, level: 1 });
      const search = page.getByLabel('Search names');
      const filter = page.getByLabel('Filter by role');
      const apply = page.getByRole('button', { name: 'Apply filters' });
      const retry = page.getByRole('button', { name: 'Try again' });
      const alert = page.getByRole('alert');
      await observed;
      await heading.waitFor({ timeout: 2_000 });
      assert.ok(await search.isVisible());
      await page.getByRole('status').waitFor();
      release();
      await alert.waitFor();
      assert.equal(await page.getByText('No members found.', { exact: false }).count(), 0);
      for (const invalid of ['malformed', 'null-item', 'wrong-page', 'bad-row']) {
        phase = invalid;
        await retry.press('Enter');
        await alert.waitFor();
        assert.equal(await page.getByText('No members found.', { exact: false }).count(), 0);
      }
      phase = 'ready';
      await retry.press('Enter');
      await page.getByRole('cell', { name: /Fixture member$/ }).waitFor();
      assert.equal(await heading.evaluate((element) => element === document.activeElement), true);
      await page.getByRole('cell', { name: /Unavailable$/ }).waitFor();
      await page.getByRole('button', { name: 'Next' }).press('Enter');
      await page.getByText('No members on this page.', { exact: false }).waitFor();
      await page.getByRole('button', { name: 'Previous' }).press('Enter');
      await page.getByRole('cell', { name: /Fixture member$/ }).waitFor();
      phase = 'race';
      postpone();
      await search.fill('old');
      await apply.click();
      await observed;
      assert.equal(await page.getByRole('cell', { name: /Fixture member$/ }).count(), 0);
      await search.fill('new');
      await apply.click();
      await page.getByRole('cell', { name: /New filter result$/ }).waitFor();
      release();
      assert.equal(await page.getByRole('cell', { name: /Old filter result$/ }).count(), 0);
      await filter.selectOption('member');
      await page.getByRole('cell', { name: /New filter result$/ }).waitFor();
      assert.ok(reads.some((read) => read.search === 'new' && read.role === 'member' && read.page === 1));
      const assertLongEmailFits = async () => {
        const cell = page.getByRole('cell', { name: longEmail });
        await cell.waitFor();
        const bounds = await cell.evaluate((element) => {
          const range = document.createRange();
          range.selectNodeContents(element);
          const rect = element.getBoundingClientRect();
          return {
            cellLeft: rect.left, cellRight: rect.right,
            clientWidth: element.clientWidth, scrollWidth: element.scrollWidth,
            textRects: Array.from(range.getClientRects(), (textRect) => ({ left: textRect.left, right: textRect.right })),
          };
        });
        assert.ok(bounds.scrollWidth <= bounds.clientWidth + 1, 'A table cell must not hide part of a valid email address');
        assert.ok(bounds.textRects.every((rect) => rect.left >= bounds.cellLeft - 1 && rect.right <= bounds.cellRight + 1 && rect.right <= width), 'Every line of the email must fit inside its card and the viewport');
      };
      phase = 'long-content';
      await apply.click();
      await assertLongEmailFits();
      phase = 'malformed';
      await page.goto(new URL('/staff/donations', base).href, { waitUntil: 'domcontentloaded' });
      const donorHeading = page.getByRole('heading', { name: 'Donation-drive interests', exact: true });
      await donorHeading.waitFor();
      await alert.waitFor();
      assert.equal(await page.getByText('No donation-drive interests yet.', { exact: false }).count(), 0);
      phase = 'null-item';
      await retry.press('Enter');
      await alert.waitFor();
      phase = 'ready';
      await retry.press('Enter');
      await page.getByRole('cell', { name: donor.email }).waitFor();
      await assertLongEmailFits();
      assert.equal(await donorHeading.evaluate((element) => element === document.activeElement), true);
      await page.getByRole('button', { name: 'Next' }).press('Enter');
      await page.getByText('No donation-drive interests on this page.', { exact: false }).waitFor();
      await page.getByRole('button', { name: 'Previous' }).press('Enter');
      await page.getByRole('cell', { name: donor.email }).waitFor();
      assert.deepEqual(errors, []);
      console.log(`Admin email layout at ${width}px: complete member and donation email addresses passed`);
      console.log(`Admin lists at ${width}px: visible loading, malformed responses, filter races, recovery and empty-page navigation passed`);
    } finally {
      release();
      await context.close();
    }
  }
} finally {
  await browser.close();
}
