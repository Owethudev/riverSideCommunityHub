import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadPublicEvents } from '../src/lib/publicEvents.ts';

const base = 'https://example.test';
const sample = { id: 'book-club', title: 'Book club', starts_at: '2030-01-01T10:00:00+02:00', venue: 'Community hall', poster_url: null };

test('a successful request with no events returns an empty list', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({ items: [] }));
  const controller = new AbortController();
  assert.deepEqual(await loadPublicEvents(base + '/', controller.signal), []);
  assert.equal(mock.mock.calls[0].arguments[0], base + '/api/events');
});

test('a transient server failure rejects and a fresh request can succeed', async (t) => {
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async () =>
    ++attempts === 1 ? new Response(null, { status: 500 }) : Response.json({ items: [sample] }),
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

test('malformed event rows cannot become successful public or staff listings', async (t) => {
  for (const items of [[null], [{ ...sample, id: '' }], [{ ...sample, starts_at: 'not a date' }],
    [{ ...sample, venue: {} }], [{ ...sample, poster_url: {} }], [sample, sample]]) {
    const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({ items }));
    await assert.rejects(loadPublicEvents(base, new AbortController().signal), /Unexpected community events response/);
    assert.equal(mock.mock.calls.length, 1);
    mock.mock.restore();
  }
});

test('a valid event without a poster remains visible after malformed data is corrected', async (t) => {
  const noPoster = { id: 'other-event', title: 'Workshop', starts_at: '2030-01-01T11:00:00Z', venue: 'Room' };
  let corrected = false;
  t.mock.method(globalThis, 'fetch', async () => Response.json({ items: corrected ? [sample, noPoster] : [sample, null] }));
  const signal = new AbortController().signal;
  await assert.rejects(loadPublicEvents(base, signal), /Unexpected community events response/);
  corrected = true;
  assert.deepEqual(await loadPublicEvents(base, signal), [sample, noPoster]);
});
