

Riverside Community Hub is a membership, facility booking, events, and donation platform for a community centre.

## Deployed Site

[Open Riverside Community Hub](https://river-side-community-hub-frontend.vercel.app/)

## Features

### Public visitors

- Browse community facilities and equipment.
- View facility details, capacity, approval requirements, and availability.
- View upcoming community events.
- Register interest in the donation drive with a pledged amount.
- Create a Riverside Community Hub account.

### Members

- Sign up and log in securely with Supabase Auth.
- Manage a member profile.
- View membership status and expiry warnings.
- Request room and equipment bookings.
- Add a cellphone number and notes to booking requests.
- Check booking availability before submitting a request.
- View booking history and cancel pending requests.
- Receive booking status notifications.

### Staff and administrators

- Review pending booking requests.
- Approve or reject bookings.
- View booking history and member cellphone details.
- Search and filter the member directory.
- Use pagination across large lists.
- Create community events with optional poster images.
- Minimize the event creation form while working.
- Delete posted community events.

### Administrator features

- Export booking history as a CSV file.
- View member and donation-interest records.
- Access all staff capabilities through role-protected routes.

## How It Works

1. A visitor opens the deployed site and browses facilities, equipment, and community events.
2. The visitor creates an account through Supabase Auth.
3. The member selects a resource, chooses a date and time, and submits a booking request with their cellphone number.
4. The system checks membership status, opening hours, booking duration, and conflicts before saving the request.
5. Staff review pending requests and approve or reject them.
6. Members receive status updates and can view their booking history.
7. Donation-drive interest submissions are saved with the donor email and pledged amount, and staff are notified.
8. Staff and administrators manage community events from the dashboard.
9. Administrators can export booking history for reporting.

## Access To Staff And Admin Features

The public site is available at:

[https://river-side-community-hub-frontend.vercel.app/](https://river-side-community-hub-frontend.vercel.app/)

If you need staff or administrator privileges for testing, please contact:

**jezileowethu@gmail.com**

Please do not share passwords, service keys, or other private credentials by email.

## Browser regressions

After `npm ci`, install the test browser with `npx playwright install chromium`
and start the configured frontend. Run `npm run test:browser -w @riverside/frontend`.
These tests intercept writes and use local fixtures. Set `RIVERSIDE_BROWSER_URL`
if the frontend is not at `http://localhost:5173`. For the availability test,
start the frontend development server with a loopback `API_URL` and set
`RIVERSIDE_BROWSER_API_URL` to that same URL if it differs from the frontend URL.
Run `npm run test:browser:booking -w @riverside/frontend` against that server.
The booking and account-form tests supply their own local member and API responses;
no real login or account creation is needed.

## API authentication and database regressions

After building the shared workspace, the backend test command runs credential-free
HTTP tests against the real Express routes and authentication middleware. These
tests use a loopback fixture for Supabase Auth and profile lookups and reject
unexpected upstream operations:

```sh
npm run build -w @riverside/shared
npm test -w @riverside/backend
```

They cover unauthenticated booking, profile, notification, email, staff, admin
and event routes, an invalid session, member-only booking validation, and rejection
of a member's admin export request. They exercise the application boundary, not
Supabase's database policies.

The remaining Supabase integration tests require a disposable, separately
provisioned Supabase project with the application schema, two distinct synthetic
members and non-production credentials: `TEST_SUPABASE_URL`,
`TEST_SUPABASE_ANON_KEY`, `TEST_SUPABASE_SERVICE_ROLE_KEY`,
`TEST_MEMBER_TOKEN`, `TEST_MEMBER_ID`, and `TEST_OTHER_MEMBER_TOKEN`.
Do not use production credentials or real member records. A skipped integration
test is not evidence that database authorization or RLS passed.

Booking history CSV exports are intended for human spreadsheet review. Values
that resemble spreadsheet formulas (including international phone numbers with a
leading plus sign) receive a text marker inside an escaped CSV field. Stored
booking and member values are unchanged. When importing or re-saving CSV in a
spreadsheet, use text columns for member, resource and cellphone fields: CSV
does not preserve cell types in every spreadsheet application.
