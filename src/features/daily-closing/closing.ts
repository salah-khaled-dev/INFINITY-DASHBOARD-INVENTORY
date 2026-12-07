/**
 * Daily closing — a standalone manual sales-closing form.
 * It has no link to inventory: separate types, separate database, separate maths.
 *
 * Lifecycle: one editable DRAFT (autosaved) → validated → finalized into an
 * immutable CLOSED record (one per business date). The record is a full snapshot:
 * reports of a closed day are rendered from it, never from the current form.
 * Storage lives in ./closingRepository; this file is pure business logic.
 */
import { parseMoney, type Halalas } from '../../lib/calculations/quantity';
import { toDateKey } from '../../lib/dates';

export type PaymentMethod = 'cash' | 'card' | 'transfer' | 'tabby' | 'tamara' | 'credit';

export const PAYMENT_METHODS: PaymentMethod[] = ['cash', 'card', 'transfer', 'tabby', 'tamara', 'credit'];

export const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  cash: 'نقدي',
  card: 'شبكة',
  transfer: 'تحويل بنكي',
  tabby: 'تابي',
  tamara: 'تمارا',
  credit: 'ذمم',
};

export interface ClosingRow {
  id: string;
  invoiceNo: string;
  customer: string;
  mobile: string;
  description: string;
  /** Raw text typed by the user; parsed on calculation. */
  amount: string;
  method: PaymentMethod | '';
  paid: string;
}

export interface ClosingDraft {
  id: 'current';
  /** "YYYY-MM-DD" */
  date: string;
  managerName: string;
  /** Extra empty lines printed for filling by hand. */
  blankRows: number;
  rows: ClosingRow[];
  updatedAt: number;
  /** When this draft was started (absent on drafts saved before finalization existed). */
  createdAt?: number;
  /**
   * Optimistic-concurrency counter, incremented by every successful save.
   * A save from a stale copy (e.g. another tab) is refused instead of overwriting.
   */
  revision?: number;
  /**
   * 2 = blank print lines are an explicit choice (default 0).
   * Older drafts carried 6 lines from a previous default; they are reset once.
   */
  layoutVersion?: number;
}

export const CLOSING_LAYOUT_VERSION = 2;

/** One-time upgrade of print preferences only — invoice rows are never touched. */
export function upgradeDraft(draft: ClosingDraft): ClosingDraft {
  if (draft.layoutVersion === CLOSING_LAYOUT_VERSION) return draft;
  return { ...draft, blankRows: 0, layoutVersion: CLOSING_LAYOUT_VERSION };
}

export interface RowResult {
  row: ClosingRow;
  amount: Halalas;
  paid: Halalas;
  outstanding: Halalas;
  errors: { amount?: string; paid?: string };
  isEmpty: boolean;
}

export interface MethodBreakdown {
  method: PaymentMethod;
  count: number;
  invoiced: Halalas;
  paid: Halalas;
}

export interface ClosingTotals {
  rows: RowResult[];
  totalSales: Halalas;
  totalCollected: Halalas;
  outstanding: Halalas;
  invoiceCount: number;
  breakdown: MethodBreakdown[];
  hasErrors: boolean;
}

export function isRowEmpty(row: ClosingRow): boolean {
  return !row.invoiceNo.trim() && !row.customer.trim() && !row.mobile.trim() && !row.description.trim() && !row.amount.trim() && !row.paid.trim() && !row.method;
}

/** Total Sales = Σ invoice amounts; Total Collected = Σ paid; Outstanding = Sales − Collected. */
export function calculateClosing(rows: ClosingRow[]): ClosingTotals {
  const results: RowResult[] = rows.map((row) => {
    const errors: RowResult['errors'] = {};
    const a = parseMoney(row.amount, 'مبلغ الفاتورة');
    const p = parseMoney(row.paid, 'المبلغ المدفوع');
    const amount = a.ok ? a.value : 0;
    const paid = p.ok ? p.value : 0;
    if (!a.ok) errors.amount = a.error;
    if (!p.ok) errors.paid = p.error;
    if (a.ok && p.ok && paid > amount) errors.paid = 'المدفوع أكبر من مبلغ الفاتورة.';
    return { row, amount, paid, outstanding: amount - paid, errors, isEmpty: isRowEmpty(row) };
  });

  const filled = results.filter((r) => !r.isEmpty);
  const totalSales = filled.reduce((s, r) => s + r.amount, 0);
  const totalCollected = filled.reduce((s, r) => s + r.paid, 0);
  const breakdown = PAYMENT_METHODS.map((method) => {
    const list = filled.filter((r) => r.row.method === method);
    return {
      method,
      count: list.length,
      invoiced: list.reduce((s, r) => s + r.amount, 0),
      paid: list.reduce((s, r) => s + r.paid, 0),
    };
  });

  return {
    rows: results,
    totalSales,
    totalCollected,
    outstanding: totalSales - totalCollected,
    invoiceCount: filled.length,
    breakdown,
    hasErrors: results.some((r) => r.errors.amount || r.errors.paid),
  };
}

export function emptyRow(id: string): ClosingRow {
  return { id, invoiceNo: '', customer: '', mobile: '', description: '', amount: '', method: '', paid: '' };
}

/* --------------------------- Finalized closing --------------------------- */

export const CLOSING_RECORD_VERSION = 1;

export interface ClosingInvoiceSnapshot {
  /** The row exactly as entered. */
  row: ClosingRow & { method: PaymentMethod };
  amount: Halalas;
  paid: Halalas;
  outstanding: Halalas;
}

export interface ClosingTotalsSnapshot {
  invoiceCount: number;
  totalSales: Halalas;
  totalCollected: Halalas;
  outstanding: Halalas;
  breakdown: MethodBreakdown[];
}

/**
 * An approved, immutable daily closing. `id` is the business date, so a date can
 * be finalized only once (the storage refuses a second insert with the same key).
 */
export interface ClosingRecord {
  id: string;
  recordVersion: number;
  status: 'CLOSED';
  /** Business date "YYYY-MM-DD". */
  date: string;
  managerName: string;
  blankRows: number;
  invoices: ClosingInvoiceSnapshot[];
  totals: ClosingTotalsSnapshot;
  draftCreatedAt: number | null;
  /** When the closing was approved (separate from the business date). */
  finalizedAt: number;
  /** Owner-approved corrections after approval, oldest first. Each keeps the version it replaced. */
  amendments?: ClosingAmendment[];
  /** Time and reason of the latest correction (absent if never corrected). */
  lastModifiedAt?: number;
  lastModificationReason?: string;
}

/** One correction of an approved closing: who-knows-what is never lost, the previous version is kept. */
export interface ClosingAmendment {
  at: number;
  reason: string;
  previous: {
    managerName: string;
    invoices: ClosingInvoiceSnapshot[];
    totals: ClosingTotalsSnapshot;
  };
}

export const MIN_AMENDMENT_REASON = 5;

/** Version stamp used for optimistic concurrency when correcting a closed day. */
export function recordVersionStamp(record: ClosingRecord): number {
  return record.lastModifiedAt ?? record.finalizedAt;
}

/** Problems blocking a correction of a closed day (empty = allowed). */
export function amendmentIssues(record: ClosingRecord, rows: ClosingRow[], reason: string, now: number = Date.now()): string[] {
  const issues = finalizationIssues({ date: record.date, rows }, new Set(), now);
  if (reason.trim().length < MIN_AMENDMENT_REASON) issues.unshift('اكتب سبب التعديل (5 أحرف على الأقل). كل تعديل على إغلاق معتمد يجب أن يكون موثقًا.');
  return issues;
}

/**
 * Builds the corrected record. The business date and the original approval time are kept;
 * the replaced version is appended to `amendments` with the time and reason.
 */
export function buildAmendedRecord(record: ClosingRecord, edit: { rows: ClosingRow[]; managerName: string }, reason: string, now: number): ClosingRecord {
  const next = buildClosingRecord({ id: 'current', date: record.date, managerName: edit.managerName, blankRows: record.blankRows, rows: edit.rows, updatedAt: now }, record.finalizedAt);
  const amendment: ClosingAmendment = {
    at: now,
    reason: reason.trim(),
    previous: { managerName: record.managerName, invoices: record.invoices, totals: record.totals },
  };
  return {
    ...next,
    draftCreatedAt: record.draftCreatedAt,
    amendments: [...(record.amendments ?? []), amendment],
    lastModifiedAt: now,
    lastModificationReason: amendment.reason,
  };
}

/** True when the edit changes nothing (no need to record a correction). */
export function isSameContent(record: ClosingRecord, edit: { rows: ClosingRow[]; managerName: string }): boolean {
  const next = buildClosingRecord({ id: 'current', date: record.date, managerName: edit.managerName, blankRows: record.blankRows, rows: edit.rows, updatedAt: 0 }, record.finalizedAt);
  return next.managerName === record.managerName && JSON.stringify(next.invoices) === JSON.stringify(record.invoices);
}

export type ClosingStatus = 'draft' | 'ready' | 'closed';

export const CLOSING_STATUS_LABELS: Record<ClosingStatus, string> = {
  draft: 'مسودة',
  ready: 'جاهز للاعتماد',
  closed: 'مغلق',
};

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Everything that blocks finalization, in Arabic, in display order.
 * An empty list means the draft is ready to be approved.
 */
export function finalizationIssues(
  draft: Pick<ClosingDraft, 'date' | 'rows'>,
  closedDates: ReadonlySet<string>,
  now: number = Date.now(),
): string[] {
  const issues: string[] = [];
  if (!DATE_KEY.test(draft.date)) issues.push('حدد تاريخ الإغلاق.');
  else {
    if (closedDates.has(draft.date)) issues.push('هذا التاريخ مغلق ومعتمد بالفعل، ولا يمكن اعتماده مرة أخرى.');
    if (draft.date > toDateKey(now)) issues.push('لا يمكن اعتماد إغلاق بتاريخ في المستقبل.');
  }

  const totals = calculateClosing(draft.rows);
  if (totals.invoiceCount === 0) issues.push('لا توجد فواتير مسجلة. أضف فاتورة واحدة على الأقل قبل الاعتماد.');
  if (totals.hasErrors) issues.push('يوجد خطأ في مبلغ أو مدفوع أحد الصفوف؛ صححه أولًا.');

  const seen = new Map<string, number>();
  totals.rows.forEach((r, index) => {
    if (r.isEmpty) return;
    const n = index + 1;
    const no = r.row.invoiceNo.trim();
    if (!no) issues.push(`الصف ${n}: رقم الفاتورة مطلوب.`);
    else if (seen.has(no)) issues.push(`الصف ${n}: رقم الفاتورة ${no} مكرر (مسجل في الصف ${seen.get(no)}).`);
    else seen.set(no, n);
    if (!r.errors.amount && r.amount <= 0) issues.push(`الصف ${n}: أدخل مبلغ الفاتورة.`);
    if (!r.row.method) issues.push(`الصف ${n}: اختر طريقة الدفع.`);
  });
  return issues;
}

export function draftStatus(issues: string[]): Exclude<ClosingStatus, 'closed'> {
  return issues.length === 0 ? 'ready' : 'draft';
}

/** Builds the immutable snapshot. Totals are recalculated here with the trusted calculation. */
export function buildClosingRecord(draft: ClosingDraft, now: number): ClosingRecord {
  const totals = calculateClosing(draft.rows);
  const invoices: ClosingInvoiceSnapshot[] = totals.rows
    .filter((r) => !r.isEmpty)
    .map((r) => ({
      row: {
        id: r.row.id,
        invoiceNo: r.row.invoiceNo.trim(),
        customer: r.row.customer.trim(),
        mobile: r.row.mobile.trim(),
        description: r.row.description.trim(),
        amount: r.row.amount.trim(),
        method: r.row.method as PaymentMethod,
        paid: r.row.paid.trim(),
      },
      amount: r.amount,
      paid: r.paid,
      outstanding: r.outstanding,
    }));
  return {
    id: draft.date,
    recordVersion: CLOSING_RECORD_VERSION,
    status: 'CLOSED',
    date: draft.date,
    managerName: draft.managerName.trim(),
    blankRows: draft.blankRows,
    invoices,
    totals: {
      invoiceCount: totals.invoiceCount,
      totalSales: totals.totalSales,
      totalCollected: totals.totalCollected,
      outstanding: totals.outstanding,
      breakdown: totals.breakdown.map((b) => ({ ...b })),
    },
    draftCreatedAt: draft.createdAt ?? null,
    finalizedAt: now,
  };
}

/**
 * Totals of a closed day for display and printing, taken from the snapshot as stored.
 * Nothing is re-parsed or recalculated.
 */
export function totalsFromRecord(record: ClosingRecord): ClosingTotals {
  return {
    rows: record.invoices.map((inv) => ({ row: inv.row, amount: inv.amount, paid: inv.paid, outstanding: inv.outstanding, errors: {}, isEmpty: false })),
    totalSales: record.totals.totalSales,
    totalCollected: record.totals.totalCollected,
    outstanding: record.totals.outstanding,
    invoiceCount: record.totals.invoiceCount,
    breakdown: record.totals.breakdown,
    hasErrors: false,
  };
}

/** Checks a stored/imported record is complete and internally consistent. Returns a problem or null. */
export function checkClosingRecord(raw: unknown): string | null {
  const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
  if (!isObj(raw)) return 'سجل إغلاق غير صالح.';
  if (raw.status !== 'CLOSED' || typeof raw.date !== 'string' || !DATE_KEY.test(raw.date) || raw.id !== raw.date) return 'سجل إغلاق بتاريخ أو حالة غير صالحة.';
  if (!isInt(raw.finalizedAt) || !Array.isArray(raw.invoices) || !isObj(raw.totals)) return `سجل إغلاق ${raw.date} ناقص.`;
  const invoices = raw.invoices as unknown[];
  for (const inv of invoices) {
    if (!isObj(inv) || !isObj(inv.row) || !isInt(inv.amount) || !isInt(inv.paid) || !isInt(inv.outstanding)) return `فاتورة تالفة في إغلاق ${raw.date}.`;
    if (!PAYMENT_METHODS.includes(inv.row.method as PaymentMethod)) return `طريقة دفع غير معروفة في إغلاق ${raw.date}.`;
    if (inv.outstanding !== inv.amount - inv.paid) return `فاتورة غير متسقة في إغلاق ${raw.date}.`;
  }
  const t = raw.totals;
  const list = invoices as ClosingInvoiceSnapshot[];
  const sales = list.reduce((s, i) => s + i.amount, 0);
  const collected = list.reduce((s, i) => s + i.paid, 0);
  if (t.invoiceCount !== list.length || t.totalSales !== sales || t.totalCollected !== collected || t.outstanding !== sales - collected) {
    return `إجماليات إغلاق ${raw.date} لا تطابق فواتيره.`;
  }
  if (!Array.isArray(t.breakdown)) return `تفصيل طرق الدفع مفقود في إغلاق ${raw.date}.`;
  if (raw.amendments !== undefined) {
    if (!Array.isArray(raw.amendments)) return `سجل تعديلات إغلاق ${raw.date} تالف.`;
    for (const a of raw.amendments) {
      if (!isObj(a) || !isInt(a.at) || typeof a.reason !== 'string' || a.reason.trim().length < MIN_AMENDMENT_REASON || !isObj(a.previous) || !Array.isArray(a.previous.invoices)) {
        return `سجل تعديلات إغلاق ${raw.date} تالف.`;
      }
    }
    const last = raw.amendments[raw.amendments.length - 1] as ClosingAmendment | undefined;
    if (last && (raw.lastModifiedAt !== last.at || raw.lastModificationReason !== last.reason)) return `بيانات آخر تعديل لإغلاق ${raw.date} غير متسقة.`;
  }
  return null;
}

/** Fills fields added after a draft was first stored. Invoice rows are never touched. */
export function normalizeDraft(draft: ClosingDraft): ClosingDraft {
  const upgraded = upgradeDraft(draft);
  return { ...upgraded, revision: upgraded.revision ?? 0, createdAt: upgraded.createdAt ?? upgraded.updatedAt };
}
