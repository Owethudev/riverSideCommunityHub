import assert from 'node:assert/strict';
import console from 'node:console';
import { readFile } from 'node:fs/promises';
import process from 'node:process';
import { URL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';

const base = new URL(process.env.RIVERSIDE_BROWSER_URL ?? 'http://localhost:5173');
const api = new URL(process.env.RIVERSIDE_BROWSER_API_URL ?? base.href);
assert.ok([base, api].every((url) => ['localhost', '127.0.0.1'].includes(url.hostname)), 'Use a local fixture only');
const csv = '"Booking ID","Resource","Member","Cellphone","Starts","Ends","Status","Created","Reviewed"\n"fixture","Hall, ""A""","\'=1+1","\'+27000000000","2030-09-10T10:00:00Z","2030-09-10T11:00:00Z","pending","2030-09-01T10:00:00Z",""';
const browser = await chromium.launch({
  ...(process.env.RIVERSIDE_CHROMIUM_PATH ? { executablePath: process.env.RIVERSIDE_CHROMIUM_PATH } : {}),
});
try {
  for (const width of [390, 1280]) {
    for (const role of ['staff', 'admin']) {
      const context = await browser.newContext({ viewport: { width, height: 850 }, serviceWorkers: 'block', acceptDownloads: true });
      let exports = 0;
      let phase = 'initial';
      let release;
      let delayed = Promise.resolve();
      const defer = () => { delayed = new Promise((resolve) => { release = resolve; }); };
      const waitForExports = async (count) => {
        for (let attempt = 0; attempt < 100 && exports < count; attempt += 1) await delay(50);
        assert.equal(exports, count);
      };
      try {
        await context.route('**/*', async (route) => {
          const request = route.request();
          const url = new URL(request.url());
          if (url.origin === base.origin && url.pathname === '/src/auth/AuthContext.tsx') {
            return route.fulfill({ contentType: 'text/javascript', body: `
              const auth = { session: { access_token: 'fixture-token' }, user: { id: 'fixture-user' }, role: ${JSON.stringify(role)}, loading: false };
              export const useAuth = () => auth;
              export const AuthProvider = ({ children }) => children;
            ` });
          }
          if (url.origin === api.origin && request.method() === 'GET') {
            if (url.pathname === '/api/resources') return route.fulfill({ json: { items: [] } });
            if (['/api/staff/bookings', '/api/staff/dashboard/booking-decisions'].includes(url.pathname)) {
              assert.equal(request.headers().authorization, 'Bearer fixture-token');
              return route.fulfill({ json: { items: [], page: 1, page_size: 20, total: 0, has_more: false } });
            }
            if (url.pathname === '/api/staff/bookings/export.csv') {
              assert.equal(request.headers().authorization, 'Bearer fixture-token');
              exports += 1;
              await delayed;
              if (phase === 'json') return route.fulfill({ json: { error: 'Unexpected response' } }).catch(() => {});
              return route.fulfill({ contentType: 'text/csv', body: csv }).catch(() => {});
            }
          }
          if (request.method() !== 'GET' || url.origin !== base.origin || url.pathname.startsWith('/api/')) return route.abort();
          return route.continue();
        });
        const page = await context.newPage();
        page.setDefaultTimeout(10_000);
        await page.goto(new URL('/staff/booking-requests', base).href);
        await page.getByText('There are no pending booking requests.').waitFor();
        const button = page.getByRole('button', { name: 'Export booking history' });
        if (role === 'staff') {
          assert.equal(await button.count(), 0);
          assert.equal(exports, 0);
        } else {
          const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
          assert.equal(download.suggestedFilename(), 'riverside-booking-history.csv');
          assert.equal(await readFile(await download.path(), 'utf8'), csv);
          assert.equal(exports, 1);
          // A delayed export must not start twice or download a non-CSV response.
          phase = 'json';
          const invalidDownloads = [];
          const countInvalidDownload = (file) => invalidDownloads.push(file);
          page.on('download', countInvalidDownload);
          defer();
          await button.evaluate((element) => { element.click(); element.click(); });
          await waitForExports(2);
          assert.equal(await page.getByRole('button', { name: 'Exporting booking history...' }).isDisabled(), true);
          release();
          await page.getByRole('alert').filter({ hasText: 'Unable to export booking history.' }).waitFor();
          assert.equal(exports, 2);
          assert.equal(invalidDownloads.length, 0);
          page.off('download', countInvalidDownload);
          phase = 'retry';
          const [retryDownload] = await Promise.all([page.waitForEvent('download'), button.click()]);
          assert.equal(await readFile(await retryDownload.path(), 'utf8'), csv);
          assert.equal(exports, 3);
          assert.equal(await page.getByRole('alert').count(), 0);

          // Leaving the admin page before a response must not download its old data.
          const lateDownloads = [];
          page.on('download', (file) => lateDownloads.push(file));
          defer();
          await button.click();
          await waitForExports(4);
          await page.locator('a[href="/facilities"]').first().evaluate((link) => link.click());
          await page.getByRole('heading', { name: 'Facilities and equipment', exact: true }).waitFor();
          release();
          await delay(500);
          assert.equal(lateDownloads.length, 0);
        }
        console.log(`Booking export at ${width}px: ${role} permission and download behavior passed`);
      } finally {
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
}
