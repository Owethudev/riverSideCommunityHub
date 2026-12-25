import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { ReactNode, RefObject } from 'react';
import { env } from '../config/env';
import { readApiResponse } from '../lib/api';
import { useAuth } from '../auth/AuthContext';

interface MemberRow {
  id: string;
  email: string | null;
  full_name: string | null;
  role: string;
  membership_expires_at: string;
}

interface InterestRow {
  id: string;
  email: string;
  created_at: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isDate(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function validMember(value: unknown): value is MemberRow {
  return isRecord(value) && typeof value.id === 'string' && Boolean(value.id.trim()) &&
    (value.email === null || typeof value.email === 'string') &&
    (value.full_name === null || typeof value.full_name === 'string') &&
    (value.role === 'member' || value.role === 'staff' || value.role === 'admin') &&
    isDate(value.membership_expires_at);
}

function validInterest(value: unknown): value is InterestRow {
  return isRecord(value) && typeof value.id === 'string' && Boolean(value.id.trim()) &&
    typeof value.email === 'string' && Boolean(value.email.trim()) && isDate(value.created_at);
}

type AdminListState<T> =
  | { status: 'loading' | 'error' }
  | { status: 'ready'; items: T[]; pagination: { page: number; pageSize: number; total: number; hasMore: boolean } };

function useAdminList<T extends { id: string }>(path: string, page: number, validRow: (value: unknown) => value is T) {
  const { session } = useAuth();
  const accessToken = session?.access_token;
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ path: string; accessToken: string | undefined; revision: number; state: AdminListState<T> } | null>(null);
  const currentState: AdminListState<T> = result?.path === path && result?.accessToken === accessToken && result?.revision === revision
    ? result.state : { status: 'loading' };
  useEffect(() => {
    const controller = new AbortController();
    const update = (state: AdminListState<T>) => {
      if (!controller.signal.aborted) setResult({ path, accessToken, revision, state });
    };
    if (!accessToken) {
      update({ status: 'error' });
      return () => controller.abort();
    }
    void fetch(`${env.VITE_API_URL}${path}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: controller.signal,
    }).then((response) => readApiResponse<unknown>(response))
      .then((data) => {
        if (!isRecord(data) || !Array.isArray(data.items) || !data.items.every(validRow) ||
          new Set(data.items.map((item) => item.id)).size !== data.items.length ||
          data.page !== page || typeof data.page_size !== 'number' || !Number.isInteger(data.page_size) || data.page_size <= 0 ||
          data.items.length > data.page_size ||
          typeof data.total !== 'number' || !Number.isInteger(data.total) || data.total < 0 ||
          typeof data.has_more !== 'boolean') throw new Error('Incomplete admin list response');
        update({ status: 'ready', items: data.items, pagination: { page, pageSize: data.page_size, total: data.total, hasMore: data.has_more } });
      })
      .catch(() => update({ status: 'error' }));
    return () => controller.abort();
  }, [path, page, accessToken, revision, validRow]);
  return { state: currentState, reload: () => setRevision((value) => value + 1) };
}

function Page({ title, description, children, headingRef }: { title: string; description: string; children: ReactNode; headingRef: RefObject<HTMLHeadingElement> }) {
  return <div className="page-stack"><header className="page-heading"><h1 ref={headingRef} tabIndex={-1}>{title}</h1><p>{description}</p></header>{children}</div>;
}
function LoadingState() { return <p role="status" className="state state--loading">Loading...</p>; }
function EmptyState({ message }: { message: string }) { return <p className="state state--empty"><span className="state__mark">—</span>{message}</p>; }
function ErrorState({ message }: { message: string }) { return <p role="alert" className="state state--error"><span className="state__mark">!</span>{message}</p>; }
function Pagination({ page, pageSize, total, hasMore, onPageChange }: { page: number; pageSize: number; total: number; hasMore: boolean; onPageChange: (page: number) => void }) { return <nav className="pagination" aria-label="Pagination"><span>Page {page} of {Math.max(1, Math.ceil(total / pageSize))}</span><div><button type="button" disabled={page === 1} onClick={() => onPageChange(page - 1)}>Previous</button><button type="button" disabled={!hasMore} onClick={() => onPageChange(page + 1)}>Next</button></div></nav>; }

export function AdminMembers() {
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const [page, setPage] = useState(1);
  const heading = useRef<HTMLHeadingElement>(null);
  const query = new URLSearchParams({ page: String(page), page_size: '20' });
  if (search) query.set('search', search);
  if (role) query.set('role', role);
  const { state, reload } = useAdminList(`/api/admin/members?${query.toString()}`, page, validMember);
  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    const nextSearch = searchInput.trim();
    reload();
    setSearch(nextSearch);
    setPage(1);
  };
  return <Page title="Members" description="All registered member and staff accounts." headingRef={heading}>
    <form className="grid gap-3 border-2 border-black bg-white p-4 md:grid-cols-[1fr_180px_auto] md:items-end" onSubmit={submitSearch}>
      <label className="block"><span className="font-medium">Search names</span><input value={searchInput} onChange={(event) => setSearchInput(event.target.value)} className="mt-1 block w-full rounded border border-slate-300 p-2" type="search" placeholder="Search members" /></label>
      <label className="block"><span className="font-medium">Filter by role</span><select value={role} onChange={(event) => { reload(); setRole(event.target.value); setPage(1); }} className="mt-1 block w-full rounded border border-slate-300 p-2"><option value="">All roles</option><option value="member">Members</option><option value="staff">Staff</option><option value="admin">Admins</option></select></label>
      <button className="rounded bg-blue-700 px-4 py-2 font-semibold text-white" type="submit">Apply filters</button>
    </form>
    {state.status === 'loading' && <LoadingState />}
    {state.status === 'error' && <><ErrorState message="Unable to load members." /><button className="button button--small" type="button" onClick={() => { heading.current?.focus(); reload(); }}>Try again</button></>}
    {state.status === 'ready' && <>
      {state.items.length === 0 ? <EmptyState message={page > 1 ? 'No members on this page.' : 'No members found.'} /> :
        <div className="overflow-x-auto rounded border border-slate-200 bg-white"><table className="w-full text-left text-sm"><thead className="border-b border-slate-200 bg-slate-50"><tr><th className="p-3">Name</th><th className="p-3">Email</th><th className="p-3">Role</th><th className="p-3">Membership expires</th></tr></thead><tbody>{state.items.map((member) => <tr className="border-b border-slate-100" key={member.id}><td data-label="Name" className="p-3">{member.full_name ?? 'Unnamed member'}</td><td data-label="Email" className="p-3">{member.email ?? 'Unavailable'}</td><td data-label="Role" className="p-3">{member.role}</td><td data-label="Membership expires" className="p-3">{new Date(member.membership_expires_at).toLocaleDateString()}</td></tr>)}</tbody></table></div>}
      {(state.items.length > 0 || page > 1 || state.pagination.hasMore) && <Pagination {...state.pagination} onPageChange={(next) => { heading.current?.focus(); reload(); setPage(next); }} />}
    </>}
  </Page>;
}

export function AdminDonationInterests() {
  const [page, setPage] = useState(1);
  const heading = useRef<HTMLHeadingElement>(null);
  const { state, reload } = useAdminList(`/api/admin/donation-interests?page=${page}&page_size=20`, page, validInterest);
  return <Page title="Donation-drive interests" description="People who registered interest in supporting the donation drive." headingRef={heading}>
    {state.status === 'loading' && <LoadingState />}
    {state.status === 'error' && <><ErrorState message="Unable to load donation-drive interests." /><button className="button button--small" type="button" onClick={() => { heading.current?.focus(); reload(); }}>Try again</button></>}
    {state.status === 'ready' && <>
      {state.items.length === 0 ? <EmptyState message={page > 1 ? 'No donation-drive interests on this page.' : 'No donation-drive interests yet.'} /> :
        <div className="overflow-x-auto rounded border border-slate-200 bg-white"><table className="w-full text-left text-sm"><thead className="border-b border-slate-200 bg-slate-50"><tr><th className="p-3">Email</th><th className="p-3">Submitted</th></tr></thead><tbody>{state.items.map((interest) => <tr className="border-b border-slate-100" key={interest.id}><td data-label="Email" className="p-3">{interest.email}</td><td data-label="Submitted" className="p-3">{new Date(interest.created_at).toLocaleString()}</td></tr>)}</tbody></table></div>}
      {(state.items.length > 0 || page > 1 || state.pagination.hasMore) && <Pagination {...state.pagination} onPageChange={(next) => { heading.current?.focus(); reload(); setPage(next); }} />}
    </>}
  </Page>;
}
