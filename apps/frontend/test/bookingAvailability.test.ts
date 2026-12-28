import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseBookingAvailability } from '../src/lib/bookingAvailability.ts';

const start = '2030-07-01T10:00:00.000Z';
const end = '2030-07-01T11:00:00.000Z';
const resource = 'fixture-room';
const booking = { id: 'fixture-booking', starts_at: '2030-07-01T09:30:00Z', ends_at: '2030-07-01T10:30:00Z', status: 'pending' };
const response = { resource_id: resource, start, end, bookings: [booking] };

test('valid availability accepts an empty list or overlapping pending/approved bookings', () => {
  assert.equal(parseBookingAvailability({ ...response, bookings: [] }, resource, start, end), false);
  assert.equal(parseBookingAvailability(response, resource, start, end), true);
  assert.equal(parseBookingAvailability({ ...response, bookings: [
    booking, { ...booking, id: 'approved', status: 'approved', starts_at: '2030-07-01T12:00:00+02:00' },
  ] }, resource, start, end), true);
});

test('unknown rows, inactive statuses, duplicates and invalid dates are not availability evidence', () => {
  for (const bookings of [[null], [{}], [{ ...booking, id: ' ' }], [booking, booking],
    [{ ...booking, starts_at: 'invalid' }], [{ ...booking, ends_at: booking.starts_at }],
    [{ ...booking, status: 'cancelled' }], [{ ...booking, status: 'declined' }], [{ ...booking, status: 'unknown' }],
    [{ ...booking, ends_at: start }], [{ ...booking, starts_at: end, ends_at: '2030-07-01T12:00:00Z' }]]) {
    assert.throws(() => parseBookingAvailability({ ...response, bookings }, resource, start, end), /incomplete response/);
  }
});

test('an unrelated or incomplete response cannot report availability', () => {
  for (const value of [null, { bookings: [] }, { ...response, bookings: null },
    { ...response, resource_id: 'other-room', bookings: [] }, { ...response, start: '2030-07-01T09:00:00Z', bookings: [] },
    { ...response, end: '2030-07-01T12:00:00Z', bookings: [] }]) {
    assert.throws(() => parseBookingAvailability(value, resource, start, end), /incomplete response/);
  }
});
