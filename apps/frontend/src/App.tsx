import { facilityImages, type FacilityImage } from './lib/facilityImages';
import { NavLink, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
/* eslint-disable no-control-regex */
import type { FormEvent, KeyboardEvent, MouseEvent, ReactNode, RefObject } from 'react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from './auth/AuthContext';
import type { CommunityEvent, Resource } from '@riverside/shared';
import { env } from './config/env';
import { readApiResponse } from './lib/api';
import { parseMemberNotifications, type MemberNotification } from './lib/memberNotifications';
import { readMemberDashboard } from './lib/memberDashboardRead';
import { parseBookingHistory, type BookingHistoryItem } from './lib/bookingHistory';
import { parseBookingAvailability } from './lib/bookingAvailability';
import { parseStaffBookingList, type StaffBookingItem, type StaffBookingListKind } from './lib/staffBookingList';
import { loadPublicEvents, type PublicCommunityEvent } from './lib/publicEvents';
import { loadPublicResources, type PublicResource } from './lib/publicResources';
import { AdminDonationInterests, AdminMembers } from './admin/AdminLists';
import { supabase } from './lib/supabase';

type PageKind = 'public' | 'member' | 'staff';

const navigation: Record<PageKind, { label: string; path: string }[]> = {
  public: [
    { label: 'Home', path: '/' },
    { label: 'Facilities', path: '/facilities' },
    { label: 'Donation Drive', path: '/donation-drive' },
  ],
  member: [
    { label: 'Dashboard', path: '/member/dashboard' },
    { label: 'My Profile', path: '/member/profile' },
    { label: 'My Bookings', path: '/member/bookings' },
  ],
  staff: [
    { label: 'Dashboard', path: '/staff/dashboard' },
    { label: 'Bookings', path: '/staff/booking-requests' },
  ],
};

const adminNavigation = [
  { label: 'Dashboard', path: '/staff/dashboard' },
  { label: 'Bookings', path: '/staff/booking-requests' },
  { label: 'Members', path: '/staff/members' },
  { label: 'Donations', path: '/staff/donations' },
];

const accountNavigation = [
  { label: 'Log in', path: '/login' },
  { label: 'Sign up', path: '/sign-up' },
];

function Layout() {
  const { user, role, roleError, retryRole, signOut } = useAuth();
  const { key: locationKey } = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuToggle = useRef<HTMLButtonElement>(null);
  const mainNavigation = useRef<HTMLElement>(null);
  const accountNavigationRef = useRef<HTMLElement>(null);
  const lastLocationKey = useRef(locationKey);
  const mainContent = useRef<HTMLElement>(null);
  const mobileNavigationPending = useRef(false);
  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 768px)');
    let wasDesktop = desktop.matches;
    let hiddenFocus: EventTarget | null = null;
    // CSS may hide a focused control before the media change event arrives.
    const rememberHiddenFocus = (event: FocusEvent) => {
      if (desktop.matches !== wasDesktop && (!event.relatedTarget || event.relatedTarget === document.body)) {
        hiddenFocus = event.target;
      }
    };
    const restoreResponsiveFocus = () => {
      const active = document.activeElement;
      const previous = active === document.body && hiddenFocus instanceof Node ? hiddenFocus : active;
      hiddenFocus = null;
      wasDesktop = desktop.matches;
      if (wasDesktop) {
        setMenuOpen(false);
        if (previous === menuToggle.current) mainNavigation.current?.querySelector<HTMLElement>('a[href]')?.focus();
      } else if (mainNavigation.current?.contains(previous) || accountNavigationRef.current?.contains(previous)) {
        menuToggle.current?.focus();
      }
    };
    document.addEventListener('focusout', rememberHiddenFocus);
    desktop.addEventListener('change', restoreResponsiveFocus);
    return () => {
      document.removeEventListener('focusout', rememberHiddenFocus);
      desktop.removeEventListener('change', restoreResponsiveFocus);
    };
  }, []);
  const signOutPending = useRef(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutFailure, setSignOutFailure] = useState<{ userId: string } | null>(null);
  const signOutRetry = useRef<HTMLButtonElement>(null);
  const showSignOutFailure = Boolean(user && signOutFailure && signOutFailure.userId === user.id);
  useEffect(() => {
    if (showSignOutFailure && (document.activeElement === mainContent.current || document.activeElement === document.body)) {
      signOutRetry.current?.focus();
    }
  }, [showSignOutFailure, signOutFailure]);
  useEffect(() => {
    if (signOutFailure && signOutFailure.userId !== user?.id) setSignOutFailure(null);
  }, [signOutFailure, user?.id]);
  const logOut = async () => {
    if (!user || signOutPending.current) return;
    signOutPending.current = true;
    setSigningOut(true);
    setSignOutFailure(null);
    setMenuOpen(false);
    mainContent.current?.focus();
    try {
      await signOut();
    } catch {
      setSignOutFailure({ userId: user.id });
    } finally {
      signOutPending.current = false;
      setSigningOut(false);
    }
  };
  const logoutLabel = signingOut ? 'Logging out…' : 'Log out';
  useEffect(() => {
    if (lastLocationKey.current === locationKey) return;
    lastLocationKey.current = locationKey;

    const focusWasInMobileMenu = menuOpen &&
      Boolean(menuToggle.current?.getClientRects().length) &&
      mainNavigation.current?.contains(document.activeElement);

    if (menuOpen) setMenuOpen(false);
    if (mobileNavigationPending.current || focusWasInMobileMenu) {
      mobileNavigationPending.current = false;
      mainContent.current?.focus();
    }
  }, [locationKey, menuOpen]);
  const closeMenuOnNavigation = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    mobileNavigationPending.current = menuOpen && Boolean(menuToggle.current?.getClientRects().length);
    setMenuOpen(false);
  };
  const closeMenuOnEscape = (event: KeyboardEvent<HTMLElement>) => {
    const button = menuToggle.current;
    if (!menuOpen || event.key !== 'Escape' || !button?.getClientRects().length) return;
    event.preventDefault();
    setMenuOpen(false);
    button.focus();
  };
  const canAccessStaffNavigation = role === 'staff';
  return (
    <div className="app-shell min-h-screen bg-slate-50">
      <a className="skip-link button button--small" href="#main-content" onClick={(event) => {
        if (!mainContent.current) return;
        event.preventDefault();
        setMenuOpen(false);
        mainContent.current.focus();
      }}>Skip to main content</a>
      <header className="site-header">
        <div className="site-header__inner">
          <NavLink className="brand-mark" to="/" onClick={() => setMenuOpen(false)}>
            <span className="brand-mark__number">RH</span>
            <span>Riverside<br />Community Hub</span>
          </NavLink>
          <button ref={menuToggle} className="menu-toggle" type="button" onKeyDown={closeMenuOnEscape} aria-expanded={menuOpen} aria-controls="main-navigation" onClick={() => setMenuOpen((open) => !open)}>
            <span>{menuOpen ? 'Close' : 'Menu'}</span><span aria-hidden="true" className="menu-toggle__icon">{menuOpen ? '×' : '≡'}</span>
          </button>
          <nav ref={accountNavigationRef} aria-label="Account navigation" className="account-nav">
            {user ? <button className="text-button disabled:cursor-wait disabled:opacity-70" type="button" disabled={signingOut} onClick={() => void logOut()}>{logoutLabel}</button> : <><NavLink className="text-button" to="/login">Log in</NavLink><NavLink className="button button--small" to="/sign-up">Sign up</NavLink></>}
          </nav>
        </div>
      </header>
      <div className="app-layout">
        <aside id="main-navigation" ref={mainNavigation} aria-label="Main navigation" onKeyDown={closeMenuOnEscape} className={`main-nav ${menuOpen ? 'main-nav--open' : ''}`}>
          <NavigationGroup title="Public" items={navigation.public} onNavigate={closeMenuOnNavigation} />
          {!user && <NavigationGroup title="Account" items={accountNavigation} onNavigate={closeMenuOnNavigation} />}
          <NavigationGroup title="Member" items={navigation.member} onNavigate={closeMenuOnNavigation} />
          {canAccessStaffNavigation && <NavigationGroup title="Staff and admin" items={navigation.staff} onNavigate={closeMenuOnNavigation} />}
          {role === 'admin' && <NavigationGroup title="Admin" items={adminNavigation} onNavigate={closeMenuOnNavigation} />}
          {user && <section className="nav-group" aria-labelledby="account-action-navigation"><h2 id="account-action-navigation" className="nav-group__title">Account</h2><button className="nav-link w-full text-left disabled:cursor-wait disabled:opacity-70" type="button" disabled={signingOut} onClick={() => void logOut()}>{logoutLabel}</button></section>}
        </aside>
        <main id="main-content" ref={mainContent} tabIndex={-1} className="main-content" onClick={() => menuOpen && setMenuOpen(false)}>
          {signingOut && <p role="status" className="state state--loading mb-4">Logging out…</p>}
          {showSignOutFailure && <div className="mb-4">
            <ErrorState message="Unable to log out. Please try again." />
            <button ref={signOutRetry} className="button button--small mt-2" type="button" onClick={() => void logOut()}>Retry log out</button>
          </div>}
          {roleError && <div className="mb-4">
            <ErrorState message="Unable to verify your account permissions. Please try again." />
            <button className="button button--small mt-2" type="button" onClick={() => { mainContent.current?.focus(); retryRole(); }}>Retry account permissions</button>
          </div>}
          <Outlet />
        </main>
      </div>
    </div>
  );
}

function NavigationGroup({ title, items, onNavigate }: { title: string; items: { label: string; path: string }[]; onNavigate: (event: MouseEvent<HTMLAnchorElement>) => void }) {
  return (
    <section className="nav-group" aria-labelledby={`${title}-navigation`}>
      <h2 id={`${title}-navigation`} className="nav-group__title">
        {title}
      </h2>
      <ul className="space-y-1">
        {items.map((item) => (
          <li key={item.path}>
            <NavLink
              className={({ isActive }) =>
                `nav-link ${isActive ? 'nav-link--active' : ''}`
              }
              to={item.path}
              end={item.path === '/'}
              onClick={onNavigate}
            >
              {item.label}
            </NavLink>
          </li>
        ))}
      </ul>
    </section>
  );
}

function usePageTitle(title: string) {
  useEffect(() => {
    document.title = `${title} | Riverside Community Hub`;
  }, [title]);
}

function Page({ title, browserTitle = title, description, children, headingRef }: { title: string; browserTitle?: string; description?: string; children?: ReactNode; headingRef?: RefObject<HTMLHeadingElement> }) {
  usePageTitle(browserTitle);
  return (
    <div className="page-stack">
      <header className="page-heading">
        <h1 ref={headingRef} tabIndex={headingRef ? -1 : undefined}>{title}</h1>
        {description && <p>{description}</p>}
      </header>
      {children}
    </div>
  );
}

function NotFound() {
  const heading = useRef<HTMLHeadingElement>(null);

  usePageTitle('Page not found');

  useEffect(() => {
    heading.current?.focus();
  }, []);

  return (
    <div className="page-stack">
      <header className="page-heading">
        <span className="section-label">404</span>
        <h1 ref={heading} tabIndex={-1}>Page not found</h1>
        <p>That link may be out of date or the page may have moved.</p>
      </header>
      <div className="flex flex-wrap items-center gap-4">
        <NavLink className="button" to="/">Back to home</NavLink>
        <NavLink className="text-button inline-flex items-center" to="/facilities">Browse facilities</NavLink>
      </div>
    </div>
  );
}

function Home() {
  const eventsHeading = useRef<HTMLHeadingElement>(null);
  const [eventState, setEventState] = useState<
    { status: 'loading' | 'error' } | { status: 'ready'; events: PublicCommunityEvent[] }
  >({ status: 'loading' });
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void loadPublicEvents(env.VITE_API_URL, controller.signal).then(
      (events) => {
        if (!controller.signal.aborted) setEventState({ status: 'ready', events });
      },
      () => {
        if (!controller.signal.aborted) setEventState({ status: 'error' });
      },
    );
    return () => controller.abort();
  }, [revision]);
  const retryEvents = () => {
    eventsHeading.current?.focus();
    setEventState({ status: 'loading' });
    setRevision((current) => current + 1);
  };
  const events = eventState.status === 'ready' ? eventState.events : [];
  return <Page title="Welcome to Riverside Community Hub" browserTitle="Home" description="A shared space for local people, groups, and community programmes.">
    <section className="rounded border border-slate-200 bg-white p-6">
      <h2 className="text-xl font-semibold">Get involved</h2>
      <p className="mt-2 text-slate-600">Explore facilities, make a donation, or create an account to manage bookings.</p>
    </section>
    <section><h2 ref={eventsHeading} tabIndex={-1} className="text-2xl font-semibold">Upcoming community events</h2>{eventState.status === 'loading' && <PublicLoadingState />}{eventState.status === 'error' && <><ErrorState message="Could not load upcoming events." /><button className="button button--small mt-2" type="button" onClick={retryEvents}>Try again</button></>}{eventState.status === 'ready' && events.length === 0 && <EmptyState message="No upcoming events have been posted yet." />}<div className="mt-4 grid gap-4 md:grid-cols-2">{events.map((event) => <article className="overflow-hidden rounded border border-slate-200 bg-white" key={event.id}>{event.poster_url && <img className="h-40 w-full object-cover" src={event.poster_url} alt={`Poster for ${event.title}`} />}<div className="p-5"><h3 className="text-xl font-semibold">{event.title}</h3><p className="mt-2">{new Date(event.starts_at).toLocaleString()}</p><p className="text-slate-600">{event.venue}</p></div></article>)}</div></section>
  </Page>;
}

function Facilities() {
  const facilitiesHeading = useRef<HTMLHeadingElement>(null);
  const { session } = useAuth();
  const accessToken = session?.access_token;
  const [resourceState, setResourceState] = useState<
    { status: 'loading' | 'error' } | { status: 'ready'; resources: PublicResource[] }
  >({ status: 'loading' });
  const [revision, setRevision] = useState(0);
  const [selectedImage, setSelectedImage] = useState<FacilityImage | null>(null);
  const imageTrigger = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setResourceState({ status: 'loading' });
    void loadPublicResources(env.VITE_API_URL, controller.signal, accessToken).then(
      (resources) => {
        if (!controller.signal.aborted) setResourceState({ status: 'ready', resources });
      },
      () => {
        if (!controller.signal.aborted) setResourceState({ status: 'error' });
      },
    );
    return () => controller.abort();
  }, [accessToken, revision]);
  const retryResources = () => {
    facilitiesHeading.current?.focus();
    setResourceState({ status: 'loading' });
    setRevision((current) => current + 1);
  };
  const resources = resourceState.status === 'ready' ? resourceState.resources : [];
  return <Page title="Facilities and equipment" description="Browse bookable rooms and equipment." headingRef={facilitiesHeading}>
    {resourceState.status === 'loading' && <PublicLoadingState />}
    {resourceState.status === 'error' && <><ErrorState message="Could not load facilities." /><button className="button button--small w-fit" type="button" onClick={retryResources}>Try again</button></>}
    {resourceState.status === 'ready' && resources.length === 0 && <EmptyState message="No resources are currently available." />}
    <div className="grid gap-4 md:grid-cols-2">{resources.map((resource) => { const image = facilityImages.get(resource.name); return <section className="rounded border border-slate-200 bg-white p-5" key={resource.id}><h2 className="text-xl font-semibold">{resource.name}</h2><p className="mt-1 text-sm text-slate-500">{resource.kind} · Capacity {resource.capacity}</p><p className="mt-3 text-slate-600">{resource.description}</p><p className="mt-3 text-sm">{resource.approval_required ? 'Staff approval required' : 'Usually approved automatically'}</p>{image && <button className="mt-4 rounded border border-slate-400 px-3 py-2" type="button" aria-label={`View image of ${resource.name}`} onClick={(event) => { imageTrigger.current = event.currentTarget; setSelectedImage(image); }}>View image</button>}</section>; })}</div>
    {selectedImage && (
      <FacilityImageDialog image={selectedImage} onClose={() => {
        setSelectedImage(null);
        // A session refresh can replace the facilities list while the dialog is open.
        const trigger = imageTrigger.current;
        if (trigger?.isConnected) trigger.focus();
        else facilitiesHeading.current?.focus();
        imageTrigger.current = null;
      }} />
    )}
  </Page>;
}

function FacilityImageDialog({ image, onClose }: { image: FacilityImage; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const [source, setSource] = useState<'preferred' | 'jpeg' | 'failed'>('preferred');
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      className="m-auto max-h-[calc(100dvh-3rem)] w-max max-w-[min(48rem,calc(100%_-_3rem))] rounded bg-white p-4 backdrop:bg-black/60"
      aria-label={`${image.name} image`}
    >
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-xl font-semibold">{image.name}</h2>
        <button ref={closeButton} className="rounded border border-slate-400 px-3 py-1" type="button" onClick={() => dialog.current?.close()}>Close</button>
      </div>
      {source === 'failed' ? (
        <div className="mt-4">
          <ErrorState message="Could not load this image." />
          <button className="button button--small mt-2" type="button" onClick={() => {
            closeButton.current?.focus();
            setLoaded(false);
            setSource('preferred');
          }}>Try again</button>
        </div>
      ) : (
        <>
          {!loaded && <div className="mt-4"><LoadingState /></div>}
          <picture key={source}>
            {source === 'preferred' && <source type="image/webp" srcSet={image.webp} />}
            <img
              className={`mt-4 max-h-[70vh] w-full object-contain${loaded ? '' : ' hidden'}`}
              src={image.jpeg}
              alt={image.name}
              onLoad={() => setLoaded(true)}
              onError={(event) => {
                setLoaded(false);
                // Browsers that support WebP do not automatically try the JPEG after a failed WebP request.
                setSource(source === 'preferred' && !event.currentTarget.currentSrc.endsWith(image.jpeg) ? 'jpeg' : 'failed');
              }}
            />
          </picture>
        </>
      )}
    </dialog>
  );
}

function DonationDrive() {
  const [email, setEmail] = useState('');
  const [amount, setAmount] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submissionInFlight = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const confirmation = useRef<HTMLParagraphElement>(null);
  const shouldFocusConfirmation = useRef(false);
  useEffect(() => {
    if (submitted && shouldFocusConfirmation.current) confirmation.current?.focus();
  }, [submitted]);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting || submissionInFlight.current) return;
    submissionInFlight.current = true;
    const form = event.currentTarget;
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch(`${env.VITE_API_URL}/api/donations/interest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, amount }),
      });
      const result = await readApiResponse<{ submitted?: unknown } | null>(response);
      if (result?.submitted !== true) {
        throw new Error('Unable to confirm your donation interest. Please contact the hub before submitting again.');
      }
      const active = document.activeElement;
      shouldFocusConfirmation.current = active === document.body || form.contains(active);
      setSubmitted(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to submit your interest.');
    } finally {
      submissionInFlight.current = false;
      setSubmitting(false);
    }
  };
  return <Page title="Donation Drive" description="Support local initiatives by contributing requested goods or funds.">
    {submitted ? <p ref={confirmation} tabIndex={-1} role="status" className="rounded border border-green-200 bg-green-50 p-6 text-green-800">Thank you. Your interest has been sent to the Riverside Community Hub team.</p> : <FormCard title="Register your interest" onSubmit={submit}><label className="block"><span className="font-medium">Email address</span><input required value={email} readOnly={submitting} onChange={(event) => setEmail(event.target.value)} className="mt-1 block w-full rounded border border-slate-300 p-2" type="email" /></label><label className="block"><span className="font-medium">Pledged amount (R)</span><input required min="0.01" step="0.01" value={amount} readOnly={submitting} onChange={(event) => setAmount(event.target.value)} className="mt-1 block w-full rounded border border-slate-300 p-2" type="number" inputMode="decimal" /></label>{error && <ErrorState message={error} />}<SubmitButton busy={submitting}>Submit interest</SubmitButton></FormCard>}
  </Page>;
}

function AuthPage({ signUp = false }: { signUp?: boolean }) {
  const navigate = useNavigate();
  const auth = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submissionInFlight = useRef(false);
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting || submissionInFlight.current) return;
    submissionInFlight.current = true;
    setSubmitting(true);
    setMessage(null);
    setError(null);
    try {
      if (signUp) {
        const result = await auth.signUp(email, password, fullName);
        if (!active.current) return;
        setMessage(result.needsEmailConfirmation ? 'Check your email to verify your account.' : 'Account created.');
        setPassword('');
      } else {
        await auth.signIn(email, password);
        // Keep the successful session, but respect navigation away from this form.
        if (active.current) navigate('/member/dashboard');
      }
    } catch (reason) {
      if (active.current) setError(reason instanceof Error ? reason.message : 'Unable to complete the request. Please try again.');
    } finally {
      submissionInFlight.current = false;
      if (active.current) setSubmitting(false);
    }
  };
  return <Page title={signUp ? 'Create an account' : 'Log in'} {...(signUp ? { description: 'Join Riverside Community Hub to manage your community activity.' } : {})}>
    <FormCard title={signUp ? 'Account details' : 'Your details'} onSubmit={submit}>
      {signUp && <label className="block"><span className="font-medium">Full name</span><input required value={fullName} readOnly={submitting} onChange={(event) => setFullName(event.target.value)} className="mt-1 block w-full rounded border border-slate-300 p-2" type="text" autoComplete="name" /></label>}
      <label className="block"><span className="font-medium">Email address</span><input required value={email} readOnly={submitting} onChange={(event) => setEmail(event.target.value)} className="mt-1 block w-full rounded border border-slate-300 p-2" type="email" autoComplete="email" /></label>
      <label className="block"><span className="font-medium">Password</span><input required minLength={8} value={password} readOnly={submitting} onChange={(event) => setPassword(event.target.value)} className="mt-1 block w-full rounded border border-slate-300 p-2" type="password" autoComplete={signUp ? "new-password" : "current-password"} /></label>
      {error && <ErrorState message={error} />}
      {message && <p role="status" className="text-green-700">{message}</p>}
      <SubmitButton busy={submitting}>{signUp ? 'Create account' : 'Log in'}</SubmitButton>
    </FormCard>
  </Page>;
}

function MemberDashboard() {
  const { loading, user, session } = useAuth();
  const accessToken = session?.access_token;
  const [membership, setMembership] = useState<
    { status: 'loading' | 'error' } | { status: 'ready'; expiresAt: string }
  >({ status: 'loading' });
  const [notifications, setNotifications] = useState<
    { status: 'loading' | 'error' } | { status: 'ready'; items: MemberNotification[] }
  >({ status: 'loading' });
  const [membershipRevision, setMembershipRevision] = useState(0);
  const [notificationRevision, setNotificationRevision] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const notificationHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (!accessToken) return;
    const controller = new AbortController();
    setMembership({ status: 'loading' });
    void readMemberDashboard<{ membership_expires_at?: unknown } | null>(
      `${env.VITE_API_URL}/api/profile`, accessToken, controller.signal,
    )
      .then((profile) => {
        if (controller.signal.aborted) return;
        const expiresAt = profile?.membership_expires_at;
        if (typeof expiresAt !== 'string' || !Number.isFinite(Date.parse(expiresAt))) {
          throw new Error('Incomplete membership details');
        }
        setMembership({ status: 'ready', expiresAt });
      })
      .catch(() => {
        if (!controller.signal.aborted) setMembership({ status: 'error' });
      });
    return () => controller.abort();
  }, [accessToken, membershipRevision]);

  useEffect(() => {
    if (!accessToken) return;
    const controller = new AbortController();
    setNotifications({ status: 'loading' });
    void readMemberDashboard<unknown>(
      `${env.VITE_API_URL}/api/notifications`, accessToken, controller.signal,
    )
      .then((result) => {
        if (controller.signal.aborted) return;
        setNotifications({ status: 'ready', items: parseMemberNotifications(result) });
      })
      .catch(() => {
        if (!controller.signal.aborted) setNotifications({ status: 'error' });
      });
    return () => controller.abort();
  }, [accessToken, notificationRevision]);

  if (loading) return <LoadingState />;
  if (!user) return <Navigate to="/login" replace />;
  const daysRemaining = membership.status === 'ready'
    ? Math.ceil((Date.parse(membership.expiresAt) - Date.now()) / 86400000)
    : null;
  return <Page title="Member dashboard" description="A summary of your community hub activity." headingRef={heading}>
    {membership.status === 'loading' && <p role="status" className="state state--loading">Loading membership details...</p>}
    {membership.status === 'error' && <div>
      <ErrorState message="Unable to load membership details." />
      <button className="button button--small mt-2" type="button" onClick={() => {
        heading.current?.focus();
        setMembership({ status: 'loading' });
        setMembershipRevision((current) => current + 1);
      }}>Retry membership details</button>
    </div>}
    {daysRemaining !== null && daysRemaining <= 30 && <p role="alert" className="rounded border border-amber-300 bg-amber-50 p-4 text-amber-900">Your membership expires in {Math.max(daysRemaining, 0)} days.</p>}
    <section className="rounded border border-slate-200 bg-white p-6">
      <h2 ref={notificationHeading} tabIndex={-1} className="text-xl font-semibold">Notifications</h2>
      {notifications.status === 'loading' && <LoadingState />}
      {notifications.status === 'error' && <>
        <ErrorState message="Unable to load notifications." />
        <button className="button button--small mt-2" type="button" onClick={() => {
          notificationHeading.current?.focus();
          setNotifications({ status: 'loading' });
          setNotificationRevision((current) => current + 1);
        }}>Try again</button>
      </>}
      {notifications.status === 'ready' && (notifications.items.length === 0
        ? <EmptyState message="You have no notifications." />
        : <ul className="mt-3 space-y-3">{notifications.items.slice(0, 5).map((notification) => <li className="border-b border-slate-200 pb-3" key={notification.id}><strong>{notification.title}</strong><p className="text-slate-600">{notification.message}</p></li>)}</ul>)}
    </section>
  </Page>;
}
function Profile() {
  const { session, loading, user } = useAuth();
  if (!user) return loading ? <LoadingState /> : <Navigate to="/login" replace />;
  // Keep the draft through token renewal, but never reuse it for another member.
  return <ProfileForm key={user.id} accessToken={session?.access_token} loading={loading} />;
}
function ProfileForm({ accessToken, loading }: { accessToken: string | undefined; loading: boolean }) {
  const [fullName, setFullName] = useState('');
  const [loadState, setLoadState] = useState<
    { status: 'loading' | 'ready' } | { status: 'error'; message: string }
  >({ status: 'loading' });
  const [loadRevision, setLoadRevision] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const saveInFlight = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const loaded = useRef(false);
  useEffect(() => {
    // Role verification still uses the current token. The form does not need
    // to reload a successfully read profile on an ordinary token refresh.
    if (loading || !accessToken || loaded.current) return;
    const controller = new AbortController();
    setLoadState({ status: 'loading' });
    setMessage(null);
    setError(null);
    void readMemberDashboard<{ full_name?: unknown } | null>(
      `${env.VITE_API_URL}/api/profile`, accessToken, controller.signal,
    )
      .then((profile) => {
        if (controller.signal.aborted) return;
        if (!profile || (typeof profile.full_name !== 'string' && profile.full_name !== null)) {
          throw new Error('Unable to load your profile. Please try again.');
        }
        loaded.current = true;
        setFullName(profile.full_name ?? '');
        setLoadState({ status: 'ready' });
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setLoadState({ status: 'error', message: reason instanceof Error
          ? (reason.name === 'AbortError' ? 'Loading your profile took too long. Please try again.' : reason.message)
          : 'Unable to load your profile. Please try again.' });
      });
    return () => controller.abort();
  }, [accessToken, loading, loadRevision]);
  const retry = () => {
    headingRef.current?.focus();
    setLoadState({ status: 'loading' });
    setLoadRevision((current) => current + 1);
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (loading || !accessToken || saving || saveInFlight.current || loadState.status !== 'ready') return;
    saveInFlight.current = true;
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      const response = await fetch(`${env.VITE_API_URL}/api/profile`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` }, body: JSON.stringify({ full_name: fullName }) });
      const body = await response.json().catch(() => null) as { error?: unknown; full_name?: unknown } | null;
      if (!response.ok) {
        setError(typeof body?.error === 'string' && body.error ? body.error : 'Unable to save profile.');
        return;
      }
      if (body?.full_name !== fullName.trim()) throw new Error('Incomplete profile response');
      setFullName(body.full_name);
      setMessage('Profile saved.');
    } catch {
      setError('Unable to confirm your profile update. Please check your connection and try again.');
    } finally {
      saveInFlight.current = false;
      setSaving(false);
    }
  };
  if (loading) return <LoadingState />;
  return <Page title="My profile" description="Review and update your account details." headingRef={headingRef}>
    {loadState.status === 'loading' && <LoadingState />}
    {loadState.status === 'error' && <>
      <ErrorState message={loadState.message} />
      <button className="button button--small" type="button" onClick={retry}>Try again</button>
    </>}
    {loadState.status === 'ready' && <FormCard title="Profile details" onSubmit={save}>
      {error && <ErrorState message={error} />}
      <label className="block"><span className="font-medium">Full name</span><input required value={fullName} readOnly={saving} onChange={(event) => { setFullName(event.target.value); setMessage(null); setError(null); }} className="mt-1 block w-full rounded border border-slate-300 p-2" type="text" autoComplete="name" /></label>
      {message && <p role="status">{message}</p>}
      <SubmitButton busy={saving}>Save changes</SubmitButton>
    </FormCard>}
  </Page>;
}
function Bookings({ create = false }: { create?: boolean }) {
  const { loading, user } = useAuth();
  if (!user) return loading ? <LoadingState /> : <Navigate to="/login" replace />;
  // Keep same-member drafts across token renewal, but reset all booking
  // state (including pending requests and pagination) for a different member.
  return <MemberBookings key={user.id} create={create} />;
}
function MemberBookings({ create }: { create: boolean }) {
  const { loading, session } = useAuth();
  const [bookings, setBookings] = useState<BookingHistoryItem[]>([]);
  const [bookingPage, setBookingPage] = useState(1);
  const [bookingPagination, setBookingPagination] = useState({ pageSize: 20, total: 0, hasMore: false });
  const [resourceState, setResourceState] = useState<
    { status: 'loading' | 'error' } | { status: 'ready'; items: Pick<Resource, 'id' | 'name'>[]; token: string }
  >({ status: 'loading' });
  const [resourceRevision, setResourceRevision] = useState(0);
  const bookingFormHeading = useRef<HTMLHeadingElement>(null);
  const [resourceId, setResourceId] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [cellphone, setCellphone] = useState('');
  const [notes, setNotes] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { minimized: formMinimized, setMinimized: setFormMinimized, minimizeButton, restoreButton } = useFormDisclosure();
  const [submitting, setSubmitting] = useState(false);
  const submissionInFlight = useRef(false);
  const [unconfirmedSubmission, setUnconfirmedSubmission] = useState(false);
  const [historyState, setHistoryState] = useState<
    { status: 'loading' | 'ready' } | { status: 'error'; message: string }
  >({ status: 'loading' });
  const [historyRevision, setHistoryRevision] = useState(0);
  const historyHeading = useRef<HTMLHeadingElement>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const cancellationInFlight = useRef(false);
  const [cancellationFeedback, setCancellationFeedback] = useState<
    { status: 'error' | 'success'; message: string } | null
  >(null);
  const accessToken = session?.access_token;
  const load = useCallback((page: number, signal: AbortSignal) => {
    if (!accessToken) return;
    const headers = { Authorization: `Bearer ${accessToken}` };
    setHistoryState({ status: 'loading' });
    void fetch(`${env.VITE_API_URL}/api/bookings?page=${page}&page_size=20`, { headers, signal })
      .then((response) => readApiResponse<unknown>(response))
      .then((response) => {
        if (signal.aborted) return;
        const bookingResult = parseBookingHistory(response, page, 20);
        setBookings(bookingResult.items);
        setBookingPagination({ pageSize: bookingResult.page_size, total: bookingResult.total, hasMore: bookingResult.has_more });
        setHistoryState({ status: 'ready' });
      })
      .catch((reason: unknown) => {
        if (signal.aborted) return;
        setHistoryState({ status: 'error', message: reason instanceof Error ? reason.message : 'Unable to load bookings.' });
      });
  }, [accessToken]);
  useEffect(() => {
    const controller = new AbortController();
    load(bookingPage, controller.signal);
    return () => controller.abort();
  }, [bookingPage, historyRevision, load]);
  // The catalogue and history are independent reads. A failure in one must not hide the other.
  useEffect(() => {
    if (!create || !accessToken) return;
    const controller = new AbortController();
    setResourceState({ status: 'loading' });
    void fetch(`${env.VITE_API_URL}/api/resources`, {
      headers: { Authorization: `Bearer ${accessToken}` }, signal: controller.signal,
    })
      .then((response) => readApiResponse<{ items: Pick<Resource, 'id' | 'name'>[] }>(response))
      .then((result) => {
        if (controller.signal.aborted) return;
        const items = result?.items;
        if (!Array.isArray(items) || !items.every((item) => item && typeof item.id === 'string' && item.id.trim() && typeof item.name === 'string' && item.name.trim()) || new Set(items.map((item) => item.id)).size !== items.length) {
          throw new Error('Incomplete resource catalogue');
        }
        setResourceState({ status: 'ready', items, token: accessToken });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResourceState({ status: 'error' });
      });
    return () => controller.abort();
  }, [create, accessToken, resourceRevision]);
  const resourceStatus = resourceState.status === 'ready' && resourceState.token !== accessToken ? 'loading' : resourceState.status;
  const resources = resourceState.status === 'ready' && resourceStatus === 'ready' ? resourceState.items : [];
  const selectedResource = resources.some((resource) => resource.id === resourceId);
  const retryResources = () => {
    bookingFormHeading.current?.focus();
    setResourceState({ status: 'loading' });
    setResourceRevision((current) => current + 1);
  };
  const refreshHistory = () => setHistoryRevision((current) => current + 1);
  const retryHistory = () => {
    historyHeading.current?.focus();
    setHistoryState({ status: 'loading' });
    refreshHistory();
  };
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  const availabilityUrl = selectedResource && end > start
    ? `${env.VITE_API_URL}/api/resources/${encodeURIComponent(resourceId)}/availability?start=${encodeURIComponent(start.toISOString())}&end=${encodeURIComponent(end.toISOString())}`
    : null;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (loading || !session || !selectedResource || submissionInFlight.current || unconfirmedSubmission) return;
    submissionInFlight.current = true;
    setSubmitting(true);
    setError(null);
    setMessage(null);
    try {
      const start = new Date(startsAt);
      const end = new Date(endsAt);
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
        setError('Choose a date and time during opening hours: Monday-Friday 06:00-21:00, Saturday 08:00-18:00, or Sunday 09:00-15:00. Bookings must be 30 minutes to 2 hours.');
        return;
      }
      const duration = end.getTime() - start.getTime();
      if (duration < 30 * 60 * 1000 || duration > 2 * 60 * 60 * 1000) {
        setError('Booking duration must be at least 30 minutes and no more than 2 hours.');
        return;
      }
      if (start.toDateString() !== end.toDateString()) {
        setError('Bookings must start and end on the same date during opening hours: Monday-Friday 06:00-21:00, Saturday 08:00-18:00, or Sunday 09:00-15:00.');
        return;
      }
      const day = start.getDay();
      const openingHour = day === 0 ? 9 : day === 6 ? 8 : 6;
      const closingHour = day === 0 ? 15 : day === 6 ? 18 : 21;
      if (start.getHours() < openingHour || end.getHours() > closingHour || (end.getHours() === closingHour && end.getMinutes() > 0) || (start.getHours() === closingHour && start.getMinutes() > 0)) {
        setError('Choose a time during opening hours: Monday-Friday 06:00-21:00, Saturday 08:00-18:00, or Sunday 09:00-15:00.');
        return;
      }
      const response = await fetch(`${env.VITE_API_URL}/api/bookings`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` }, body: JSON.stringify({ resource_id: resourceId, starts_at: start.toISOString(), ends_at: end.toISOString(), cellphone, notes: notes || null }) });
      const body = await response.json().catch(() => null) as { error?: unknown; id?: unknown; status?: unknown; resource_id?: unknown } | null;
      if (!response.ok) {
        if (response.status >= 500 || response.status === 408) throw new Error('Unconfirmed booking response');
        setError(typeof body?.error === 'string' && body.error ? body.error : 'Unable to create booking');
        return;
      }
      if (typeof body?.id !== 'string' || !body.id.trim() ||
          (body.status !== 'pending' && body.status !== 'approved') || body.resource_id !== resourceId) {
        throw new Error('Incomplete booking response');
      }
      setMessage('Booking request submitted.');
      setCellphone('');
      setNotes('');
      refreshHistory();
    } catch {
      setUnconfirmedSubmission(true);
      refreshHistory();
    } finally {
      submissionInFlight.current = false;
      setSubmitting(false);
    }
  };
  const cancel = async (id: string, trigger: HTMLButtonElement) => {
    if (loading || !session || cancellationInFlight.current) return;
    cancellationInFlight.current = true;
    setCancellingId(id);
    setCancellationFeedback(null);
    try {
      const response = await fetch(`${env.VITE_API_URL}/api/bookings/${encodeURIComponent(id)}/cancel`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { error?: unknown } | null;
        setCancellationFeedback({
          status: 'error',
          message: typeof body?.error === 'string' && body.error
            ? body.error
            : 'Unable to cancel booking. Please refresh the page and check its status.',
        });
        return;
      }
      const body = await response.json() as { id?: string; status?: string } | null;
      if (body?.id !== id || body.status !== 'cancelled') throw new Error('Incomplete cancellation response');
      setCancellationFeedback({ status: 'success', message: 'Booking cancelled.' });
      if (document.activeElement === trigger) historyHeading.current?.focus();
      refreshHistory();
    } catch {
      setCancellationFeedback({
        status: 'error',
        message: 'Unable to confirm cancellation. Refresh this page to check your booking before trying again.',
      });
    } finally {
      cancellationInFlight.current = false;
      setCancellingId(null);
    }
  };
  if (loading) return <LoadingState />;
  const history = <section>
    <h2 ref={historyHeading} tabIndex={-1} className="text-xl font-semibold">Booking history</h2>
    {cancellationFeedback?.status === 'error' && <ErrorState message={cancellationFeedback.message} />}
    {cancellationFeedback?.status === 'success' && <p role="status" className="text-green-700">{cancellationFeedback.message}</p>}
    {historyState.status === 'loading' && <LoadingState />}
    {historyState.status === 'error' && <>
      <ErrorState message={historyState.message} />
      <button className="button button--small mt-2" type="button" onClick={retryHistory}>Try again</button>
    </>}
    {historyState.status === 'ready' && <>
      {bookings.length === 0 ? <EmptyState message={!create && bookingPage > 1 ? 'No bookings on this page.' : 'You have no bookings.'} /> :
      <div className="mt-3 space-y-3">{bookings.map((booking) => <article className="rounded border border-slate-200 bg-white p-4" key={booking.id}><h3 className="font-semibold">{booking.resource?.name ?? 'Resource'}</h3><p>{new Date(booking.starts_at).toLocaleString()} to {new Date(booking.ends_at).toLocaleString()}</p><p className="text-sm text-slate-600">Status: {booking.status}</p>{booking.status === 'pending' && <button className="mt-3 rounded border border-slate-400 px-3 py-1 aria-disabled:opacity-50" type="button" aria-disabled={cancellingId !== null} aria-busy={cancellingId === booking.id} onClick={(event) => void cancel(booking.id, event.currentTarget)}>{cancellingId === booking.id ? 'Cancelling...' : 'Cancel request'}</button>}</article>)}</div>}
      {!create && (bookings.length > 0 || bookingPage > 1) && <PaginationControls page={bookingPage} {...bookingPagination} onPageChange={(next) => { historyHeading.current?.focus(); setBookingPage(next); }} />}
    </>}
  </section>;
  if (!create) return <Page title="My bookings" description="Review your current and past bookings."><div className="flex justify-end"><NavLink className="rounded bg-blue-700 px-4 py-2 font-semibold text-white" to="/member/bookings/new">Create a booking</NavLink></div>{error && <ErrorState message={error} />}{history}</Page>;
  return <Page title="My bookings" description="Request a resource and manage your pending bookings.">{error && <ErrorState message={error} />}{unconfirmedSubmission && <ErrorState message="Unable to confirm your booking request. Check your booking history before starting another request." />}{formMinimized ? <button ref={restoreButton} className="rounded border border-slate-400 px-4 py-2" type="button" onClick={() => setFormMinimized(false)}>Restore booking form</button> : <FormCard title="Request a booking" headingRef={bookingFormHeading} onSubmit={submit}><div className="flex justify-end"><button ref={minimizeButton} className="text-sm underline" type="button" disabled={submitting} onClick={() => setFormMinimized(true)}>Minimize form</button></div><label className="block"><span className="font-medium">Resource</span><select required disabled={submitting || unconfirmedSubmission || resources.length === 0} value={selectedResource ? resourceId : ''} onChange={(event) => setResourceId(event.target.value)} className="mt-1 block w-full rounded border border-slate-300 p-2"><option value="">Select a resource</option>{resources.map((resource) => <option key={resource.id} value={resource.id}>{resource.name}</option>)}</select></label>{resourceStatus === 'loading' && <p role="status" className="state state--loading">Loading resources…</p>}{resourceStatus === 'error' && <><ErrorState message="Unable to load resources. Please try again." /><button className="button button--small" type="button" onClick={retryResources}>Retry resources</button></>}{resourceStatus === 'ready' && resources.length === 0 && <EmptyState message="No resources are currently available." />}<label className="block"><span className="font-medium">Starts</span><input required type="datetime-local" value={startsAt} readOnly={submitting || unconfirmedSubmission} onChange={(event) => setStartsAt(event.target.value)} className="mt-1 block w-full rounded border border-slate-300 p-2" /></label><label className="block"><span className="font-medium">Ends</span><input required type="datetime-local" value={endsAt} readOnly={submitting || unconfirmedSubmission} onChange={(event) => setEndsAt(event.target.value)} className="mt-1 block w-full rounded border border-slate-300 p-2" /></label><label className="block"><span className="font-medium">Cellphone number</span><input required type="tel" inputMode="tel" autoComplete="tel" value={cellphone} readOnly={submitting || unconfirmedSubmission} onChange={(event) => setCellphone(event.target.value)} className="mt-1 block w-full rounded border border-slate-300 p-2" placeholder="e.g. +27 82 123 4567" /></label>{availabilityUrl && session && <BookingAvailability key={availabilityUrl} url={availabilityUrl} accessToken={session.access_token} resourceId={resourceId} start={start.toISOString()} end={end.toISOString()} />}<label className="block"><span className="font-medium">Notes</span><textarea value={notes} readOnly={submitting || unconfirmedSubmission} onChange={(event) => setNotes(event.target.value)} className="mt-1 block w-full rounded border border-slate-300 p-2" /></label>{message && <p role="status" className="text-green-700">{message}</p>}<SubmitButton busy={submitting} disabled={unconfirmedSubmission || !selectedResource}>Submit request</SubmitButton></FormCard>}{history}</Page>;
}

function BookingAvailability({ url, accessToken, resourceId, start, end }: { url: string; accessToken: string; resourceId: string; start: string; end: string }) {
  const [status, setStatus] = useState<'checking' | 'clear' | 'conflict' | 'unavailable'>('checking');
  const [revision, setRevision] = useState(0);
  const statusRegion = useRef<HTMLDivElement>(null);
  const retry = () => {
    statusRegion.current?.focus();
    setStatus('checking');
    setRevision((current) => current + 1);
  };
  useEffect(() => {
    const controller = new AbortController();
    setStatus('checking');
    void fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: controller.signal,
    })
      .then((response) => readApiResponse<unknown>(response))
      .then((result) => {
        if (!controller.signal.aborted) setStatus(parseBookingAvailability(result, resourceId, start, end) ? 'conflict' : 'clear');
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus('unavailable');
      });
    return () => controller.abort();
  }, [url, accessToken, resourceId, start, end, revision]);

  const feedback = {
    checking: ['border-slate-200 bg-white text-slate-700', 'Checking availability…'],
    clear: ['border-green-200 bg-green-50 text-green-800', 'No active booking is shown for this range.'],
    conflict: ['border-red-200 bg-red-50 text-red-800', 'This resource has an active booking in the selected range.'],
    unavailable: ['border-amber-300 bg-amber-50 text-amber-900', 'Availability couldn’t be checked. You can still submit a booking request.'],
  };
  const [style, message] = feedback[status];
  return <div>
    <div ref={statusRegion} role="status" tabIndex={-1}><p className={`rounded border p-3 ${style}`}>{message}</p></div>
    {status === 'unavailable' && <button className="button button--small mt-2" type="button" onClick={retry}>Retry availability</button>}
  </div>;
}

const staffPages: Record<string, { title: string; description: string; message: string }> = {
  '/member/bookings/new': { title: 'Create booking', description: 'Request a resource booking.', message: '' },
  '/staff/dashboard': { title: 'Staff and admin dashboard', description: 'An overview of hub activity and tasks.', message: 'Dashboard metrics will appear here.' },
  '/staff/booking-requests': { title: 'Bookings', description: 'Review requests and booking history.', message: 'There are no bookings to review.' },
  '/staff/members': { title: 'Members', description: 'View and manage registered community members.', message: 'Member records will appear here.' },
  '/staff/donations': { title: 'Donations', description: 'Track donation drive activity.', message: 'Donation records will appear here.' },
};

const allowedStaffPaths = new Set(['/staff/dashboard', '/staff/booking-requests']);

function StaffPage({ path }: { path: string }) {
  const { loading, user, role, roleError } = useAuth();
  const page = staffPages[path];
  if (path === '/member/bookings/new') return <Bookings create />;
  if (loading) return <LoadingState />;
  if (!user) return <Navigate to="/login" replace />;
  if (roleError) return <Page title="Account access" description="Staff features are unavailable until your permissions can be verified." />;
  if (!role || (role !== 'staff' && role !== 'admin')) return <Navigate to="/member/dashboard" replace />;
  if (role === 'staff' && !allowedStaffPaths.has(path)) return <Navigate to="/staff/dashboard" replace />;
  if (!page) return <ErrorState message="Staff page not found." />;
  if (path === '/staff/booking-requests') return <StaffBookingQueue />;
  if (path === '/staff/dashboard') return <StaffDashboard />;
  if (path === '/staff/members') return <AdminMembers />;
  if (path === '/staff/donations') return <AdminDonationInterests />;
  return <Page title={page.title} description={page.description}><section className="overflow-x-auto rounded border border-slate-200 bg-white"><table className="w-full min-w-[500px] text-left text-sm"><caption className="p-4 text-left font-semibold">Current records</caption><thead className="border-y border-slate-200 bg-slate-50"><tr><th className="p-4" scope="col">Name</th><th className="p-4" scope="col">Status</th><th className="p-4" scope="col">Action</th></tr></thead><tbody><tr><td className="p-4 text-slate-600" colSpan={3}>{page.message}</td></tr></tbody></table></section></Page>;
}

type StaffBookingPage =
  { status: 'loading' | 'error' } |
  { status: 'ready'; items: StaffBookingItem[]; pagination: { pageSize: number; total: number; hasMore: boolean } };

function useStaffBookingList(accessToken: string | undefined, kind: StaffBookingListKind) {
  const endpoint = kind === 'pending' ? '/api/staff/bookings' : '/api/staff/dashboard/booking-decisions';
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<StaffBookingPage>({ status: 'loading' });
  useEffect(() => {
    if (!accessToken) return;
    const controller = new AbortController();
    setState({ status: 'loading' });
    void fetch(`${env.VITE_API_URL}${endpoint}?page=${page}&page_size=20`, {
      headers: { Authorization: `Bearer ${accessToken}` }, signal: controller.signal,
    }).then((response) => readApiResponse<unknown>(response))
      .then((response) => {
        if (controller.signal.aborted) return;
        const result = parseStaffBookingList(response, kind, page, 20);
        setState({ status: 'ready', items: result.items, pagination: { pageSize: result.page_size, total: result.total, hasMore: result.has_more } });
      }).catch(() => {
        if (!controller.signal.aborted) setState({ status: 'error' });
      });
    return () => controller.abort();
  }, [accessToken, endpoint, kind, page, revision]);
  return {
    state, page,
    changePage: (next: number) => { setState({ status: 'loading' }); setPage(next); },
    reload: () => { setState({ status: 'loading' }); setRevision((current) => current + 1); },
  };
}

function StaffBookingQueue() {
  const { session, role, user } = useAuth();
  const pending = useStaffBookingList(session?.access_token, 'pending');
  const history = useStaffBookingList(session?.access_token, 'history');
  const pendingHeading = useRef<HTMLHeadingElement>(null);
  const historyHeading = useRef<HTMLHeadingElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [decisionFeedback, setDecisionFeedback] = useState<{ status: 'success' | 'error'; message: string } | null>(null);
  const [deciding, setDeciding] = useState(false);
  const decisionInFlight = useRef(false);
  const [exporting, setExporting] = useState(false);
  const exportRequest = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    setExporting(false);
    setError(null);
    return () => {
      exportRequest.current?.abort();
      exportRequest.current = null;
    };
  }, [user?.id, role]);
  const decide = async (id: string, status: 'approved' | 'declined') => {
    if (!session || decisionInFlight.current || pending.state.status !== 'ready') return;
    decisionInFlight.current = true;
    pendingHeading.current?.focus();
    setDeciding(true);
    setError(null);
    setDecisionFeedback(null);
    try {
      const response = await fetch(`${env.VITE_API_URL}/api/staff/bookings/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ status }),
      });
      const body = await response.json().catch(() => null) as { id?: unknown; status?: unknown; error?: unknown } | null;
      if (!response.ok) {
        if (response.status >= 500 || response.status === 408) throw new Error('Unconfirmed booking decision');
        setDecisionFeedback({ status: 'error', message: typeof body?.error === 'string' && body.error
          ? body.error : 'Unable to update booking.' });
        return;
      }
      if (body?.id !== id || body.status !== status) throw new Error('Incomplete booking decision response');
      setDecisionFeedback({ status: 'success', message: 'Booking decision saved.' });
      pending.reload();
      history.reload();
    } catch {
      setDecisionFeedback({ status: 'error', message: 'Could not confirm the booking decision. Check the refreshed pending requests and booking history before trying again.' });
      pending.reload();
      history.reload();
    } finally {
      decisionInFlight.current = false;
      setDeciding(false);
    }
  };
  const downloadHistory = async () => {
    if (!session || role !== 'admin' || exportRequest.current) return;
    const controller = new AbortController();
    exportRequest.current = controller;
    setExporting(true);
    setError(null);
    try {
      const response = await fetch(`${env.VITE_API_URL}/api/staff/bookings/export.csv`, {
        headers: { Authorization: `Bearer ${session.access_token}` }, signal: controller.signal,
      });
      if (!response.ok || response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'text/csv') {
        throw new Error('Unable to export booking history.');
      }
      const blob = await response.blob();
      if (controller.signal.aborted || exportRequest.current !== controller) return;
      if (!blob.size) throw new Error('Unable to export booking history.');
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      try {
        link.href = url;
        link.download = 'riverside-booking-history.csv';
        link.click();
      } finally {
        link.remove();
        window.URL.revokeObjectURL(url);
      }
    } catch {
      if (!controller.signal.aborted && exportRequest.current === controller) {
        setError('Unable to export booking history. Please try again.');
      }
    } finally {
      if (exportRequest.current === controller) {
        exportRequest.current = null;
        setExporting(false);
      }
    }
  };
  return <Page title="Bookings" description="Review requests and booking history.">
    {error && <ErrorState message={error} />}
    <section>
      <div className="flex items-center justify-between gap-4"><h2 ref={pendingHeading} tabIndex={-1}>Pending requests</h2>{role === 'admin' && <button className="rounded bg-blue-700 px-4 py-2 font-semibold text-white" type="button" disabled={exporting} aria-busy={exporting} onClick={() => void downloadHistory()}>{exporting ? 'Exporting booking history...' : 'Export booking history'}</button>}</div>
      {deciding && <p role="status" className="state state--loading">Saving booking decision...</p>}
      {decisionFeedback && (decisionFeedback.status === 'error'
        ? <ErrorState message={decisionFeedback.message} />
        : <p role="status" className="text-green-700">{decisionFeedback.message}</p>)}
      {pending.state.status === 'loading' && <LoadingState />}
      {pending.state.status === 'error' && <><ErrorState message="Unable to load pending booking requests." /><button className="button button--small mt-2" type="button" onClick={() => { pendingHeading.current?.focus(); pending.reload(); }}>Try again</button></>}
      {pending.state.status === 'ready' && <>
        {pending.state.items.length === 0 ? <EmptyState message={pending.page > 1 ? "No pending requests on this page." : "There are no pending booking requests."} /> : <div className="space-y-3">{pending.state.items.map((item) => <article className="rounded border border-slate-200 bg-white p-4" key={item.id}><h3 className="font-semibold">{item.resources?.name ?? 'Resource'}</h3><p>Requested by {item.profiles?.full_name ?? 'Member'}</p><p>Cellphone: {item.cellphone ?? 'Not provided'}</p><p>{new Date(item.starts_at).toLocaleString()} to {new Date(item.ends_at).toLocaleString()}</p><div className="mt-3 flex gap-2"><button className="rounded bg-green-700 px-3 py-1 font-semibold text-white disabled:opacity-50" type="button" disabled={deciding} onClick={() => void decide(item.id, 'approved')}>Approve</button><button className="rounded border border-slate-400 px-3 py-1 disabled:opacity-50" type="button" disabled={deciding} onClick={() => void decide(item.id, 'declined')}>Reject</button></div></article>)}</div>}
        {(pending.state.items.length > 0 || pending.page > 1) && <PaginationControls page={pending.page} {...pending.state.pagination} onPageChange={(next) => { pendingHeading.current?.focus(); pending.changePage(next); }} />}
      </>}
    </section>
    <section>
      <h2 ref={historyHeading} tabIndex={-1}>Booking history</h2>
      {history.state.status === 'loading' && <LoadingState />}
      {history.state.status === 'error' && <><ErrorState message="Unable to load booking history." /><button className="button button--small mt-2" type="button" onClick={() => { historyHeading.current?.focus(); history.reload(); }}>Try again</button></>}
      {history.state.status === 'ready' && <>
        {history.state.items.length === 0 ? <EmptyState message={history.page > 1 ? "No booking decisions on this page." : "No booking decisions have been recorded."} /> : <div className="space-y-3">{history.state.items.map((item) => <article className="border-b border-slate-200 pb-3" key={item.id}><p className="font-semibold">{item.resources?.name ?? 'Resource'}: {item.status}</p><p className="text-sm text-slate-600">Member: {item.profiles?.full_name ?? 'Member'} · Cellphone: {item.cellphone ?? 'Not provided'} · Reviewed by: {item.reviewer?.full_name ?? 'Staff member'}</p>{item.reviewed_at && <p className="text-sm text-slate-500">{new Date(item.reviewed_at).toLocaleString()}</p>}</article>)}</div>}
        {(history.state.items.length > 0 || history.page > 1) && <PaginationControls page={history.page} {...history.state.pagination} onPageChange={(next) => { historyHeading.current?.focus(); history.changePage(next); }} />}
      </>}
    </section>
  </Page>;
}

function StaffDashboard() {
  return <Page title="Staff dashboard" description="Manage community events and staff activity."><EventManagement /></Page>;
}

function EventManagement() {
  const { session } = useAuth();
  const heading = useRef<HTMLHeadingElement>(null);
  const [eventState, setEventState] = useState<
    { status: 'loading' | 'error' } | { status: 'ready'; events: PublicCommunityEvent[] }
  >({ status: 'loading' });
  const [revision, setRevision] = useState(0);
  const [deleteFeedback, setDeleteFeedback] = useState<{ status: 'success' | 'error'; message: string } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const deletionInFlight = useRef(false);
  const load = () => {
    setEventState({ status: 'loading' });
    setRevision((current) => current + 1);
  };
  useEffect(() => {
    const controller = new AbortController();
    void loadPublicEvents(env.VITE_API_URL, controller.signal).then((events) => {
      if (controller.signal.aborted) return;
      setEventState({ status: 'ready', events });
    }).catch(() => {
      if (!controller.signal.aborted) setEventState({ status: 'error' });
    });
    return () => controller.abort();
  }, [revision]);
  const events = eventState.status === 'ready' ? eventState.events : [];
  const remove = async (eventId: string) => {
    if (!session || deletionInFlight.current || eventState.status !== 'ready') return;
    deletionInFlight.current = true;
    heading.current?.focus();
    setDeleting(true);
    setDeleteFeedback(null);
    try {
      const response = await fetch(`${env.VITE_API_URL}/api/events/${encodeURIComponent(eventId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (!response.ok) {
        if (response.status >= 500 || response.status === 408) throw new Error('Unconfirmed event deletion');
        const body = await response.json().catch(() => null) as { error?: unknown } | null;
        setDeleteFeedback({ status: 'error', message: typeof body?.error === 'string' && body.error
          ? body.error : 'Unable to delete community event.' });
        return;
      }
      if (response.status !== 204) throw new Error('Unexpected event deletion response');
      setDeleteFeedback({ status: 'success', message: 'Event deleted.' });
      load();
    } catch {
      setDeleteFeedback({ status: 'error', message: 'Could not confirm event deletion. Check the refreshed list before trying again.' });
      load();
    } finally {
      deletionInFlight.current = false;
      setDeleting(false);
    }
  };
  return <div className="space-y-6"><EventForm onPosted={load} listReady={eventState.status === 'ready'} /><section><h2 ref={heading} tabIndex={-1}>Posted events</h2>
    {deleting && <p role="status" className="state state--loading">Deleting event...</p>}
    {deleteFeedback && (deleteFeedback.status === 'error'
      ? <ErrorState message={deleteFeedback.message} />
      : <p role="status" className="text-green-700">{deleteFeedback.message}</p>)}
    {eventState.status === 'loading' && <PublicLoadingState />}{eventState.status === 'error' && <><ErrorState message="Unable to load posted events." /><button className="button button--small mt-2" type="button" onClick={() => { heading.current?.focus(); load(); }}>Try again</button></>}{eventState.status === 'ready' && (events.length === 0 ? <EmptyState message="No upcoming community events have been posted." /> : <div className="space-y-3">{events.map((event) => <article className="rounded border border-slate-200 bg-white p-4" key={event.id}><div className="flex items-start justify-between gap-4"><div><h3>{event.title}</h3><p>{new Date(event.starts_at).toLocaleString()} · {event.venue}</p></div><button className="rounded border border-slate-400 px-3 py-1 disabled:opacity-50" type="button" disabled={deleting} onClick={() => void remove(event.id)}>Delete event</button></div></article>)}</div>)}</section></div>;
}

function EventForm({ onPosted, listReady }: { onPosted: () => void; listReady: boolean }) {
  const { session } = useAuth();
  const [title, setTitle] = useState('');
  const [posterFile, setPosterFile] = useState<File | null>(null);
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [venue, setVenue] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const { minimized, setMinimized, minimizeButton, restoreButton } = useFormDisclosure();
  const submissionInFlight = useRef(false);
  const formHeading = useRef<HTMLHeadingElement>(null);
  const posterInput = useRef<HTMLInputElement>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!session || minimized || submissionInFlight.current || unconfirmed) return;
    submissionInFlight.current = true;
    formHeading.current?.focus();
    setSubmitting(true);
    setError(null);
    setMessage(null);
    let postStarted = false;
    try {
      const start = new Date(startsAt).toISOString();
      const end = endsAt ? new Date(endsAt).toISOString() : null;
      let posterUrl: string | null = null;
      if (posterFile) {
        if (!posterFile.type.startsWith('image/') || posterFile.size > 5 * 1024 * 1024) {
          setError('Choose an image file smaller than 5 MB.');
          return;
        }
        const extension = posterFile.name.split('.').pop()?.toLowerCase() ?? 'jpg';
        const path = `${session.user.id}/${crypto.randomUUID()}.${extension}`;
        const { error: uploadError } = await supabase.storage.from('event-posters').upload(path, posterFile, { contentType: posterFile.type, upsert: false });
        if (uploadError) { setError(`Unable to upload poster image: ${uploadError.message}`); return; }
        posterUrl = supabase.storage.from('event-posters').getPublicUrl(path).data.publicUrl;
      }
      postStarted = true;
      const response = await fetch(`${env.VITE_API_URL}/api/events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ title, poster_url: posterUrl, starts_at: start, ends_at: end, venue }),
      });
      const body = await response.json().catch(() => null) as Partial<CommunityEvent> & { error?: unknown } | null;
      if (!response.ok) {
        if (response.status >= 500 || response.status === 408) throw new Error('Unconfirmed event creation');
        setError(typeof body?.error === 'string' && body.error ? body.error : 'Unable to create event.');
        return;
      }
      if (response.status !== 201 || typeof body?.id !== 'string' || !body.id.trim() ||
        body.title !== title.trim() || body.venue !== venue.trim() ||
        typeof body.starts_at !== 'string' || Date.parse(body.starts_at) !== Date.parse(start) ||
        (end === null ? body.ends_at !== null : typeof body.ends_at !== 'string' || Date.parse(body.ends_at) !== Date.parse(end)) ||
        body.poster_url !== posterUrl || body.created_by !== session.user.id) {
        throw new Error('Incomplete event creation response');
      }
      setTitle(''); setPosterFile(null); setStartsAt(''); setEndsAt(''); setVenue('');
      if (posterInput.current) posterInput.current.value = '';
      setMessage('Event posted successfully.');
      onPosted();
    } catch {
      if (postStarted) {
        setUnconfirmed(true);
        setError('Could not confirm event creation. Your draft is preserved. Check the refreshed posted events before trying again to avoid a duplicate.');
        onPosted();
      } else {
        setError('Unable to prepare the event. Check the date and poster, then try again.');
      }
    } finally {
      submissionInFlight.current = false;
      setSubmitting(false);
    }
  };
  // Keep the file input mounted while collapsed so its native selection stays visible on restore.
  return <>
    {minimized && <section className="border-2 border-black bg-white p-4"><div className="flex items-center justify-between gap-4"><h2>Post a community event</h2><button ref={restoreButton} className="rounded border border-slate-400 px-3 py-1" type="button" onClick={() => setMinimized(false)}>Restore form</button></div></section>}
    <FormCard title="Post a community event" headingRef={formHeading} onSubmit={submit} hidden={minimized}>
    <div className="flex justify-end"><button ref={minimizeButton} className="text-sm underline" type="button" disabled={submitting || unconfirmed} onClick={() => setMinimized(true)}>Minimize form</button></div>
    <label className="block"><span className="font-medium">Event name</span><input required disabled={submitting} value={title} onChange={(event) => setTitle(event.target.value)} className="mt-1 block w-full rounded border border-slate-300 p-2" /></label>
    <label className="block"><span className="font-medium">Poster image</span><input ref={posterInput} disabled={submitting} accept="image/*" type="file" onChange={(event) => setPosterFile(event.target.files?.[0] ?? null)} className="mt-1 block w-full rounded border border-slate-300 p-2" /></label>
    <label className="block"><span className="font-medium">Starts</span><input required disabled={submitting} type="datetime-local" value={startsAt} onChange={(event) => setStartsAt(event.target.value)} className="mt-1 block w-full rounded border border-slate-300 p-2" /></label>
    <label className="block"><span className="font-medium">Ends (optional)</span><input disabled={submitting} type="datetime-local" value={endsAt} onChange={(event) => setEndsAt(event.target.value)} className="mt-1 block w-full rounded border border-slate-300 p-2" /></label>
    <label className="block"><span className="font-medium">Venue</span><input required disabled={submitting} value={venue} onChange={(event) => setVenue(event.target.value)} className="mt-1 block w-full rounded border border-slate-300 p-2" /></label>
    {error && <ErrorState message={error} />}
    {unconfirmed && <button className="button button--small" type="button" disabled={!listReady} onClick={() => { formHeading.current?.focus(); setUnconfirmed(false); setError(null); }}>I checked the posted events</button>}
    {message && <p role="status" className="text-green-700">{message}</p>}
    <SubmitButton busy={submitting} disabled={unconfirmed}>Post event</SubmitButton>
    </FormCard>
  </>;
}

function useFormDisclosure() {
  const [minimized, setMinimizedState] = useState(false);
  const minimizeButton = useRef<HTMLButtonElement>(null);
  const restoreButton = useRef<HTMLButtonElement>(null);
  const focusOnToggle = useRef(false);
  const setMinimized = (next: boolean) => {
    focusOnToggle.current = true;
    setMinimizedState(next);
  };
  useLayoutEffect(() => {
    if (!focusOnToggle.current) return;
    focusOnToggle.current = false;
    (minimized ? restoreButton : minimizeButton).current?.focus();
  }, [minimized]);
  return { minimized, setMinimized, minimizeButton, restoreButton };
}

function SubmitButton({ busy, disabled = false, children }: { busy: boolean; disabled?: boolean; children: ReactNode }) { return <button className="rounded bg-blue-700 px-4 py-2 font-semibold text-white" type="submit" disabled={busy || disabled} aria-busy={busy}>{busy && <span className="button-spinner" aria-hidden="true" />}{busy ? 'Submitting...' : children}</button>; }
function FormCard({ title, children, onSubmit, headingRef, hidden }: { title: string; children: ReactNode; onSubmit?: (event: FormEvent<HTMLFormElement>) => void; headingRef?: RefObject<HTMLHeadingElement>; hidden?: boolean }) { return <form hidden={hidden} className="form-card max-w-lg space-y-4" onSubmit={onSubmit ?? ((event) => event.preventDefault())}><span className="section-label">FORM / ACTION</span><h2 ref={headingRef} tabIndex={headingRef ? -1 : undefined}>{title}</h2>{children}</form>; }
function LoadingState() { return <p role="status" className="state state--loading">Loading...</p>; }

function PublicLoadingState() {
  const [takingLonger, setTakingLonger] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setTakingLonger(true), 8_000);
    return () => window.clearTimeout(timer);
  }, []);
  return <p role="status" className="state state--loading">
    {takingLonger ? 'Still loading. The server may be starting up.' : 'Loading...'}
  </p>;
}
function EmptyState({ message }: { message: string }) { return <p className="state state--empty"><span className="state__mark">—</span>{message}</p>; }
function ErrorState({ message }: { message: string }) { return <p role="alert" className="state state--error"><span className="state__mark">!</span>{message}</p>; }
function PaginationControls({ page, pageSize, total, hasMore, onPageChange }: { page: number; pageSize: number; total: number; hasMore: boolean; onPageChange: (page: number) => void }) {
  const lastPage = Math.max(1, Math.ceil(total / pageSize));
  const outsideRange = page > lastPage;
  return <nav className="pagination" aria-label="Pagination">
    <span>{outsideRange ? `Page ${page} is outside the current range.` : `Page ${page} of ${lastPage}`}</span>
    <div>
      <button type="button" disabled={page === 1} onClick={() => onPageChange(Math.min(page - 1, lastPage))}>Previous</button>
      <button type="button" disabled={outsideRange || !hasMore} onClick={() => onPageChange(page + 1)}>Next</button>
    </div>
  </nav>;
}

export function App() {
  return <Routes><Route element={<Layout />}><Route index element={<Home />} /><Route path="facilities" element={<Facilities />} /><Route path="donation-drive" element={<DonationDrive />} /><Route path="login" element={<AuthPage key="login" />} /><Route path="sign-up" element={<AuthPage key="signup" signUp />} /><Route path="member/dashboard" element={<MemberDashboard />} /><Route path="member/profile" element={<Profile />} /><Route path="member/bookings" element={<Bookings />} />{Object.keys(staffPages).map((path) => <Route key={path} path={path.replace(/^/, '').replace(/^\//, '')} element={<StaffPage path={path} />} />)}<Route path="*" element={<NotFound />} /></Route></Routes>;
}
