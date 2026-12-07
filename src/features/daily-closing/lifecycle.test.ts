import { describe, expect, it } from 'vitest';
import { createBackup, validateBackup } from '../inventory/data/backup';
import { buildInitialCatalog } from '../inventory/data/catalog';
import { buildClosingRecord, calculateClosing, checkClosingRecord, emptyRow, finalizationIssues, totalsFromRecord, type ClosingDraft, type ClosingRow } from './closing';
import { createMemoryClosingRepository } from './closingRepository';
import { amendClosing, finalizeClosing, firstOpenDate } from './closingService';

const NOW = new Date(2026, 11, 7, 21, 30).getTime();
const row = (id: string, amount: string, method: ClosingRow['method'], paid: string, invoiceNo = id): ClosingRow => ({ ...emptyRow(id), invoiceNo, customer: `عميل ${id}`, amount, method, paid });

function draftFor(date: string, rows: ClosingRow[]): ClosingDraft {
  return { id: 'current', date, managerName: 'مدير', blankRows: 0, rows, updatedAt: NOW, createdAt: NOW - 1000, layoutVersion: 2 };
}

const DAY = '2026-12-07';
const sample = () =>
  draftFor(DAY, [row('1001', '1150', 'cash', '1150'), row('1002', '4600.50', 'card', '4600.50'), row('1003', '3450', 'credit', '1000'), emptyRow('blank')]);

describe('daily closing — draft persistence', () => {
  it('saves a draft, reloads it, and refuses a stale overwrite', async () => {
    const repo = createMemoryClosingRepository();
    const r1 = await repo.saveDraft(sample(), 0);
    expect(r1).toBe(1);
    const loaded = await repo.loadDraft();
    expect(loaded?.rows.map((r) => r.invoiceNo)).toEqual(['1001', '1002', '1003', '']);
    // Another tab still believes revision 0 → must not overwrite the newer draft.
    await expect(repo.saveDraft(draftFor(DAY, []), 0)).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
    expect((await repo.loadDraft())?.rows).toHaveLength(4);
  });

  it('a draft is never a closing', async () => {
    const repo = createMemoryClosingRepository();
    await repo.saveDraft(sample(), 0);
    expect(await repo.listClosings()).toHaveLength(0);
    expect(await repo.getClosing(DAY)).toBeUndefined();
  });
});

describe('daily closing — finalization', () => {
  it('finalizes: CLOSED record with snapshot, totals, breakdown, separate timestamps; draft removed', async () => {
    const repo = createMemoryClosingRepository();
    const rev = await repo.saveDraft(sample(), 0);
    const res = await finalizeClosing(repo, sample(), rev, NOW);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const rec = res.record;
    expect(rec.status).toBe('CLOSED');
    expect(rec.id).toBe(DAY);
    expect(rec.date).toBe(DAY);
    expect(rec.finalizedAt).toBe(NOW);
    expect(rec.totals).toMatchObject({ invoiceCount: 3, totalSales: 9200_50, totalCollected: 6750_50, outstanding: 2450_00 });
    expect(rec.invoices.map((i) => i.row.invoiceNo)).toEqual(['1001', '1002', '1003']);
    expect(rec.totals.breakdown.find((b) => b.method === 'credit')).toMatchObject({ count: 1, invoiced: 3450_00, paid: 1000_00 });
    expect(checkClosingRecord(rec)).toBeNull();
    expect(await repo.loadDraft()).toBeUndefined();
    expect((await repo.getClosing(DAY))?.status).toBe('CLOSED');
  });

  it('cannot finalize the same date twice (no duplicate record)', async () => {
    const repo = createMemoryClosingRepository();
    expect((await finalizeClosing(repo, sample(), 0, NOW)).ok).toBe(true);
    const again = await finalizeClosing(repo, draftFor(DAY, [row('2001', '10', 'cash', '10')]), 0, NOW + 5000);
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.code).toBe('ALREADY_CLOSED');
    const all = await repo.listClosings();
    expect(all).toHaveLength(1);
    expect(all[0].totals.totalSales).toBe(9200_50); // original untouched
    // Even bypassing the service, storage refuses a second record for the date.
    await expect(repo.finalize(buildClosingRecord(draftFor(DAY, [row('3', '1', 'cash', '1')]), NOW), 0)).rejects.toMatchObject({ code: 'ALREADY_CLOSED' });
  });

  it('a failed write leaves the day unfinalized and keeps the draft', async () => {
    const repo = createMemoryClosingRepository();
    const rev = await repo.saveDraft(sample(), 0);
    repo.failWrites = true;
    const res = await finalizeClosing(repo, sample(), rev, NOW);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe('WRITE_FAILED');
    expect(await repo.listClosings()).toHaveLength(0);
    expect((await repo.loadDraft())?.rows).toHaveLength(4);
    repo.failWrites = false;
    expect((await finalizeClosing(repo, sample(), rev, NOW)).ok).toBe(true);
  });

  it('refuses to finalize when the draft changed elsewhere', async () => {
    const repo = createMemoryClosingRepository();
    await repo.saveDraft(sample(), 0);
    await repo.saveDraft(sample(), 1); // another tab saved again → revision 2
    const res = await finalizeClosing(repo, sample(), 1, NOW);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe('DRAFT_CONFLICT');
    expect(await repo.listClosings()).toHaveLength(0);
  });

  it('validation blocks incomplete or invalid closings', () => {
    const closed = new Set<string>();
    expect(finalizationIssues(draftFor(DAY, [emptyRow('a')]), closed, NOW).join(' ')).toContain('لا توجد فواتير');
    expect(finalizationIssues(draftFor(DAY, [row('1', '100', '', '')]), closed, NOW).join(' ')).toContain('اختر طريقة الدفع');
    expect(finalizationIssues(draftFor(DAY, [row('1', '', 'cash', '')]), closed, NOW).join(' ')).toContain('أدخل مبلغ الفاتورة');
    expect(finalizationIssues(draftFor(DAY, [row('1', '100', 'cash', '150')]), closed, NOW).join(' ')).toContain('خطأ');
    expect(finalizationIssues(draftFor(DAY, [row('a', '1', 'cash', '1', '77'), row('b', '1', 'cash', '1', '77')]), closed, NOW).join(' ')).toContain('مكرر');
    expect(finalizationIssues(draftFor(DAY, [row('1', '100', 'cash', '100', '')]), closed, NOW).join(' ')).toContain('رقم الفاتورة مطلوب');
    expect(finalizationIssues(draftFor('2026-12-08', [row('1', '100', 'cash', '100')]), closed, NOW).join(' ')).toContain('المستقبل');
    expect(finalizationIssues(sample(), new Set([DAY]), NOW).join(' ')).toContain('مغلق');
    expect(finalizationIssues(sample(), closed, NOW)).toEqual([]);
  });
});

describe('daily closing — historical snapshot', () => {
  it('the closed record is the source of truth: later drafts never change it', async () => {
    const repo = createMemoryClosingRepository();
    const res = await finalizeClosing(repo, sample(), 0, NOW);
    if (!res.ok) throw new Error(res.error);
    // Work on another day.
    await repo.saveDraft(draftFor('2026-12-08', [row('9', '99999', 'cash', '99999')]), 0);
    const stored = (await repo.getClosing(DAY))!;
    const t = totalsFromRecord(stored);
    expect(t.totalSales).toBe(9200_50);
    expect(t.invoiceCount).toBe(3);
    expect(t.rows.map((r) => r.row.invoiceNo)).toEqual(['1001', '1002', '1003']);
    // Snapshot totals equal a fresh calculation of the original rows.
    const recalculated = calculateClosing(sample().rows);
    expect(t.outstanding).toBe(recalculated.outstanding);
    expect(t.breakdown).toEqual(recalculated.breakdown);
  });

  it('detects a tampered or corrupted record', async () => {
    const rec = buildClosingRecord(sample(), NOW);
    expect(checkClosingRecord(rec)).toBeNull();
    expect(checkClosingRecord({ ...rec, totals: { ...rec.totals, totalSales: 1 } })).toContain('لا تطابق');
    expect(checkClosingRecord({ ...rec, id: '2026-01-01' })).not.toBeNull();
  });

  it('first open date skips closed days', () => {
    expect(firstOpenDate('2026-12-07', new Set(['2026-12-07', '2026-12-08']))).toBe('2026-12-09');
    expect(firstOpenDate('2026-12-31', new Set(['2026-12-31']))).toBe('2027-01-01');
  });
});

describe('daily closing — owner-approved correction of a closed day', () => {
  const edited = () => ({ managerName: 'مدير', rows: [row('1001', '1150', 'cash', '1150'), row('1002', '4000', 'card', '4000'), row('1003', '3450', 'credit', '1000')] });

  it('requires a reason, keeps the day CLOSED, records time + reason and the replaced version', async () => {
    const repo = createMemoryClosingRepository();
    const first = await finalizeClosing(repo, sample(), 0, NOW);
    if (!first.ok) throw new Error(first.error);
    const noReason = await amendClosing(repo, first.record, edited(), '  ', NOW + 1000);
    expect(noReason.ok).toBe(false);
    const res = await amendClosing(repo, first.record, edited(), 'تصحيح مبلغ فاتورة 1002', NOW + 1000);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const r = res.record;
    expect(r.status).toBe('CLOSED');
    expect(r.finalizedAt).toBe(NOW); // original approval time kept
    expect(r.lastModifiedAt).toBe(NOW + 1000);
    expect(r.lastModificationReason).toBe('تصحيح مبلغ فاتورة 1002');
    expect(r.totals.totalSales).toBe(8600_00);
    expect(r.amendments).toHaveLength(1);
    expect(r.amendments![0].previous.totals.totalSales).toBe(9200_50);
    expect(r.amendments![0].previous.invoices.map((i) => i.amount)).toEqual([1150_00, 4600_50, 3450_00]);
    expect(checkClosingRecord(r)).toBeNull();
    expect(await repo.listClosings()).toHaveLength(1);
  });

  it('refuses unchanged edits, invalid rows, stale versions and failed writes (record unchanged)', async () => {
    const repo = createMemoryClosingRepository();
    const first = await finalizeClosing(repo, sample(), 0, NOW);
    if (!first.ok) throw new Error(first.error);
    const same = { managerName: 'مدير', rows: sample().rows };
    expect((await amendClosing(repo, first.record, same, 'لا شيء تغير', NOW + 1)).ok).toBe(false);
    expect((await amendClosing(repo, first.record, { managerName: 'م', rows: [row('1', '100', '', '')] }, 'سبب كافٍ هنا', NOW + 1)).ok).toBe(false);

    repo.failWrites = true;
    const failed = await amendClosing(repo, first.record, edited(), 'سبب التعديل الأول', NOW + 2);
    expect(failed.ok).toBe(false);
    repo.failWrites = false;
    expect((await repo.getClosing(DAY))!.lastModifiedAt).toBeUndefined();

    const ok = await amendClosing(repo, first.record, edited(), 'سبب التعديل الأول', NOW + 3);
    expect(ok.ok).toBe(true);
    // A second window still holding the original version cannot overwrite the newer one.
    const stale = await amendClosing(repo, first.record, { managerName: 'x', rows: [row('9', '9', 'cash', '9')] }, 'تعديل من نافذة قديمة', NOW + 4);
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.code).toBe('RECORD_CONFLICT');
    expect((await repo.getClosing(DAY))!.totals.totalSales).toBe(8600_00);
  });

  it('amended closings survive backup validation', async () => {
    const repo = createMemoryClosingRepository();
    const first = await finalizeClosing(repo, sample(), 0, NOW);
    if (!first.ok) throw new Error(first.error);
    await amendClosing(repo, first.record, edited(), 'تصحيح مبلغ فاتورة 1002', NOW + 1000);
    const file = JSON.parse(JSON.stringify(createBackup(buildInitialCatalog(NOW), NOW, { closings: await repo.listClosings(), draft: null })));
    const v = validateBackup(file);
    expect(v.ok).toBe(true);
    file.dailyClosing.closings[0].lastModificationReason = 'تلاعب';
    expect(validateBackup(file).ok).toBe(false);
  });
});

describe('daily closing — backup and restore', () => {
  it('backup v2 carries closings; restore adds without replacing existing closed days', async () => {
    const source = createMemoryClosingRepository();
    await finalizeClosing(source, sample(), 0, NOW);
    await finalizeClosing(source, draftFor('2026-12-06', [row('5', '50', 'cash', '50')]), 0, NOW);
    const file = JSON.parse(JSON.stringify(createBackup(buildInitialCatalog(NOW), NOW, { closings: await source.listClosings(), draft: null })));
    const v = validateBackup(file);
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.backup.counts.closings).toBe(2);

    const target = createMemoryClosingRepository();
    // Target already closed 2026-12-07 differently: it must be kept.
    await finalizeClosing(target, draftFor(DAY, [row('X', '1', 'cash', '1')]), 0, NOW - 60_000);
    const res = await target.importClosings(v.backup.dailyClosing.closings, null);
    expect(res).toEqual({ added: 1, identical: 0, conflicts: [DAY] });
    expect((await target.getClosing(DAY))!.totals.totalSales).toBe(1_00);
    expect((await target.getClosing('2026-12-06'))!.totals.totalSales).toBe(50_00);
    // Importing again changes nothing.
    expect(await target.importClosings(v.backup.dailyClosing.closings, null)).toEqual({ added: 0, identical: 1, conflicts: [DAY] });
  });

  it('rejects a backup whose closing totals were altered', () => {
    const rec = buildClosingRecord(sample(), NOW);
    const file = JSON.parse(JSON.stringify(createBackup(buildInitialCatalog(NOW), NOW, { closings: [rec], draft: null })));
    file.dailyClosing.closings[0].totals.totalCollected += 100;
    expect(validateBackup(file).ok).toBe(false);
  });

  it('old version-1 backups (inventory only) are still accepted', () => {
    const v1 = JSON.parse(JSON.stringify(createBackup(buildInitialCatalog(NOW), NOW)));
    v1.version = 1;
    delete v1.dailyClosing;
    delete v1.counts.closings;
    const v = validateBackup(v1);
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.backup.dailyClosing.closings).toEqual([]);
  });
});
