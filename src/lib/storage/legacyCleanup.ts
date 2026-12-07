/**
 * One-time removal of the old on-device business data (IndexedDB) from before the move to Supabase.
 * That data was test/mock data only; the database is now the single source of truth.
 * Kept untouched: the sign-in session (ib.auth), UI preferences (ib.sidebar.*) and app meta (ib.meta.*).
 */
const LEGACY_DATABASES = ['infinity-bright-inventory', 'infinity-bright-daily-closing'] as const;
const DONE_FLAG = 'ib.legacy-local-data-purged';

function deleteDatabase(name: string): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.deleteDatabase(name);
      req.onsuccess = () => resolve(true);
      req.onerror = () => resolve(false);
      // Another open tab still holds the old database: try again on a later sign-in.
      req.onblocked = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function purgeLegacyLocalData(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    if (localStorage.getItem(DONE_FLAG)) return;
  } catch {
    return;
  }
  const results = await Promise.all(LEGACY_DATABASES.map(deleteDatabase));
  if (results.every(Boolean)) {
    try {
      localStorage.setItem(DONE_FLAG, new Date().toISOString());
    } catch {
      /* ignore: it will simply run again next time */
    }
  }
}
