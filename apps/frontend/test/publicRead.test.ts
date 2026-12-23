import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readPublicItems } from '../src/lib/publicRead.ts';

const options = {
  timeoutMs: 1000,
  errorMessage: 'Request failed',
  invalidMessage: 'Invalid response',
  delays: [0, 0, 0],
};
const url = 'https://example.test/api/resources';

test('transient network and gateway failures recover with the same authorization', async (t) => {
  let attempts = 0;
  const mock = t.mock.method(globalThis, 'fetch', async () => {
    attempts += 1;
    if (attempts === 1) throw new TypeError('Failed to fetch');
    if (attempts === 2) return new Response(null, { status: 503 });
    if (attempts === 3) return new Response(null, { status: 502 });
    return Response.json({ items: [{ id: 'one' }] });
  });
  assert.deepEqual(await readPublicItems(url, new AbortController().signal, {
    ...options, headers: { Authorization: 'Bearer fixture' },
  }), [{ id: 'one' }]);
  assert.equal(attempts, 4);
  for (const call of mock.mock.calls) {
    const [requestUrl, init] = call.arguments as [string, RequestInit];
    assert.equal(requestUrl, url);
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer fixture');
  }
});

test('persistent gateway failure stops after the bounded retry budget', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 504 }));
  await assert.rejects(readPublicItems(url, new AbortController().signal, options), /Request failed/);
  assert.equal(mock.mock.calls.length, 4);
});

test('auth, rate limit and application errors are not automatically retried', async (t) => {
  for (const status of [401, 403, 429, 500]) {
    const mock = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status }));
    await assert.rejects(readPublicItems(url, new AbortController().signal, options), /Request failed/);
    assert.equal(mock.mock.calls.length, 1);
    mock.mock.restore();
  }
});

test('malformed success is never retried or returned as an empty list', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({ items: null }));
  await assert.rejects(readPublicItems(url, new AbortController().signal, options), /Invalid response/);
  assert.equal(mock.mock.calls.length, 1);
});

test('navigation aborts a pending retry without an obsolete second request', async (t) => {
  let firstResponse: () => void = () => {};
  const first = new Promise<void>((resolve) => { firstResponse = resolve; });
  const mock = t.mock.method(globalThis, 'fetch', async () => {
    firstResponse();
    return new Response(null, { status: 503 });
  });
  const caller = new AbortController();
  const pending = readPublicItems(url, caller.signal, { ...options, delays: [30_000] });
  await first;
  await Promise.resolve();
  caller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(mock.mock.calls.length, 1);
});

test('the overall deadline includes backoff and cancels without another request', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
  await assert.rejects(readPublicItems(url, new AbortController().signal, {
    ...options, timeoutMs: 5, delays: [30_000],
  }), { name: 'AbortError' });
  assert.equal(mock.mock.calls.length, 1);
});
