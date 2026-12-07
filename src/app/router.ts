import { useEffect, useState } from 'react';

export type RouteId =
  | 'dashboard'
  | 'products'
  | 'balances'
  | 'incoming'
  | 'outgoing'
  | 'waste'
  | 'movements'
  | 'reports'
  | 'closing'
  | 'settings';

export const ROUTE_PATHS: Record<RouteId, string> = {
  dashboard: '/',
  products: '/products',
  balances: '/balances',
  incoming: '/incoming',
  outgoing: '/outgoing',
  waste: '/waste',
  movements: '/movements',
  reports: '/reports',
  closing: '/daily-closing',
  settings: '/settings',
};

export interface Route {
  id: RouteId;
  params: URLSearchParams;
}

function parseHash(hash: string): Route {
  const raw = hash.replace(/^#/, '') || '/';
  const [path, query = ''] = raw.split('?');
  const entry = (Object.entries(ROUTE_PATHS) as Array<[RouteId, string]>).find(([, p]) => p === path);
  return { id: entry ? entry[0] : 'dashboard', params: new URLSearchParams(query) };
}

/** Builds "#/outgoing?product=abc". */
export function href(id: RouteId, params?: Record<string, string | undefined | null>): string {
  const query = new URLSearchParams();
  for (const [k, v] of Object.entries(params ?? {})) if (v) query.set(k, v);
  const qs = query.toString();
  return `#${ROUTE_PATHS[id]}${qs ? `?${qs}` : ''}`;
}

export function navigate(id: RouteId, params?: Record<string, string | undefined | null>): void {
  window.location.hash = href(id, params).slice(1);
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseHash(window.location.hash));
  useEffect(() => {
    const onChange = () => {
      setRoute(parseHash(window.location.hash));
      window.scrollTo({ top: 0 });
    };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}
