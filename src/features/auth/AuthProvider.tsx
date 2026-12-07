import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AuthError, type Session } from '@supabase/supabase-js';
import { AUTH_STORAGE_KEY, supabase, supabaseConfigError } from '../../lib/supabase';

export type AuthStatus = 'loading' | 'signed-in' | 'signed-out';

export type SignInResult = { ok: true } | { ok: false; message: string };

interface AuthContextValue {
  status: AuthStatus;
  session: Session | null;
  /** Set when an active session ended without the user logging out (expired/revoked). */
  sessionExpired: boolean;
  configError: string | null;
  signIn: (email: string, password: string) => Promise<SignInResult>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** Maps Supabase errors to safe Arabic messages — never shows raw server text. */
function toArabicMessage(error: unknown): string {
  if (error instanceof AuthError) {
    if (error.name === 'AuthRetryableFetchError' || error.status === 0) return 'تعذر الاتصال بالخادم، حاول مرة أخرى.';
    if (error.code === 'invalid_credentials' || error.status === 400) return 'البريد الإلكتروني أو كلمة المرور غير صحيحة.';
    if (error.code === 'email_not_confirmed') return 'هذا الحساب لم يتم تأكيده بعد. تواصل مع مسؤول النظام.';
    if (error.code === 'user_banned') return 'هذا الحساب موقوف. تواصل مع مسؤول النظام.';
    if (error.status === 429) return 'محاولات كثيرة خلال وقت قصير، انتظر قليلاً ثم حاول مرة أخرى.';
  }
  return 'تعذر الاتصال بالخادم، حاول مرة أخرى.';
}

function hasStoredSession(): boolean {
  try {
    return localStorage.getItem(AUTH_STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState<AuthStatus>(supabase ? 'loading' : 'signed-out');
  const [sessionExpired, setSessionExpired] = useState(false);
  // A session stored by a previous visit counts: if it can no longer be refreshed we say so.
  const hadSession = useRef(hasStoredSession());
  const signingOut = useRef(false);

  useEffect(() => {
    if (!supabase) return;
    // One listener only. It fires INITIAL_SESSION with the restored session (or null),
    // so no separate getSession() call is needed and there is no restore race.
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      setSession(next);
      setStatus(next ? 'signed-in' : 'signed-out');
      if (next) {
        hadSession.current = true;
        setSessionExpired(false);
      } else if (event === 'SIGNED_OUT') {
        // Signed out by refresh failure / revocation / another tab, not by this user's click.
        setSessionExpired(hadSession.current && !signingOut.current);
        hadSession.current = false;
        signingOut.current = false;
      }
    });
    return () => data.subscription.unsubscribe();
  }, []);

  const signIn = useCallback(async (email: string, password: string): Promise<SignInResult> => {
    if (!supabase) return { ok: false, message: 'إعدادات الاتصال بالخادم غير مكتملة.' };
    try {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) return { ok: false, message: toArabicMessage(error) };
      return { ok: true };
    } catch (e) {
      return { ok: false, message: toArabicMessage(e) };
    }
  }, []);

  const signOut = useCallback(async () => {
    if (!supabase) return;
    signingOut.current = true;
    // scope 'local' always clears this browser's session, even when offline.
    const { error } = await supabase.auth.signOut({ scope: 'local' });
    if (error) {
      signingOut.current = false;
      setSession(null);
      setStatus('signed-out');
    }
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ status, session, sessionExpired, configError: supabaseConfigError, signIn, signOut }),
    [status, session, sessionExpired, signIn, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
