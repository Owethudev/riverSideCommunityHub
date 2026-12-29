import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { after, before, test } from 'node:test';

const memberId = '00000000-0000-4000-8000-000000000001';
const fixtureToken = 'synthetic-member-token';
const adminId = '00000000-0000-4000-8000-000000000002';
const adminToken = 'synthetic-admin-token';
const staffId = '00000000-0000-4000-8000-000000000003';
const staffToken = 'synthetic-staff-token';
const identities = [
  { token: fixtureToken, id: memberId, role: 'member' },
  { token: adminToken, id: adminId, role: 'admin' },
  { token: staffToken, id: staffId, role: 'staff' },
] as const;
const exportRows = [
  {
    id: 'fixture-1',
    resources: { name: 'Hall, "A"' },
    profiles: { full_name: '=1+1' },
    cellphone: '+27000000000',
    starts_at: '2030-09-10T10:00:00Z',
    ends_at: '2030-09-10T11:00:00Z',
    status: 'pending',
    created_at: '2030-09-01T10:00:00Z',
    reviewed_at: null,
  },
  {
    id: 'fixture-2',
    resources: { name: '＠fixture' },
    profiles: { full_name: '  -fixture' },
    cellphone: '0123456789',
    starts_at: '2030-09-11T10:00:00Z',
    ends_at: '2030-09-11T11:00:00Z',
    status: 'approved',
    created_at: '2030-09-02T10:00:00Z',
    reviewed_at: null,
  },
  {
    id: 'fixture-3',
    resources: { name: 'Community Hall' },
    profiles: { full_name: '\tFixture' },
    cellphone: '0123456789',
    starts_at: '2030-09-12T10:00:00Z',
    ends_at: '2030-09-12T11:00:00Z',
    status: 'approved',
    created_at: '2030-09-03T10:00:00Z',
    reviewed_at: null,
  },
];
const calls: string[] = [];
const unexpectedCalls: string[] = [];
let api: Server;
let upstream: Server;
let apiUrl: string;

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return `http://127.0.0.1:${address.port}`;
}

async function close(server: Server | undefined): Promise<void> {
  if (!server?.listening) return;
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
}

before(async () => {
  // This is a loopback HTTP fixture for the external Auth and profile APIs,
  // not an RLS/database test. All other upstream requests are rejected.
  upstream = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    const call = `${request.method} ${url.pathname}`;
    calls.push(call);
    response.setHeader('Content-Type', 'application/json');
    if (call === 'GET /auth/v1/user') {
      const identity = identities.find(
        ({ token }) => request.headers.authorization === `Bearer ${token}`,
      );
      if (identity) {
        response.end(
          JSON.stringify({
            id: identity.id,
            aud: 'authenticated',
            role: 'authenticated',
            user_metadata: {},
          }),
        );
      } else {
        response.writeHead(401);
        response.end(JSON.stringify({ message: 'Invalid fixture session' }));
      }
      return;
    }
    if (
      call === 'GET /rest/v1/profiles' &&
      url.searchParams.get('select') === 'role' &&
      request.headers.authorization === 'Bearer synthetic-service-key'
    ) {
      const identity = identities.find(({ id }) => url.searchParams.get('id') === `eq.${id}`);
      if (identity) {
        response.end(JSON.stringify({ role: identity.role }));
        return;
      }
    }
    if (
      call === 'GET /rest/v1/bookings' &&
      request.headers.authorization === 'Bearer synthetic-service-key' &&
      url.searchParams.get('select')?.includes('profiles!bookings_member_id_fkey(full_name)') &&
      url.searchParams.get('select')?.includes('resources(name)')
    ) {
      response.setHeader('Content-Range', '0-2/3');
      response.end(JSON.stringify(exportRows));
      return;
    }
    unexpectedCalls.push(call);
    response.writeHead(500);
    response.end(JSON.stringify({ message: 'Unexpected fixture request' }));
  });

  process.env.NODE_ENV = 'test';
  process.env.SUPABASE_URL = await listen(upstream);
  process.env.SUPABASE_ANON_KEY = 'synthetic-anon-key';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'synthetic-service-key';
  process.env.CORS_ORIGIN = 'http://localhost:5173';
  // Even an accidental call to email must not reach a real service.
  process.env.PROMAILER_API_URL = process.env.SUPABASE_URL;
  delete process.env.API_MAIL_KEY;
  const { app } = await import('../src/app.js');
  api = createServer(app);
  apiUrl = await listen(api);
});

after(async () => {
  await close(api);
  await close(upstream);
  assert.deepEqual(unexpectedCalls, [], 'No unexpected external API operations');
});

const protectedRoutes = [
  ['GET', '/api/bookings'],
  ['POST', '/api/bookings'],
  ['POST', '/api/bookings/fixture/cancel'],
  ['GET', '/api/staff/bookings'],
  ['GET', '/api/staff/bookings/export.csv'],
  ['PATCH', '/api/staff/bookings/fixture'],
  ['GET', '/api/staff/dashboard/booking-decisions'],
  ['GET', '/api/admin/members'],
  ['GET', '/api/admin/donation-interests'],
  ['GET', '/api/profile'],
  ['PATCH', '/api/profile'],
  ['GET', '/api/notifications'],
  ['POST', '/api/notifications/fixture/read'],
  ['POST', '/api/email/welcome'],
  ['POST', '/api/events'],
  ['DELETE', '/api/events/fixture'],
] as const;

for (const [method, path] of protectedRoutes) {
  test(`guest ${method} ${path} is refused before calling Supabase`, async () => {
    const count = calls.length;
    const response = await fetch(apiUrl + path, { method });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: 'Authentication required' });
    assert.equal(calls.length, count);
  });
}

test('a rejected bearer token never reaches the profile API', async () => {
  const count = calls.length;
  const response = await fetch(apiUrl + '/api/bookings', {
    headers: { Authorization: 'Bearer invalid-fixture-token' },
  });
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: 'Invalid or expired session' });
  assert.deepEqual(calls.slice(count), ['GET /auth/v1/user']);
});

test('a verified fixture member cannot export bookings', async () => {
  const count = calls.length;
  const response = await fetch(apiUrl + '/api/staff/bookings/export.csv', {
    headers: { Authorization: `Bearer ${fixtureToken}` },
  });
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: 'Insufficient permissions' });
  assert.deepEqual(calls.slice(count), ['GET /auth/v1/user', 'GET /rest/v1/profiles']);
});

test('a verified fixture member must provide cellphone input before creating a booking', async () => {
  const count = calls.length;
  const response = await fetch(apiUrl + '/api/bookings', {
    method: 'POST',
    headers: { Authorization: `Bearer ${fixtureToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      resource_id: memberId,
      starts_at: '2030-09-10T10:00:00.000Z',
      ends_at: '2030-09-10T11:00:00.000Z',
    }),
  });
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.match(JSON.stringify(body), /cellphone/i);
  assert.deepEqual(calls.slice(count), ['GET /auth/v1/user', 'GET /rest/v1/profiles']);
});

test('a staff member cannot export bookings but an administrator can', async () => {
  const count = calls.length;
  const denied = await fetch(apiUrl + '/api/staff/bookings/export.csv', {
    headers: { Authorization: `Bearer ${staffToken}` },
  });
  assert.equal(denied.status, 403);
  assert.deepEqual(calls.slice(count), ['GET /auth/v1/user', 'GET /rest/v1/profiles']);
  const allowed = await fetch(apiUrl + '/api/staff/bookings/export.csv', {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(allowed.status, 200);
  assert.match(allowed.headers.get('content-type') ?? '', /text\/csv/);
  assert.match(allowed.headers.get('content-disposition') ?? '', /riverside-booking-history\.csv/);
  assert.deepEqual(calls.slice(count), [
    'GET /auth/v1/user',
    'GET /rest/v1/profiles',
    'GET /auth/v1/user',
    'GET /rest/v1/profiles',
    'GET /rest/v1/bookings',
  ]);
  await allowed.text();
});

test('CSV export keeps data in quoted cells and neutralizes spreadsheet formula prefixes', async () => {
  const response = await fetch(apiUrl + '/api/staff/bookings/export.csv', {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(response.status, 200);
  const rows = (await response.text()).split('\n');
  assert.equal(rows.length, 4);
  assert.equal(
    rows[0],
    '"Booking ID","Resource","Member","Cellphone","Starts","Ends","Status","Created","Reviewed"',
  );
  assert.ok(rows[1].startsWith(`"fixture-1","Hall, ""A""","'=1+1","'+27000000000",`));
  assert.ok(rows[2].startsWith(`"fixture-2","'＠fixture","'  -fixture","0123456789",`));
  assert.ok(rows[3].startsWith(`"fixture-3","Community Hall","'\tFixture","0123456789",`));
  assert.ok(rows.slice(1).every((row) => row.endsWith(',""')));
});
