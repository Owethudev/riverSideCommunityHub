import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseBookingHistory } from '../src/lib/bookingHistory.ts';

const booking = {
  id: 'fixture-booking',
  starts_at: '2030-07-01T11:00:00+02:00',
  ends_at: '2030-07-01T12:00:00+02:00',
  status: 'pending',
  resource: { name: 'Fixture Room' },
};
const page = { items: [booking], page: 1, page_size: 20, total: 1, has_more: false };

test('booking history accepts all four legitimate statuses and a missing or null related resource', () => {
  const items = ['pending', 'approved', 'declined', 'cancelled'].map((status, index) => ({
    ...booking, id: String(index), status, resource: index === 1 ? null : index === 2 ? undefined : booking.resource,
  }));
  assert.deepEqual(parseBookingHistory({ ...page, items, total: 4 }, 1, 20).items, items);
});

test('an empty later page is still valid when the catalogue shrinks', () => {
  const empty = { items: [], page: 2, page_size: 20, total: 0, has_more: false };
  assert.deepEqual(parseBookingHistory(empty, 2, 20), empty);
});

test('malformed rows, duplicate identifiers, invalid dates and unsafe statuses are rejected', () => {
  for (const items of [[null], [{ ...booking, id: ' ' }], [{ ...booking, starts_at: 'invalid' }],
    [{ ...booking, ends_at: booking.starts_at }], [{ ...booking, status: 'unknown' }],
    [{ ...booking, resource: { name: {} } }], [booking, booking],
    Array.from({ length: 21 }, (_, index) => ({ ...booking, id: String(index) }))]) {
    assert.throws(() => parseBookingHistory({ ...page, items }, 1, 20), /incomplete response/);
  }
});

test('partial or unrelated pagination responses cannot hide existing bookings', () => {
  for (const value of [null, { items: [] }, { ...page, page: 2 }, { ...page, page_size: 0 },
    { ...page, page_size: 10 }, { ...page, total: -1 }, { ...page, total: 1.5 },
    { ...page, has_more: 'false' }]) {
    assert.throws(() => parseBookingHistory(value, 1, 20), /incomplete response/);
  }
});
