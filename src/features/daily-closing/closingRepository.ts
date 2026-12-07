/**
 * DailyClosingRepository — the only way the app reads or writes daily-closing data.
 * Business code depends on the interface; `localClosingRepository` stores it in this
 * browser (IndexedDB). A remote adapter (e.g. Supabase) can implement the same
 * interface later without touching the page or the business rules.
 */
import {
  getAll,
  getOne,
  isDuplicateKeyError,
  openDatabase,
  readCheckWrite,
  TransactionRejected,
  type DbSchema,
  type WriteOperation,
} from '../../lib/storage/idb';
import { checkClosingRecord, normalizeDraft, recordVersionStamp, type ClosingDraft, type ClosingRecord } from './closing';

export type ClosingStoreErrorCode = 'ALREADY_CLOSED' | 'DRAFT_CONFLICT' | 'WRITE_FAILED' | 'NOT_FOUND' | 'RECORD_CONFLICT';

export class ClosingStoreError extends Error {
  constructor(
    public code: ClosingStoreErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ClosingStoreError';
  }
}

export interface ImportResult {
  added: number;
  identical: number;
  /** Dates already closed here with different content: the local record is kept. */
  conflicts: string[];
}

export interface DailyClosingRepository {
  loadDraft(): Promise<ClosingDraft | undefined>;
  /**
   * Saves the working draft if the stored one is still at `expectedRevision`
   * (0 = none stored). Returns the new revision. Throws DRAFT_CONFLICT otherwise.
   */
  saveDraft(draft: ClosingDraft, expectedRevision: number): Promise<number>;
  listClosings(): Promise<ClosingRecord[]>;
  getClosing(date: string): Promise<ClosingRecord | undefined>;
  /**
   * Atomically inserts the finalized record and removes the working draft.
   * Throws ALREADY_CLOSED if the date was finalized before, DRAFT_CONFLICT if the
   * draft changed elsewhere since `expectedDraftRevision`.
   */
  finalize(record: ClosingRecord, expectedDraftRevision: number): Promise<void>;
  /**
   * Owner-approved correction of a closed day: replaces the record only if the stored one is still
   * the version the user edited (expectedStamp = its lastModifiedAt or finalizedAt).
   */
  amendClosing(record: ClosingRecord, expectedStamp: number): Promise<void>;
  /** Adds closed days from a backup. Never replaces an existing closed day. */
  importClosings(records: ClosingRecord[], draft: ClosingDraft | null): Promise<ImportResult>;
}

const ALREADY_CLOSED = 'هذا اليوم مغلق ومعتمد بالفعل. لم يتم إنشاء إغلاق مكرر.';
const DRAFT_CONFLICT = 'تم تعديل مسودة الإغلاق من تبويب أو نافذة أخرى. أعد تحميل الصفحة قبل المتابعة حتى لا تُستبدل تعديلات أحدث.';
const NOT_FOUND = 'هذا الإغلاق غير موجود على هذا الجهاز.';
const RECORD_CONFLICT = 'تم تعديل هذا الإغلاق من نافذة أخرى بعد فتحه. أعد تحميل الصفحة وراجع آخر نسخة قبل التعديل.';
const MESSAGES: Record<string, string> = { ALREADY_CLOSED, DRAFT_CONFLICT, NOT_FOUND, RECORD_CONFLICT };

function sameRecord(a: ClosingRecord, b: ClosingRecord): boolean {
  return a.finalizedAt === b.finalizedAt && (a.lastModifiedAt ?? 0) === (b.lastModifiedAt ?? 0) && a.totals.totalSales === b.totals.totalSales && a.totals.invoiceCount === b.totals.invoiceCount;
}

/* ------------------------------ IndexedDB ------------------------------ */

/**
 * v1: drafts only. v2: adds `closings` (finalized records, keyed by date).
 * The upgrade only creates the new store: existing drafts are kept as they are.
 */
const SCHEMA: DbSchema = {
  name: 'infinity-bright-daily-closing',
  version: 2,
  stores: [
    { name: 'drafts', keyPath: 'id' },
    { name: 'closings', keyPath: 'id' },
  ],
};

const DRAFT_KEY = 'current';
const db = () => openDatabase(SCHEMA);

function mapError(err: unknown): never {
  if (err instanceof ClosingStoreError) throw err;
  if (err instanceof TransactionRejected) {
    throw new ClosingStoreError(err.message as ClosingStoreErrorCode, MESSAGES[err.message] ?? DRAFT_CONFLICT);
  }
  if (isDuplicateKeyError(err)) throw new ClosingStoreError('ALREADY_CLOSED', ALREADY_CLOSED);
  const detail = err instanceof Error && err.message ? ` (${err.message})` : '';
  throw new ClosingStoreError('WRITE_FAILED', `تعذر الحفظ على هذا الجهاز${detail}. لم يتغير شيء؛ أعد المحاولة.`);
}

export const localClosingRepository: DailyClosingRepository = {
  async loadDraft() {
    const draft = await getOne<ClosingDraft>(await db(), 'drafts', DRAFT_KEY);
    return draft ? normalizeDraft(draft) : undefined;
  },

  async saveDraft(draft, expectedRevision) {
    const next = expectedRevision + 1;
    try {
      await readCheckWrite<{ stored: ClosingDraft | undefined }>(
        await db(),
        ['drafts'],
        { stored: (tx) => tx.objectStore('drafts').get(DRAFT_KEY) },
        ({ stored }) =>
          (stored?.revision ?? 0) !== expectedRevision
            ? { reject: 'DRAFT_CONFLICT' }
            : { writes: [{ store: 'drafts', put: [{ ...draft, id: DRAFT_KEY, revision: next }] }] },
      );
    } catch (err) {
      mapError(err);
    }
    return next;
  },

  async listClosings() {
    const list = await getAll<ClosingRecord>(await db(), 'closings');
    return list.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  },

  async getClosing(date) {
    return getOne<ClosingRecord>(await db(), 'closings', date);
  },

  async finalize(record, expectedDraftRevision) {
    try {
      await readCheckWrite<{ existing: ClosingRecord | undefined; stored: ClosingDraft | undefined }>(
        await db(),
        ['drafts', 'closings'],
        {
          existing: (tx) => tx.objectStore('closings').get(record.id),
          stored: (tx) => tx.objectStore('drafts').get(DRAFT_KEY),
        },
        ({ existing, stored }) => {
          if (existing) return { reject: 'ALREADY_CLOSED' };
          if ((stored?.revision ?? 0) !== expectedDraftRevision) return { reject: 'DRAFT_CONFLICT' };
          return {
            writes: [
              { store: 'closings', add: [record] },
              { store: 'drafts', delete: [DRAFT_KEY] },
            ],
          };
        },
      );
    } catch (err) {
      mapError(err);
    }
  },

  async amendClosing(record, expectedStamp) {
    const problem = checkClosingRecord(record);
    if (problem) throw new ClosingStoreError('WRITE_FAILED', problem);
    try {
      await readCheckWrite<{ existing: ClosingRecord | undefined }>(
        await db(),
        ['closings'],
        { existing: (tx) => tx.objectStore('closings').get(record.id) },
        ({ existing }) => {
          if (!existing) return { reject: 'NOT_FOUND' };
          if (recordVersionStamp(existing) !== expectedStamp) return { reject: 'RECORD_CONFLICT' };
          return { writes: [{ store: 'closings', put: [record] }] };
        },
      );
    } catch (err) {
      mapError(err);
    }
  },

  async importClosings(records, draft) {
    const result: ImportResult = { added: 0, identical: 0, conflicts: [] };
    try {
      await readCheckWrite<{ existing: ClosingRecord[]; stored: ClosingDraft | undefined }>(
        await db(),
        ['drafts', 'closings'],
        {
          existing: (tx) => tx.objectStore('closings').getAll(),
          stored: (tx) => tx.objectStore('drafts').get(DRAFT_KEY),
        },
        ({ existing, stored }) => {
          const byDate = new Map(existing.map((r) => [r.id, r]));
          const toAdd: ClosingRecord[] = [];
          for (const record of records) {
            const local = byDate.get(record.id);
            if (!local) toAdd.push(record);
            else if (sameRecord(local, record)) result.identical += 1;
            else result.conflicts.push(record.date);
          }
          result.added = toAdd.length;
          const writes: WriteOperation[] = [{ store: 'closings', add: toAdd }];
          // A draft from the backup is restored only when this device has none, and only for an open date.
          if (draft && !stored && !byDate.has(draft.date) && !records.some((r) => r.id === draft.date)) {
            writes.push({ store: 'drafts', add: [{ ...draft, id: DRAFT_KEY, revision: 1 }] });
          }
          return { writes };
        },
      );
    } catch (err) {
      mapError(err);
    }
    return result;
  },
};

/* ------------------------------ In memory ------------------------------ */

/**
 * Same contract, kept in memory. Used by tests (including simulated write failures);
 * also a reference for future adapters.
 */
export function createMemoryClosingRepository(): DailyClosingRepository & { failWrites: boolean } {
  let draft: ClosingDraft | undefined;
  const closings = new Map<string, ClosingRecord>();
  const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
  const repo = {
    failWrites: false,
    async loadDraft() {
      return draft ? normalizeDraft(clone(draft)) : undefined;
    },
    async saveDraft(next: ClosingDraft, expectedRevision: number) {
      if (repo.failWrites) throw new ClosingStoreError('WRITE_FAILED', 'فشل الحفظ (محاكاة).');
      if ((draft?.revision ?? 0) !== expectedRevision) throw new ClosingStoreError('DRAFT_CONFLICT', DRAFT_CONFLICT);
      draft = clone({ ...next, revision: expectedRevision + 1 });
      return expectedRevision + 1;
    },
    async listClosings() {
      return [...closings.values()].map(clone).sort((a, b) => (a.date < b.date ? 1 : -1));
    },
    async getClosing(date: string) {
      const r = closings.get(date);
      return r ? clone(r) : undefined;
    },
    async finalize(record: ClosingRecord, expectedDraftRevision: number) {
      if (closings.has(record.id)) throw new ClosingStoreError('ALREADY_CLOSED', ALREADY_CLOSED);
      if ((draft?.revision ?? 0) !== expectedDraftRevision) throw new ClosingStoreError('DRAFT_CONFLICT', DRAFT_CONFLICT);
      if (repo.failWrites) throw new ClosingStoreError('WRITE_FAILED', 'فشل الحفظ (محاكاة).');
      const problem = checkClosingRecord(record);
      if (problem) throw new ClosingStoreError('WRITE_FAILED', problem);
      closings.set(record.id, clone(record));
      draft = undefined;
    },
    async amendClosing(record: ClosingRecord, expectedStamp: number) {
      const existing = closings.get(record.id);
      if (!existing) throw new ClosingStoreError('NOT_FOUND', NOT_FOUND);
      if (recordVersionStamp(existing) !== expectedStamp) throw new ClosingStoreError('RECORD_CONFLICT', RECORD_CONFLICT);
      if (repo.failWrites) throw new ClosingStoreError('WRITE_FAILED', 'فشل الحفظ (محاكاة).');
      const problem = checkClosingRecord(record);
      if (problem) throw new ClosingStoreError('WRITE_FAILED', problem);
      closings.set(record.id, clone(record));
    },
    async importClosings(records: ClosingRecord[], incomingDraft: ClosingDraft | null) {
      const result: ImportResult = { added: 0, identical: 0, conflicts: [] };
      for (const r of records) {
        const local = closings.get(r.id);
        if (!local) {
          closings.set(r.id, clone(r));
          result.added += 1;
        } else if (sameRecord(local, r)) result.identical += 1;
        else result.conflicts.push(r.date);
      }
      if (incomingDraft && !draft && !closings.has(incomingDraft.date)) draft = clone({ ...incomingDraft, revision: 1 });
      return result;
    },
  };
  return repo;
}
