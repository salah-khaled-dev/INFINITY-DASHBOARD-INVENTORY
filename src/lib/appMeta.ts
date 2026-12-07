/**
 * Small per-device preferences (e.g. when this device last downloaded a backup).
 * Business data never lives here: it is in Supabase.
 */
const PREFIX = 'ib.meta.';

export function getAppMeta<T>(key: string): T | undefined {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw === null ? undefined : (JSON.parse(raw) as T);
  } catch {
    return undefined;
  }
}

export function setAppMeta(key: string, value: unknown): void {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    /* preference only */
  }
}
