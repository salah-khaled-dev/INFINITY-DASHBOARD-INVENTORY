/**
 * Daily-closing use cases. The page calls these; they call the repository.
 * Success is reported only after the storage confirmed the write and the
 * finalized record was read back intact.
 */
import {
  amendmentIssues,
  buildAmendedRecord,
  buildClosingRecord,
  checkClosingRecord,
  finalizationIssues,
  isSameContent,
  recordVersionStamp,
  type ClosingDraft,
  type ClosingRecord,
  type ClosingRow,
} from './closing';
import { ClosingStoreError, type DailyClosingRepository } from './closingRepository';

export type FinalizeResult =
  | { ok: true; record: ClosingRecord }
  | { ok: false; error: string; issues?: string[]; code?: ClosingStoreError['code'] | 'INVALID' };

function sameTotals(a: ClosingRecord, b: ClosingRecord): boolean {
  return (
    a.date === b.date &&
    a.totals.invoiceCount === b.totals.invoiceCount &&
    a.totals.totalSales === b.totals.totalSales &&
    a.totals.totalCollected === b.totals.totalCollected &&
    a.totals.outstanding === b.totals.outstanding
  );
}

export async function finalizeClosing(
  repo: DailyClosingRepository,
  draft: ClosingDraft,
  expectedDraftRevision: number,
  now: number = Date.now(),
): Promise<FinalizeResult> {
  // Re-read what is stored: the decision is never based only on what this screen remembers.
  let closedDates: Set<string>;
  try {
    closedDates = new Set((await repo.listClosings()).map((c) => c.date));
  } catch {
    return { ok: false, error: 'تعذر قراءة الإغلاقات المحفوظة من قاعدة البيانات. لم يتم الاعتماد؛ أعد المحاولة.' };
  }
  const issues = finalizationIssues(draft, closedDates, now);
  if (issues.length) return { ok: false, error: issues[0], issues, code: closedDates.has(draft.date) ? 'ALREADY_CLOSED' : 'INVALID' };

  const record = buildClosingRecord(draft, now);
  const problem = checkClosingRecord(record);
  if (problem) return { ok: false, error: problem, code: 'INVALID' };

  try {
    await repo.finalize(record, expectedDraftRevision);
  } catch (err) {
    if (err instanceof ClosingStoreError) return { ok: false, error: err.message, code: err.code };
    return { ok: false, error: 'تعذر حفظ الإغلاق في قاعدة البيانات. لم يتم الاعتماد؛ أعد المحاولة.', code: 'WRITE_FAILED' };
  }

  // Read back: the closing counts as approved only if it is really stored.
  try {
    const saved = await repo.getClosing(record.id);
    // The stored day must be CLOSED, internally consistent, and match what the user reviewed.
    // (The approval time is the storage's own clock, so it is not compared.)
    if (!saved || checkClosingRecord(saved) || !sameTotals(saved, record)) {
      return { ok: false, error: 'تعذر التحقق من حفظ الإغلاق. أعد تحميل الصفحة وتحقق من سجل الإغلاقات.', code: 'WRITE_FAILED' };
    }
    return { ok: true, record: saved };
  } catch {
    return { ok: false, error: 'تعذر التحقق من حفظ الإغلاق. أعد تحميل الصفحة وتحقق من سجل الإغلاقات.', code: 'WRITE_FAILED' };
  }
}

export type AmendResult = { ok: true; record: ClosingRecord } | { ok: false; error: string; issues?: string[]; code?: ClosingStoreError['code'] | 'INVALID' | 'UNCHANGED' };

/**
 * Owner-approved correction of a closed day. The day stays CLOSED; the replaced version,
 * the time and the reason are kept in the record. Success only after a verified write.
 */
export async function amendClosing(
  repo: DailyClosingRepository,
  record: ClosingRecord,
  edit: { rows: ClosingRow[]; managerName: string },
  reason: string,
  now: number = Date.now(),
): Promise<AmendResult> {
  const issues = amendmentIssues(record, edit.rows, reason, now);
  if (issues.length) return { ok: false, error: issues[0], issues, code: 'INVALID' };
  if (isSameContent(record, edit)) return { ok: false, error: 'لا يوجد أي تغيير لحفظه.', code: 'UNCHANGED' };
  const next = buildAmendedRecord(record, edit, reason, now);
  try {
    await repo.amendClosing(next, recordVersionStamp(record));
  } catch (err) {
    if (err instanceof ClosingStoreError) return { ok: false, error: err.message, code: err.code };
    return { ok: false, error: 'تعذر حفظ التعديل في قاعدة البيانات. لم يتغير الإغلاق؛ أعد المحاولة.', code: 'WRITE_FAILED' };
  }
  const saved = await repo.getClosing(record.id).catch(() => undefined);
  // Verified when the stored day carries exactly one more correction, with this reason and these totals.
  const stored = saved?.amendments ?? [];
  if (!saved || stored.length !== (record.amendments?.length ?? 0) + 1 || saved.lastModificationReason !== next.lastModificationReason || !sameTotals(saved, next)) {
    return { ok: false, error: 'تعذر التحقق من حفظ التعديل. أعد تحميل الصفحة وراجع الإغلاق.', code: 'WRITE_FAILED' };
  }
  return { ok: true, record: saved };
}

/** First date from `from` (inclusive) that is not closed yet. */
export function firstOpenDate(from: string, closedDates: ReadonlySet<string>): string {
  const [y, m, d] = from.split('-').map(Number);
  for (let i = 0; i < 400; i += 1) {
    const date = new Date(y, m - 1, d + i);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    if (!closedDates.has(key)) return key;
  }
  return from;
}
