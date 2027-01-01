import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readMemberDashboard } from '../src/lib/memberDashboardRead.ts';

const url = 'https://example.test/api/notifications';
const stalled = (_url: string, { signal }: RequestInit) => new Promise<Response>((_resolve, reject) => {
  signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
});

test('a slow dashboard request times out without aborting the caller lifecycle', async (t) => {
  const caller = new AbortController();
  const mock = t.mock.method(globalThis, 'fetch', stalled);
  await assert.rejects(readMemberDashboard(url, 'token', caller.signal, 5), { name: 'AbortError' });
  assert.equal(caller.signal.aborted, false);
  assert.equal(mock.mock.calls.length, 1);
});

test('caller cancellation abandons a pending dashboard request', async (t) => {
  const caller = new AbortController();
  t.mock.method(globalThis, 'fetch', stalled);
  const request = readMemberDashboard(url, 'token', caller.signal, 60_000);
  caller.abort();
  await assert.rejects(request, { name: 'AbortError' });
});

test('the deadline covers a stalled HTTP response body as well', async (t) => {
  const caller = new AbortController();
  t.mock.method(globalThis, 'fetch', async (_url: string, { signal }: RequestInit) => new Response(new ReadableStream({
    start(controller) {
      signal?.addEventListener('abort', () => controller.error(signal.reason), { once: true });
    },
  })));
  await assert.rejects(readMemberDashboard(url, 'token', caller.signal, 5), { name: 'AbortError' });
  assert.equal(caller.signal.aborted, false);
});

test('success and explicit retry use their current token and return valid data', async (t) => {
  let attempts = 0;
  const mock = t.mock.method(globalThis, 'fetch', async () =>
    ++attempts === 1 ? new Response(JSON.stringify({ error: 'Unavailable' }), { status: 503 }) : Response.json({ items: [] }));
  const caller = new AbortController();
  await assert.rejects(readMemberDashboard(url, 'old-token', caller.signal, 1000), /Unavailable/);
  assert.deepEqual(await readMemberDashboard(url, 'new-token', caller.signal, 1000), { items: [] });
  assert.deepEqual(mock.mock.calls.map((call) => call.arguments[1].headers), [{ Authorization: 'Bearer old-token' }, { Authorization: 'Bearer new-token' }]);
});

test('an already abandoned read never starts a network request', async (t) => {
  const caller = new AbortController();
  caller.abort();
  const mock = t.mock.method(globalThis, 'fetch', stalled);
  await assert.rejects(readMemberDashboard(url, 'token', caller.signal), { name: 'AbortError' });
  assert.equal(mock.mock.calls.length, 0);
});

test('a non-aborted malformed response retains the original parsing failure', async (t) => {
  const caller = new AbortController();
  t.mock.method(globalThis, 'fetch', async () => new Response('broken', { status: 200 }));
  await assert.rejects(readMemberDashboard(url, 'token', caller.signal), /Request failed with HTTP 200/);
  assert.equal(caller.signal.aborted, false);
});
