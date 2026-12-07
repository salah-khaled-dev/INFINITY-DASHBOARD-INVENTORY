import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from './database.types';

/*
 * The one Supabase client for the whole app. Nothing else may call createClient.
 *
 * Only the *publishable* key belongs here: everything in VITE_* is shipped to the
 * browser. A service_role / secret key must never be put in a VITE_* variable.
 */

const url = (import.meta.env.VITE_SUPABASE_URL ?? '').trim();
const publishableKey = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '').trim();

function validate(): string | null {
  const missing: string[] = [];
  if (!url) missing.push('VITE_SUPABASE_URL');
  if (!publishableKey) missing.push('VITE_SUPABASE_PUBLISHABLE_KEY');
  if (missing.length) return `متغيرات البيئة ناقصة: ${missing.join('، ')}`;
  if (!/^https:\/\/[^\s/]+\.[^\s/]+/.test(url)) return 'قيمة VITE_SUPABASE_URL غير صالحة (لازم تبدأ بـ https://)';
  // Refuse anything that looks like a privileged key: it would be exposed to every visitor.
  if (publishableKey.startsWith('sb_secret_') || /service_role/.test(decodeJwtRole(publishableKey))) {
    return 'المفتاح المستخدم مفتاح سري (secret / service_role). استخدم المفتاح العام Publishable فقط.';
  }
  return null;
}

/** Returns the "role" claim of a legacy JWT-style key, or '' for anything else. */
function decodeJwtRole(key: string): string {
  const part = key.split('.')[1];
  if (!part) return '';
  try {
    const json = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
    return typeof json?.role === 'string' ? json.role : '';
  } catch {
    return '';
  }
}

/** Human-readable (Arabic) configuration problem, or null when the client is usable. */
export const supabaseConfigError: string | null = validate();

if (supabaseConfigError && import.meta.env.DEV) {
  console.error(`[supabase] ${supabaseConfigError}. أنشئ ملف .env.local (راجع .env.example) ثم أعد تشغيل خادم Vite.`);
}

/** localStorage key of the persisted Supabase session. */
export const AUTH_STORAGE_KEY = 'ib.auth';

export type AppSupabaseClient = SupabaseClient<Database>;

/** Null when configuration is missing/invalid — callers must check supabaseConfigError first. */
export const supabase: AppSupabaseClient | null = supabaseConfigError
  ? null
  : createClient<Database>(url, publishableKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        storageKey: AUTH_STORAGE_KEY,
      },
    });
