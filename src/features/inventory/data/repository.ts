import {
  getAll,
  getOne,
  isDuplicateKeyError,
  openDatabase,
  readCheckWrite,
  TransactionRejected,
  writeAtomic,
  type DbSchema,
  type WriteOperation,
} from '../../../lib/storage/idb';
import { getAppMeta, setAppMeta } from '../../../lib/appMeta';
import type { Category, InventoryData, Movement, Product, Unit } from '../types';

/**
 * InventoryRepository — the only way the app reads or writes inventory data.
 * The provider and business rules depend on this contract; `localInventoryRepository`
 * implements it in this browser (IndexedDB). A future remote adapter (e.g. Supabase)
 * implements the same contract.
 *
 * Stock is never stored as a number: it is always derived from posted movements
 * (see lib/calculations/ledger). Posting a movement is therefore one insert, and
 * "the movement is saved" and "the stock changed" can never disagree.
 */
export interface InventoryRepository {
  load(): Promise<InventoryData>;
  getMeta<T>(key: string): Promise<T | undefined>;
  setMeta(key: string, value: unknown): Promise<void>;
  saveUnit(unit: Unit): Promise<void>;
  deleteUnit(id: string): Promise<void>;
  saveCategory(category: Category): Promise<void>;
  deleteCategory(id: string): Promise<void>;
  /** Saves a product and (optionally) its opening movement in one transaction. */
  saveProduct(product: Product, openingMovement?: Movement): Promise<void>;
  deleteProduct(id: string): Promise<void>;
  /**
   * Posts a movement: insert-only (an existing id is never overwritten) and
   * `recheck` runs inside the same transaction against the product's stored movements.
   */
  postMovement(movement: Movement, recheck: (stored: Movement[]) => string | null): Promise<PostOutcome>;
  seed(data: InventoryData): Promise<void>;
  replaceAll(data: InventoryData): Promise<void>;
}

export type PostOutcome =
  | { status: 'posted'; stored: Movement[] }
  /** The same movement id was already stored (retry / double submit): nothing written. */
  | { status: 'duplicate'; existing: Movement };

export class MovementRejected extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MovementRejected';
  }
}

/** Fills fields added after a record was first stored. Values are never changed. */
export function normalizeMovement(m: Movement): Movement {
  return m.status ? m : { ...m, status: 'posted' };
}

/* ------------------------------ IndexedDB ------------------------------ */

/** Inventory has its own database. Daily closing uses a separate one. */
const SCHEMA: DbSchema = {
  name: 'infinity-bright-inventory',
  version: 1,
  stores: [
    { name: 'units', keyPath: 'id' },
    { name: 'categories', keyPath: 'id' },
    { name: 'products', keyPath: 'id' },
    { name: 'movements', keyPath: 'id', indexes: [{ name: 'productId', keyPath: 'productId' }] },
    { name: 'meta', keyPath: 'key' },
  ],
};

interface MetaRecord {
  key: string;
  value: unknown;
}

const db = () => openDatabase(SCHEMA);

export const localInventoryRepository: InventoryRepository = {
  async load() {
    const conn = await db();
    const [units, categories, products, movements] = await Promise.all([
      getAll<Unit>(conn, 'units'),
      getAll<Category>(conn, 'categories'),
      getAll<Product>(conn, 'products'),
      getAll<Movement>(conn, 'movements'),
    ]);
    return { units, categories, products, movements: movements.map(normalizeMovement) };
  },

  async getMeta<T>(key: string) {
    const record = await getOne<MetaRecord>(await db(), 'meta', key);
    return record?.value as T | undefined;
  },

  async setMeta(key, value) {
    await writeAtomic(await db(), [{ store: 'meta', put: [{ key, value }] }]);
  },

  async saveUnit(unit) {
    await writeAtomic(await db(), [{ store: 'units', put: [unit] }]);
  },

  async deleteUnit(id) {
    await writeAtomic(await db(), [{ store: 'units', delete: [id] }]);
  },

  async saveCategory(category) {
    await writeAtomic(await db(), [{ store: 'categories', put: [category] }]);
  },

  async deleteCategory(id) {
    await writeAtomic(await db(), [{ store: 'categories', delete: [id] }]);
  },

  async saveProduct(product, openingMovement) {
    const ops: WriteOperation[] = [{ store: 'products', put: [product] }];
    // Insert-only: an opening movement can never overwrite an existing record.
    if (openingMovement) ops.push({ store: 'movements', add: [openingMovement] });
    await writeAtomic(await db(), ops);
  },

  async deleteProduct(id) {
    await writeAtomic(await db(), [{ store: 'products', delete: [id] }]);
  },

  async postMovement(movement, recheck) {
    let outcome = null as PostOutcome | null;
    try {
      await readCheckWrite<{ stored: Movement[] }>(
        await db(),
        ['movements'],
        { stored: (tx) => tx.objectStore('movements').index('productId').getAll(movement.productId) },
        ({ stored }) => {
          const list = stored.map(normalizeMovement);
          const existing = list.find((m) => m.id === movement.id);
          if (existing) {
            outcome = { status: 'duplicate', existing };
            return { writes: [] };
          }
          const problem = recheck(list);
          if (problem) return { reject: problem };
          outcome = { status: 'posted', stored: [...list, movement] };
          return { writes: [{ store: 'movements', add: [movement] }] };
        },
      );
    } catch (err) {
      if (err instanceof TransactionRejected) throw new MovementRejected(err.message);
      // Another writer inserted the same id between our read and write.
      if (isDuplicateKeyError(err)) {
        const existing = await getOne<Movement>(await db(), 'movements', movement.id);
        if (existing) return { status: 'duplicate', existing: normalizeMovement(existing) };
      }
      throw err;
    }
    if (!outcome) throw new Error('تعذر تأكيد حفظ الحركة.');
    return outcome;
  },

  async seed(data) {
    await writeAtomic(await db(), [
      { store: 'units', put: data.units },
      { store: 'categories', put: data.categories },
      { store: 'products', put: data.products },
      { store: 'meta', put: [{ key: 'seededAt', value: Date.now() }] },
    ]);
  },

  /** Replaces everything in one atomic transaction (backup restore). */
  async replaceAll(data) {
    await writeAtomic(await db(), [
      { store: 'units', clear: true, put: data.units },
      { store: 'categories', clear: true, put: data.categories },
      { store: 'products', clear: true, put: data.products },
      { store: 'movements', clear: true, put: data.movements },
      { store: 'meta', put: [{ key: 'seededAt', value: Date.now() }, { key: 'restoredAt', value: Date.now() }] },
    ]);
  },
};

/** Per-device preferences (e.g. when this device last downloaded a backup). Not business data. */
export const getMeta = async <T,>(key: string) => getAppMeta<T>(key);
export const setMeta = async (key: string, value: unknown) => setAppMeta(key, value);

/* ------------------------------ In memory ------------------------------ */

/** Same contract in memory: used by tests (including simulated write failures). */
export function createMemoryInventoryRepository(initial: InventoryData): InventoryRepository & { failWrites: boolean; snapshot(): InventoryData } {
  const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
  let data = clone(initial);
  const meta = new Map<string, unknown>();
  const guard = () => {
    if (repo.failWrites) throw new Error('فشل الحفظ (محاكاة).');
  };
  const upsert = <T extends { id: string }>(list: T[], item: T) => [...list.filter((x) => x.id !== item.id), clone(item)];
  const repo = {
    failWrites: false,
    snapshot: () => clone(data),
    async load() {
      const d = clone(data);
      return { ...d, movements: d.movements.map(normalizeMovement) };
    },
    async getMeta<T>(key: string) {
      return meta.get(key) as T | undefined;
    },
    async setMeta(key: string, value: unknown) {
      guard();
      meta.set(key, value);
    },
    async saveUnit(unit: Unit) {
      guard();
      data.units = upsert(data.units, unit);
    },
    async deleteUnit(id: string) {
      guard();
      data.units = data.units.filter((u) => u.id !== id);
    },
    async saveCategory(category: Category) {
      guard();
      data.categories = upsert(data.categories, category);
    },
    async deleteCategory(id: string) {
      guard();
      data.categories = data.categories.filter((c) => c.id !== id);
    },
    async saveProduct(product: Product, opening?: Movement) {
      guard();
      if (opening && data.movements.some((m) => m.id === opening.id)) throw Object.assign(new Error('duplicate'), { name: 'ConstraintError' });
      data.products = upsert(data.products, product);
      if (opening) data.movements = [...data.movements, clone(opening)];
    },
    async deleteProduct(id: string) {
      guard();
      data.products = data.products.filter((p) => p.id !== id);
    },
    async postMovement(movement: Movement, recheck: (stored: Movement[]) => string | null): Promise<PostOutcome> {
      const stored = data.movements.filter((m) => m.productId === movement.productId).map(normalizeMovement);
      const existing = stored.find((m) => m.id === movement.id);
      if (existing) return { status: 'duplicate', existing: clone(existing) };
      const problem = recheck(stored);
      if (problem) throw new MovementRejected(problem);
      guard();
      data.movements = [...data.movements, clone(movement)];
      return { status: 'posted', stored: [...stored, movement] };
    },
    async seed(next: InventoryData) {
      guard();
      data = { ...clone(next), movements: data.movements };
    },
    async replaceAll(next: InventoryData) {
      guard();
      data = clone(next);
    },
  };
  return repo;
}
