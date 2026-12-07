/**
 * Shared helpers for the Supabase data layer: the client, error translation and unit conversion.
 * Repositories are the only code that talks to the database; React components never do.
 */
import type { PostgrestError } from '@supabase/supabase-js';
import { SCALE, type Halalas, type Milli } from './calculations/quantity';
import { supabase, type AppSupabaseClient } from './supabase';

export function db(): AppSupabaseClient {
  if (!supabase) throw new DbError('CONFIG', 'إعدادات الاتصال بقاعدة البيانات غير مكتملة.');
  return supabase;
}

/** A database failure with a safe Arabic message (never raw SQL or tokens). */
export class DbError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
    this.name = 'DbError';
  }
}

const NETWORK = 'تعذر الاتصال بقاعدة البيانات. تحقق من الإنترنت ثم أعد المحاولة. لم يتم حفظ أي شيء.';

/**
 * Database functions raise "IB:<CODE>" with an Arabic hint; everything else gets a generic message.
 * Returns a DbError (code = IB code, or NETWORK / AUTH / DB).
 */
export function toDbError(error: PostgrestError | Error | null | undefined, fallback = 'تعذر حفظ البيانات في قاعدة البيانات. لم يتغير شيء؛ أعد المحاولة.'): DbError {
  if (!error) return new DbError('DB', fallback);
  const pg = error as Partial<PostgrestError>;
  const message = pg.message ?? '';
  if (message.startsWith('IB:')) {
    return new DbError(message.slice(3), pg.hint || fallback);
  }
  if (/Failed to fetch|NetworkError|fetch failed|Load failed|network/i.test(message)) return new DbError('NETWORK', NETWORK);
  if (pg.code === '42501' || /permission denied|JWT|row-level security/i.test(message)) {
    return new DbError('AUTH', 'هذا الحساب غير مصرح له بهذه العملية، أو انتهت الجلسة. سجّل الدخول مجددًا.');
  }
  if (pg.code === '23505') return new DbError('DUPLICATE', 'يوجد سجل آخر بنفس الاسم أو الرقم.');
  if (pg.code === '23503') return new DbError('IN_USE', 'لا يمكن الحذف لأن السجل مستخدم في بيانات أخرى.');
  return new DbError('DB', fallback);
}

/** Throws a DbError when a Supabase response failed; otherwise returns its data. */
export function unwrap<T>(res: { data: T; error: PostgrestError | null }, fallback?: string): T {
  if (res.error) throw toDbError(res.error, fallback);
  return res.data;
}

/** Network or unexpected exceptions thrown by supabase-js become DbErrors too. */
export async function call<T>(fn: () => PromiseLike<{ data: T; error: PostgrestError | null }>, fallback?: string): Promise<T> {
  let res;
  try {
    res = await fn();
  } catch (err) {
    throw toDbError(err instanceof Error ? err : null, fallback);
  }
  return unwrap(res, fallback);
}

/** Reads every row of a query in pages (PostgREST returns at most 1000 rows per request). */
export async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: PostgrestError | null }>, size = 1000): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += size) {
    const rows = (await call(() => page(from, from + size - 1))) ?? [];
    out.push(...rows);
    if (rows.length < size) return out;
  }
}

/* ------------------------------ conversions ------------------------------ */

/** numeric (meters, liters…) from the API → integer thousandths used by the app. */
export const toMilliValue = (v: number | string | null | undefined): Milli => Math.round(Number(v ?? 0) * SCALE);
/** Integer thousandths → numeric for the API (exact for ≤ 3 decimals). */
export const fromMilliValue = (m: Milli): number => m / SCALE;
/** numeric SAR → integer halalas. */
export const toHalalas = (v: number | string | null | undefined): Halalas => Math.round(Number(v ?? 0) * 100);
/** Halalas → numeric SAR. */
export const fromHalalas = (h: Halalas): number => h / 100;

export const toMs = (iso: string | null | undefined): number => (iso ? Date.parse(iso) : 0);
export const toIso = (ms: number): string => new Date(ms).toISOString();
