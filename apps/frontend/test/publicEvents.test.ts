import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadPublicEvents } from '../src/lib/publicEvents.ts';

const base = 'https://example.test';
const sample = { id: 'book-club', title: 'Book club' };

test('a successful request with no events returns an empty list', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({ items: [] }));
  const controller = new AbortController();
  assert.deepEqual(await loadPublicEvents(base + '/', controller.signal), []);
  assert.equal(mock.mock.calls[0].arguments[0], base + '/api/events');
});

test('a transient server failure rejects and a fresh request can succeed', async (t) => {
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async () =>
    ++attempts === 1 ? new Response(null, { status: 503 }) : Response.json({ items: [sample] }),
  );
  const controller = new AbortController();
  await assert.rejects(loadPublicEvents(base, controller.signal), /Could not load upcoming events/);
  assert.deepEqual(await loadPublicEvents(base, controller.signal), [sample]);
  assert.equal(attempts, 2);
});

test('a malformed result is not mistaken for an empty calendar', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  await assert.rejects(
    loadPublicEvents(base, new AbortController().signal),
    /Unexpected community events response/,
  );
});

function stalledRequest(_url: string, { signal }: RequestInit) {
  return new Promise<Response>((_resolve, reject) => {
    signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), {
      once: true,
    });
  });
}

test('a stalled request is cancelled at its deadline', async (t) => {
  t.mock.method(globalThis, 'fetch', stalledRequest);
  await assert.rejects(loadPublicEvents(base, new AbortController().signal, 5), { name: 'AbortError' });
});

test('caller cleanup cancels an obsolete request', async (t) => {
  t.mock.method(globalThis, 'fetch', stalledRequest);
  const controller = new AbortController();
  const request = loadPublicEvents(base, controller.signal);
  controller.abort();
  await assert.rejects(request, { name: 'AbortError' });
});
