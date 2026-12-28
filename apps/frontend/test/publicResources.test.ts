import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadPublicResources } from '../src/lib/publicResources.ts';

const base = 'https://example.test';
const sample = { id: 'training', name: 'Training Room', kind: 'room', description: null, capacity: 24, approval_required: true };

test('guests can load a genuinely empty Facilities listing without credentials', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({ items: [] }));
  assert.deepEqual(await loadPublicResources(base + '/', new AbortController().signal), []);
  const [url, init] = mock.mock.calls[0].arguments as [string, RequestInit];
  assert.equal(url, base + '/api/resources');
  assert.equal(new Headers(init.headers).has('Authorization'), false);
});

test('a Facilities retry can succeed after a temporary failure without dropping member authorization', async (t) => {
  let attempts = 0;
  const mock = t.mock.method(globalThis, 'fetch', async () =>
    ++attempts === 1 ? new Response(null, { status: 500 }) : Response.json({ items: [sample] }),
  );
  const signal = new AbortController().signal;
  await assert.rejects(loadPublicResources(base, signal, 'fixture-token'), /Could not load facilities/);
  assert.deepEqual(await loadPublicResources(base, signal, 'fixture-token'), [sample]);
  assert.equal(attempts, 2);
  for (const call of mock.mock.calls) {
    const [, init] = call.arguments as [string, RequestInit];
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer fixture-token');
  }
});

test('an invalid Facilities response is not shown as an empty list', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ items: null }));
  await assert.rejects(loadPublicResources(base, new AbortController().signal), /Unexpected facilities response/);
});

function stalledRequest(_url: string, { signal }: RequestInit) {
  return new Promise<Response>((_resolve, reject) => {
    signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), {
      once: true,
    });
  });
}

test('a stalled Facilities request is cancelled at its deadline', async (t) => {
  t.mock.method(globalThis, 'fetch', stalledRequest);
  await assert.rejects(loadPublicResources(base, new AbortController().signal, undefined, 5), { name: 'AbortError' });
});

test('leaving Facilities cancels an obsolete request', async (t) => {
  t.mock.method(globalThis, 'fetch', stalledRequest);
  const controller = new AbortController();
  const request = loadPublicResources(base, controller.signal);
  controller.abort();
  await assert.rejects(request, { name: 'AbortError' });
});

test('malformed facilities cannot render invalid capacity, approval rules or duplicate cards', async (t) => {
  for (const items of [[null], [{ ...sample, id: '' }], [{ ...sample, name: {} }],
    [{ ...sample, kind: 'unknown' }], [{ ...sample, capacity: -1 }],
    [{ ...sample, approval_required: 'false' }], [{ ...sample, description: {} }], [sample, sample]]) {
    const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({ items }));
    await assert.rejects(loadPublicResources(base, new AbortController().signal), /Unexpected facilities response/);
    assert.equal(mock.mock.calls.length, 1);
    mock.mock.restore();
  }
});

test('both facility kinds and a nullable description remain usable after retry', async (t) => {
  const equipment = { ...sample, id: 'projector', name: 'Projector', kind: 'equipment', capacity: 1, approval_required: false };
  let corrected = false;
  t.mock.method(globalThis, 'fetch', async () => Response.json({ items: corrected ? [sample, equipment] : [sample, null] }));
  const signal = new AbortController().signal;
  await assert.rejects(loadPublicResources(base, signal), /Unexpected facilities response/);
  corrected = true;
  assert.deepEqual(await loadPublicResources(base, signal), [sample, equipment]);
});
