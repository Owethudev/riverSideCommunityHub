import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import type { UserRole } from '@riverside/shared';
import { supabase } from '../lib/supabase';
import { env } from '../config/env';
import { readMemberDashboard } from '../lib/memberDashboardRead';

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  role: UserRole | null;
  loading: boolean;
  roleError: boolean;
  retryRole: () => void;
  error: string | null;
  signUp: (email: string, password: string, fullName: string) => Promise<{ needsEmailConfirmation: boolean }>;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  clearError: () => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);
// The legacy unscoped flag cannot safely identify the account that signed up.
const pendingWelcomeKey = (userId: string) => `riverside.pendingWelcomeEmail.${userId}`;

function rememberPendingWelcome(userId: string) {
  try {
    window.localStorage.setItem(pendingWelcomeKey(userId), 'true');
  } catch {
    // Storage is optional; account creation must still succeed.
  }
}

function consumePendingWelcome(userId: string): boolean {
  try {
    const key = pendingWelcomeKey(userId);
    if (window.localStorage.getItem(key) !== 'true') return false;
    window.localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

async function sendWelcomeEmail(accessToken: string) {
  try {
    await fetch(`${env.VITE_API_URL}/api/email/welcome`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
  } catch {
    // This email is best-effort, separate from Supabase account confirmation.
    // Do not retry an ambiguous delivery or surface it as a registration failure.
  }
}

type AuthState = { session: Session | null };
type RoleResult = { authState: AuthState; role: UserRole | null };

export function AuthProvider({ children }: { children: ReactNode }) {
  // Null authState means session restoration is still pending, not signed out.
  const [authState, setAuthState] = useState<AuthState | null>(null);
  const [roleResult, setRoleResult] = useState<RoleResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const welcomeRequested = useRef(new Set<string>());
  const requestWelcome = useCallback((activeSession: Session) => {
    const userId = activeSession.user.id;
    if (welcomeRequested.current.has(userId)) return;
    welcomeRequested.current.add(userId);
    void sendWelcomeEmail(activeSession.access_token);
  }, []);
  const session = authState?.session ?? null;
  // A role belongs to a specific auth snapshot, never a later account or session.
  const role = roleResult && roleResult.authState === authState ? roleResult.role : null;
  const loading = authState === null || (Boolean(session?.access_token) && roleResult?.authState !== authState);
  const roleError = Boolean(session?.access_token && roleResult?.authState === authState && role === null);
  const retryRole = () => {
    if (!roleError || !authState) return;
    // Invalidate just the failed snapshot, never a session that replaced it.
    setAuthState((current) => current === authState ? { session: authState.session } : current);
  };

  useEffect(() => {
    let mounted = true;
    let receivedAuthEvent = false;
    void supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (mounted && !receivedAuthEvent) {
        setAuthState({ session: sessionError ? null : data.session });
      }
    }).catch(() => {
      if (mounted && !receivedAuthEvent) setAuthState({ session: null });
    });

    const { data: subscription } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!mounted) return;
      receivedAuthEvent = true;
      setAuthState({ session: nextSession });
    });

    return () => {
      mounted = false;
      subscription.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!authState?.session?.access_token) return;
    const controller = new AbortController();
    void readMemberDashboard<{ role?: unknown }>(
      `${env.VITE_API_URL}/api/profile`,
      authState.session.access_token,
      controller.signal,
    )
      .then((profile) => {
        const verifiedRole = profile?.role;
        // The frontend is independently built; keep the shared role import type-only.
        if (verifiedRole !== 'member' && verifiedRole !== 'staff' && verifiedRole !== 'admin') {
          throw new Error('Invalid account role');
        }
        if (!controller.signal.aborted) {
          setRoleResult({ authState, role: verifiedRole });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setRoleResult({ authState, role: null });
      });
    return () => controller.abort();
  }, [authState]);

  useEffect(() => {
    if (session?.user.id && consumePendingWelcome(session.user.id)) requestWelcome(session);
  }, [session, requestWelcome]);

  const signUp = async (email: string, password: string, fullName: string) => {
    setError(null);
    const { data, error: signUpError } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { full_name: fullName }, emailRedirectTo: window.location.origin + '/login' },
    });
    if (signUpError) {
      setError(signUpError.message);
      throw signUpError;
    }
    if (data.session) {
      consumePendingWelcome(data.session.user.id);
      requestWelcome(data.session);
    } else if (data.user?.id) {
      rememberPendingWelcome(data.user.id);
    }
    return { needsEmailConfirmation: !data.session };
  };

  const signIn = async (email: string, password: string) => {
    setError(null);
    const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
    if (signInError) {
      setError(signInError.message);
      throw signInError;
    }
  };

  const signOut = async () => {
    const { error: signOutError } = await supabase.auth.signOut();
    if (signOutError) throw signOutError;
  };

  return <AuthContext.Provider value={{ session, user: session?.user ?? null, role, loading, roleError, retryRole, error, signUp, signIn, signOut, clearError: () => setError(null) }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
}
