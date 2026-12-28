import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseStaffBookingList } from '../src/lib/staffBookingList.ts';

const booking = {
  id: 'fixture-booking', starts_at: '2030-07-01T11:00:00+02:00',
  ends_at: '2030-07-01T12:00:00+02:00', status: 'pending',
  resources: { name: 'Fixture Room' }, profiles: { full_name: 'Fixture Member' },
  cellphone: null,
};
const page = { items: [booking], page: 1, page_size: 20, total: 1, has_more: false };

test('pending and decision lists accept valid rows, including missing or nullable related records', () => {
  assert.deepEqual(parseStaffBookingList(page, 'pending', 1, 20), page);
  const items = [
    { ...booking, status: 'approved', resources: null, profiles: null, reviewer: { full_name: null }, reviewed_at: null },
    { ...booking, id: 'second', status: 'declined', reviewer: null, reviewed_at: '2030-07-01T11:30:00+02:00' },
  ];
  assert.deepEqual(parseStaffBookingList({ ...page, items, total: 2 }, 'history', 1, 20).items, items);
});

test('both lists allow an empty out-of-range page after a shrink', () => {
  const empty = { ...page, items: [], page: 3, total: 0 };
  for (const kind of ['pending', 'history'] as const) {
    assert.deepEqual(parseStaffBookingList(empty, kind, 3, 20), empty);
  }
});

test('invalid IDs, duplicate rows, dates and ranges are rejected', () => {
  for (const items of [[null], [{ ...booking, id: ' ' }], [booking, booking],
    [{ ...booking, starts_at: 'invalid' }], [{ ...booking, ends_at: booking.starts_at }],
    Array.from({ length: 21 }, (_, index) => ({ ...booking, id: String(index) }))]) {
    assert.throws(() => parseStaffBookingList({ ...page, items }, 'pending', 1, 20), /Incomplete booking list/);
  }
});

test('invalid display fields cannot reach a staff card', () => {
  for (const row of [{ ...booking, cellphone: {} }, { ...booking, resources: { name: {} } },
    { ...booking, profiles: { full_name: [] } }, { ...booking, reviewer: { full_name: 42 } },
    { ...booking, reviewed_at: 'invalid' }]) {
    assert.throws(() => parseStaffBookingList({ ...page, items: [row] }, 'pending', 1, 20), /Incomplete booking list/);
  }
});

test('pending and decision status categories cannot be confused', () => {
  for (const status of ['approved', 'declined', 'cancelled', 'unknown']) {
    assert.throws(() => parseStaffBookingList({ ...page, items: [{ ...booking, status }] }, 'pending', 1, 20));
  }
  for (const status of ['pending', 'cancelled', 'unknown']) {
    assert.throws(() => parseStaffBookingList({ ...page, items: [{ ...booking, status }] }, 'history', 1, 20));
  }
});

test('incomplete, wrong-sized or unrelated pages are rejected', () => {
  for (const response of [null, { items: [] }, { ...page, page: 2 }, { ...page, page_size: 10 },
    { ...page, page_size: 0 }, { ...page, total: -1 }, { ...page, total: Number.MAX_SAFE_INTEGER + 1 },
    { ...page, has_more: 'false' }]) {
    assert.throws(() => parseStaffBookingList(response, 'pending', 1, 20), /Incomplete booking list/);
  }
});
