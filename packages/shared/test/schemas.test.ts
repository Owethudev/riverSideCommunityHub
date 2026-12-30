import assert from 'node:assert/strict';
import test from 'node:test';
import {
  adminMembersQuerySchema,
  bookingDecisionSchema,
  createBookingSchema,
  createCommunityEventSchema,
  donationInterestSchema,
  paginationQuerySchema,
  resourceSchema,
  updateProfileSchema,
  healthResponseSchema,
} from '../src/index.js';

test('donation interest accepts and coerces a positive amount', () => {
  const result = donationInterestSchema.safeParse({ email: 'donor@example.com', amount: '250.50' });

  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.data.amount, 250.5);
  }
});

test('donation interest rejects invalid email and non-positive amounts', () => {
  assert.equal(donationInterestSchema.safeParse({ email: 'not-an-email', amount: 100 }).success, false);
  assert.equal(donationInterestSchema.safeParse({ email: 'donor@example.com', amount: 0 }).success, false);
  assert.equal(donationInterestSchema.safeParse({ email: 'donor@example.com', amount: -5 }).success, false);
  assert.equal(donationInterestSchema.safeParse({ email: 'donor@example.com' }).success, false);
});

test('admin member queries trim filters and apply pagination defaults', () => {
  const result = adminMembersQuerySchema.parse({ search: '  Ada  ', role: 'staff' });

  assert.deepEqual(result, { page: 1, page_size: 20, search: 'Ada', role: 'staff' });
});

test('pagination rejects page sizes above the API limit', () => {
  assert.equal(paginationQuerySchema.safeParse({ page: 1, page_size: 51 }).success, false);
});

test('booking decisions only allow approval or rejection', () => {
  assert.equal(bookingDecisionSchema.safeParse({ status: 'approved' }).success, true);
  assert.equal(bookingDecisionSchema.safeParse({ status: 'pending' }).success, false);
});

test('booking requests require a valid cellphone number', () => {
  const booking = {
    resource_id: '00000000-0000-0000-0000-000000000001',
    starts_at: '2026-09-10T10:00:00.000Z',
    ends_at: '2026-09-10T11:00:00.000Z',
    cellphone: '+27 82 123 4567',
  };

  assert.equal(createBookingSchema.safeParse(booking).success, true);
  assert.equal(createBookingSchema.safeParse({ ...booking, cellphone: 'not-a-phone' }).success, false);
});


test('resource and booking IDs retain PostgreSQL UUID-shaped identifiers without accepting malformed IDs', () => {
  const seededId = '00000000-0000-0000-0000-000000000001';
  const generatedId = 'a4cbac73-5b5b-4b9e-8b92-e8f6901d6127';
  const resource = { name: 'Fixture room', kind: 'room', category: 'Community', description: null, capacity: 12, approval_required: true, is_active: true };
  const booking = { starts_at: '2030-01-01T10:00:00.000Z', ends_at: '2030-01-01T11:00:00.000Z', cellphone: '0123456789' };
  for (const id of [seededId, generatedId]) {
    assert.equal(resourceSchema.parse({ ...resource, id }).id, id);
    assert.equal(createBookingSchema.parse({ ...booking, resource_id: id }).resource_id, id);
  }
  for (const id of ['not-a-uuid', '00000000-0000-0000-0000-00000000000g', '']) {
    assert.equal(resourceSchema.safeParse({ ...resource, id }).success, false);
    assert.equal(createBookingSchema.safeParse({ ...booking, resource_id: id }).success, false);
  }
});

test('event validation preserves optional fields, trims text, and rejects invalid dates and poster URLs', () => {
  const event = { title: '  Fixture event  ', venue: '  Community hall  ', starts_at: '2030-01-01T10:00:00.000Z' };
  assert.deepEqual(createCommunityEventSchema.parse(event), { title: 'Fixture event', venue: 'Community hall', starts_at: event.starts_at });
  assert.deepEqual(createCommunityEventSchema.parse({ ...event, poster_url: null, ends_at: null }), {
    title: 'Fixture event', venue: 'Community hall', starts_at: event.starts_at, poster_url: null, ends_at: null,
  });
  assert.equal(createCommunityEventSchema.safeParse({ ...event, starts_at: 'invalid' }).success, false);
  assert.equal(createCommunityEventSchema.safeParse({ ...event, poster_url: 'not-a-url' }).success, false);
});

test('profile validation strips unknown role fields and retains field error details', () => {
  assert.deepEqual(updateProfileSchema.parse({ full_name: '  Fixture member  ', role: 'admin' }), { full_name: 'Fixture member' });
  const invalid = updateProfileSchema.safeParse({ full_name: '  ' });
  assert.equal(invalid.success, false);
  if (!invalid.success) {
    const details = invalid.error.flatten();
    assert.ok(Array.isArray(details.fieldErrors.full_name) && details.fieldErrors.full_name.length > 0);
    assert.deepEqual(details.formErrors, []);
  }
});

test('pagination defaults, numeric query strings, and bounded donation amounts remain compatible', () => {
  assert.deepEqual(paginationQuerySchema.parse({}), { page: 1, page_size: 20 });
  assert.deepEqual(paginationQuerySchema.parse({ page: '2', page_size: '50' }), { page: 2, page_size: 50 });
  for (const page_size of ['0', '51', '1.5', 'no']) assert.equal(paginationQuerySchema.safeParse({ page_size }).success, false);
  assert.equal(donationInterestSchema.safeParse({ email: 'fixture@example.com', amount: '1000000001' }).success, false);
  assert.equal(donationInterestSchema.parse({ email: 'fixture@example.com', amount: '1000000000' }).amount, 1000000000);
});

test('health validation accepts generated UTC timestamps and rejects invalid status or timestamps', () => {
  const health = { status: 'ok', service: 'riverside-community-hub-api', timestamp: new Date(0).toISOString() };
  assert.deepEqual(healthResponseSchema.parse(health), health);
  assert.equal(healthResponseSchema.safeParse({ ...health, status: 'failed' }).success, false);
  assert.equal(healthResponseSchema.safeParse({ ...health, timestamp: 'yesterday' }).success, false);
});
