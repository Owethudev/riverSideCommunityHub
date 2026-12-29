import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { after, before, test } from 'node:test';

const memberId = '00000000-0000-4000-8000-000000000001';
const fixtureToken = 'synthetic-member-token';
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
      if (request.headers.authorization === `Bearer ${fixtureToken}`) {
        response.end(
          JSON.stringify({
            id: memberId,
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
      url.searchParams.get('id') === `eq.${memberId}` &&
      url.searchParams.get('select') === 'role' &&
      request.headers.authorization === 'Bearer synthetic-service-key'
    ) {
      response.end(JSON.stringify({ role: 'member' }));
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
