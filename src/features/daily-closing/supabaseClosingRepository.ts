/**
 * DailyClosingRepository backed by Supabase.
 * - The working draft (raw form rows) is saved with an optimistic revision (save_closing_draft).
 * - Finalization is ONE database function: it validates every row, stores the invoices, recomputes
 *   totals and the payment breakdown itself, and locks the day. Nothing is decided by the browser.
 * - Corrections of a closed day go through amend_daily_closing (reason required, old version kept).
 */
import type { Json, Tables } from '../../lib/database.types';
import { call, db, DbError, fetchAll, fromHalalas, toHalalas, toMs } from '../../lib/db';
import { CLOSING_RECORD_VERSION, normalizeDraft, type ClosingAmendment, type ClosingRecord, type ClosingRow, type PaymentMethod } from './closing';
import { ClosingStoreError, type ClosingStoreErrorCode, type DailyClosingRepository } from './closingRepository';

type ClosingRow_ = Tables<'daily_closings'> & {
  closing_invoices?: Tables<'closing_invoices'>[];
  closing_amendments?: Tables<'closing_amendments'>[];
};

const STORE_CODES = new Set<ClosingStoreErrorCode>(['ALREADY_CLOSED', 'DRAFT_CONFLICT', 'NOT_FOUND', 'RECORD_CONFLICT']);

function toStoreError(err: unknown): ClosingStoreError {
  if (err instanceof ClosingStoreError) return err;
  if (err instanceof DbError) {
    const code = STORE_CODES.has(err.code as ClosingStoreErrorCode) ? (err.code as ClosingStoreErrorCode) : 'WRITE_FAILED';
    return new ClosingStoreError(code, err.message);
  }
  return new ClosingStoreError('WRITE_FAILED', 'تعذر الحفظ في قاعدة البيانات. لم يتغير شيء؛ أعد المحاولة.');
}

interface BreakdownJson {
  method: PaymentMethod;
  count: number;
  invoiced: number | string;
  paid: number | string;
}

function mapRecord(r: ClosingRow_): ClosingRecord {
  const invoices = [...(r.closing_invoices ?? [])].sort((a, b) => a.position - b.position);
  const amendments = [...(r.closing_amendments ?? [])].sort((a, b) => toMs(a.amended_at) - toMs(b.amended_at));
  const breakdown = ((r.payment_breakdown ?? []) as unknown as BreakdownJson[]).map((b) => ({
    method: b.method,
    count: Number(b.count),
    invoiced: toHalalas(b.invoiced),
    paid: toHalalas(b.paid),
  }));
  return {
    id: r.business_date,
    recordVersion: CLOSING_RECORD_VERSION,
    status: 'CLOSED',
    date: r.business_date,
    managerName: r.manager_name,
    blankRows: r.blank_rows,
    invoices: invoices.map((i) => ({
      row: {
        id: i.row_key,
        invoiceNo: i.invoice_no,
        customer: i.customer_name,
        mobile: i.customer_mobile,
        description: i.description,
        amount: i.amount_input,
        method: i.payment_method as PaymentMethod,
        paid: i.paid_input,
      },
      amount: toHalalas(i.amount),
      paid: toHalalas(i.amount_paid),
      outstanding: toHalalas(i.outstanding),
    })),
    totals: {
      invoiceCount: r.invoice_count ?? 0,
      totalSales: toHalalas(r.total_sales),
      totalCollected: toHalalas(r.total_collected),
      outstanding: toHalalas(r.total_outstanding),
      breakdown,
    },
    draftCreatedAt: toMs(r.created_at) || null,
    finalizedAt: toMs(r.finalized_at),
    ...(amendments.length
      ? {
          amendments: amendments.map((a): ClosingAmendment => ({ at: toMs(a.amended_at), reason: a.reason, previous: a.previous_snapshot as unknown as ClosingAmendment['previous'] })),
          lastModifiedAt: toMs(r.last_modified_at),
          lastModificationReason: r.last_modification_reason ?? '',
        }
      : {}),
  };
}

const RECORD_SELECT = '*, closing_invoices(*), closing_amendments(*)';

function rowsOf(record: ClosingRecord): ClosingRow[] {
  return record.invoices.map((i) => i.row);
}

export const supabaseClosingRepository: DailyClosingRepository = {
  async loadDraft() {
    const row = await call(() => db().from('daily_closings').select('*').eq('status', 'DRAFT').maybeSingle());
    if (!row) return undefined;
    return normalizeDraft({
      id: 'current',
      date: row.business_date,
      managerName: row.manager_name,
      blankRows: row.blank_rows,
      rows: (row.draft_rows ?? []) as unknown as ClosingRow[],
      updatedAt: toMs(row.updated_at),
      createdAt: toMs(row.created_at),
      revision: row.revision,
      layoutVersion: row.layout_version,
    });
  },

  async saveDraft(draft, expectedRevision) {
    try {
      const revision = await call(() =>
        db().rpc('save_closing_draft', {
          p_expected_revision: expectedRevision,
          p_business_date: draft.date,
          p_manager_name: draft.managerName,
          p_blank_rows: draft.blankRows,
          p_layout_version: draft.layoutVersion ?? 2,
          p_rows: draft.rows as unknown as Json,
        }),
      );
      if (typeof revision !== 'number') throw new DbError('WRITE_FAILED', 'تعذر التحقق من حفظ المسودة. أعد المحاولة.');
      return revision;
    } catch (err) {
      throw toStoreError(err);
    }
  },

  async listClosings() {
    const rows = await fetchAll<ClosingRow_>((f, t) =>
      db().from('daily_closings').select(RECORD_SELECT).eq('status', 'CLOSED').order('business_date', { ascending: false }).range(f, t),
    );
    return rows.map(mapRecord);
  },

  async getClosing(date) {
    const row = await call(() => db().from('daily_closings').select(RECORD_SELECT).eq('status', 'CLOSED').eq('business_date', date).maybeSingle());
    return row ? mapRecord(row as ClosingRow_) : undefined;
  },

  async finalize(record, expectedDraftRevision) {
    try {
      await call(() =>
        db().rpc('finalize_daily_closing', {
          p_expected_revision: expectedDraftRevision,
          p_business_date: record.date,
          p_manager_name: record.managerName,
          p_blank_rows: record.blankRows,
          p_rows: rowsOf(record) as unknown as Json,
          // Compared with the database calculation only; the stored totals are computed by the database.
          p_reviewed_total_sales: fromHalalas(record.totals.totalSales),
          p_reviewed_total_collected: fromHalalas(record.totals.totalCollected),
          p_reviewed_invoice_count: record.totals.invoiceCount,
        }),
      );
    } catch (err) {
      throw toStoreError(err);
    }
  },

  async amendClosing(record, expectedStamp) {
    try {
      await call(() =>
        db().rpc('amend_daily_closing', {
          p_business_date: record.date,
          p_expected_stamp: expectedStamp,
          p_reason: record.lastModificationReason ?? '',
          p_manager_name: record.managerName,
          p_rows: rowsOf(record) as unknown as Json,
        }),
      );
    } catch (err) {
      throw toStoreError(err);
    }
  },

  async importClosings() {
    // Restoring closed days goes through import_backup() together with the inventory (empty database only).
    throw new ClosingStoreError('WRITE_FAILED', 'استعادة الإغلاقات تتم من شاشة الإعدادات مع باقي البيانات.');
  },
};
