import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseMemberNotifications } from '../src/lib/memberNotifications.ts';

const sample = { id: 'fixture-notification', title: 'Booking update', message: 'Your request is ready.' };

test('valid notification rows and an empty list retain their meaning', () => {
  assert.deepEqual(parseMemberNotifications({ items: [] }), []);
  assert.deepEqual(parseMemberNotifications({ items: [{ ...sample, read_at: null }], total: 1 }), [sample]);
});

test('malformed notification rows do not reach the renderer', () => {
  for (const payload of [null, {}, { items: null }, { items: [null] }, { items: [{ ...sample, id: '' }] },
    { items: [{ ...sample, title: null }] }, { items: [{ ...sample, message: {} }] }, { items: [sample, null] }]) {
    assert.throws(() => parseMemberNotifications(payload), /Incomplete notifications response/);
  }
});

test('duplicate notification IDs are rejected, even after the first five rows', () => {
  const items = Array.from({ length: 6 }, (_, index) => ({ ...sample, id: `notification-${index}` }));
  assert.throws(() => parseMemberNotifications({ items: [...items, items[5]] }), /Incomplete notifications response/);
  assert.deepEqual(parseMemberNotifications({ items }), items);
});
