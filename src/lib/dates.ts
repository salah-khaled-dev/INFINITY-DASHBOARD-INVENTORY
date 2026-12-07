/**
 * Local-date helpers. All dates are the device's local calendar; a "day" runs
 * from local midnight to the next local midnight. Gregorian calendar, Latin digits.
 */

const LOCALE = 'ar-SA-u-ca-gregory-nu-latn';

const weekdayFmt = new Intl.DateTimeFormat(LOCALE, { weekday: 'long' });
const longDateFmt = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'long', year: 'numeric' });
const shortDateFmt = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short' });
const timeFmt = new Intl.DateTimeFormat(LOCALE, { hour: 'numeric', minute: '2-digit' });

/** "YYYY-MM-DD" for the local date of `ms`. */
export function toDateKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Local midnight (ms) of a "YYYY-MM-DD" key. Never parses as UTC. */
export function startOfDateKey(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1).getTime();
}

export function startOfDay(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

export function addDays(ms: number, days: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
}

export function todayKey(): string {
  return toDateKey(Date.now());
}

/** Week runs Saturday → Friday. Returns local midnight of that Saturday. */
export function startOfWeek(ms: number): number {
  const start = startOfDay(ms);
  const dow = new Date(start).getDay(); // 0 Sunday … 6 Saturday
  const diff = (dow + 1) % 7; // days since Saturday
  return addDays(start, -diff);
}

export function weekdayName(ms: number): string {
  return weekdayFmt.format(ms);
}

export function longDate(ms: number): string {
  return longDateFmt.format(ms);
}

/** "الاثنين، 7 ديسمبر 2026" */
export function fullDate(ms: number): string {
  return `${weekdayName(ms)}، ${longDate(ms)}`;
}

export function shortDate(ms: number): string {
  return shortDateFmt.format(ms);
}

export function timeOfDay(ms: number): string {
  return timeFmt.format(ms);
}

/** Value for <input type="datetime-local">. */
export function toDateTimeInput(ms: number): string {
  const d = new Date(ms);
  return `${toDateKey(ms)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Parses <input type="datetime-local"> as local time. */
export function fromDateTimeInput(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value);
  if (!match) return null;
  const [, y, mo, d, h, mi] = match.map(Number);
  return new Date(y, mo - 1, d, h, mi).getTime();
}

/** "2026/12/07 — 10:42" for document footers. */
export function stampNow(ms: number = Date.now()): string {
  const d = new Date(ms);
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} — ${String(
    d.getHours(),
  ).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function greeting(ms: number = Date.now()): string {
  const h = new Date(ms).getHours();
  if (h < 12) return 'صباح الخير';
  return 'مساء الخير';
}
