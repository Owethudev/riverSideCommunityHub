import { createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import type { UserRole } from '@riverside/shared';
import { supabase } from '../lib/supabase';
import { env } from '../config/env';

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  role: UserRole | null;
  loading: boolean;
  error: string | null;
  signUp: (email: string, password: string, fullName: string) => Promise<{ needsEmailConfirmation: boolean }>;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  clearError: () => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);
const pendingWelcomeKey = 'riverside.pendingWelcomeEmail';

type AuthState = { session: Session | null };
type RoleResult = { authState: AuthState; role: UserRole | null };

export function AuthProvider({ children }: { children: ReactNode }) {
  // Null authState means session restoration is still pending, not signed out.
  const [authState, setAuthState] = useState<AuthState | null>(null);
  const [roleResult, setRoleResult] = useState<RoleResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const session = authState?.session ?? null;
  // A role belongs to a specific auth snapshot, never a later account or session.
  const role = roleResult && roleResult.authState === authState ? roleResult.role : null;
  const loading = authState === null || (Boolean(session?.access_token) && roleResult?.authState !== authState);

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
    void fetch(`${env.VITE_API_URL}/api/profile`, {
      headers: { Authorization: `Bearer ${authState.session.access_token}` },
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error('Unable to load your profile');
        return response.json() as Promise<{ role: UserRole }>;
      })
      .then((profile) => {
        if (!controller.signal.aborted) {
          setRoleResult({ authState, role: profile.role });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setRoleResult({ authState, role: null });
      });
    return () => controller.abort();
  }, [authState]);

  useEffect(() => {
    if (!session || window.localStorage.getItem(pendingWelcomeKey) !== 'true') return;
    window.localStorage.removeItem(pendingWelcomeKey);
    void fetch(`${env.VITE_API_URL}/api/email/welcome`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${session.access_token}` },
    });
  }, [session]);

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
    window.localStorage.setItem(pendingWelcomeKey, 'true');
    if (data.session) {
      window.localStorage.removeItem(pendingWelcomeKey);
      await fetch(`${env.VITE_API_URL}/api/email/welcome`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${data.session.access_token}` },
      });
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

  return <AuthContext.Provider value={{ session, user: session?.user ?? null, role, loading, error, signUp, signIn, signOut, clearError: () => setError(null) }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
}
