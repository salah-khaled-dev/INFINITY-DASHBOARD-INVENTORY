import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { BrandLogo } from '../../components/brand/BrandLogo';
import { purgeLegacyLocalData } from '../../lib/storage/legacyCleanup';
import { useAuth } from './AuthProvider';
import { LoginPage } from './LoginPage';

/*
 * Route guard for the whole app (hash routing):
 * - signed out  → always the login page; URL becomes #/login?next=<requested path>
 * - signed in   → the app; #/login is replaced by `next` (or the dashboard)
 * The protected tree (and every database read) is not mounted until signed in.
 */

const LOGIN_PATH = '/login';

function currentPath(): string {
  return window.location.hash.replace(/^#/, '') || '/';
}

function isLoginPath(path: string): boolean {
  return path === LOGIN_PATH || path.startsWith(`${LOGIN_PATH}?`);
}

/** Only same-app hash paths are accepted as a return target. */
function safeNext(path: string): string {
  const next = new URLSearchParams(path.split('?')[1] ?? '').get('next');
  return next && next.startsWith('/') && !next.startsWith('//') && !isLoginPath(next) ? next : '/';
}

function replaceHash(path: string) {
  history.replaceState(history.state, '', `#${path}`);
}

export function AuthGate({ children }: { children: ReactNode }) {
  const { status, sessionExpired } = useAuth();
  const prevStatus = useRef(status);
  // Bumped after a URL fix so the tree re-renders with the corrected hash before paint.
  const [, setUrlVersion] = useState(0);

  // Signed in on #/login → go to the requested page before the app reads the hash.
  const mustLeaveLogin = status === 'signed-in' && isLoginPath(currentPath());
  useLayoutEffect(() => {
    if (!mustLeaveLogin) return;
    replaceHash(safeNext(currentPath()));
    setUrlVersion((v) => v + 1);
  }, [mustLeaveLogin]);

  // Signed out → keep the URL on #/login (remembering where the user was going).
  useEffect(() => {
    const wasSignedIn = prevStatus.current === 'signed-in';
    prevStatus.current = status;
    if (status !== 'signed-out') return;
    const normalize = (rememberTarget: boolean) => {
      const path = currentPath();
      if (isLoginPath(path)) return;
      replaceHash(rememberTarget && path !== '/' ? `${LOGIN_PATH}?next=${encodeURIComponent(path)}` : LOGIN_PATH);
    };
    // An explicit logout starts fresh; an expired session returns to the same page after login.
    normalize(!wasSignedIn || sessionExpired);
    const onHash = () => normalize(true);
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [status, sessionExpired]);

  // Signed in: remove the old on-device mock data once (the database is the only source of truth).
  useEffect(() => {
    if (status === 'signed-in') void purgeLegacyLocalData();
  }, [status]);

  // Signed in and someone types #/login → back to the dashboard.
  useEffect(() => {
    if (status !== 'signed-in') return;
    const onHash = () => {
      if (isLoginPath(currentPath())) {
        window.location.replace('#/');
      }
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [status]);

  if (status === 'loading') {
    return (
      <div className="min-h-dvh grid place-items-center bg-canvas" aria-busy="true" aria-label="جاري التحقق من الجلسة">
        <BrandLogo size={30} variant="framed" className="rounded-[14px] shadow-raised animate-pulse motion-reduce:animate-none" />
      </div>
    );
  }
  if (status === 'signed-out') return <LoginPage />;
  if (mustLeaveLogin) return null;
  return <>{children}</>;
}
