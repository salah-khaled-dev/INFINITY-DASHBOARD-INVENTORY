/**
 * InventoryRepository backed by Supabase — the authoritative store.
 * Reads go through RLS (owner only). Every write that affects stock is a database function:
 * post_inventory_movement() locks the product, re-validates the whole timeline (no negative stock,
 * units, reasons), computes balance before/after and inserts — atomically and idempotently.
 */
import type { Json, Tables } from '../../../lib/database.types';
import { call, db, DbError, fetchAll, fromMilliValue, toDbError, toIso, toMilliValue, toMs } from '../../../lib/db';
import { getAppMeta, setAppMeta } from '../../../lib/appMeta';
import type { Category, InventoryData, Movement, MovementType, Product, QuantityEntry, Unit, WasteReason } from '../types';
import { MovementRejected, type InventoryRepository, type PostOutcome } from './repository';
import { toImportPayload } from './importPayload';
import type { ClosingBackupSection } from './backup';

/** Errors raised by the posting function that mean "re-check the history" (not a failed connection). */
const REJECTIONS = new Set([
  'INSUFFICIENT_STOCK',
  'BREAKS_LATER',
  'BALANCE_CHANGED',
  'OPENING_EXISTS',
  'PRODUCT_INACTIVE',
  'INVALID_QUANTITY',
  'FRACTION_NOT_ALLOWED',
  'FUTURE_DATE',
  'WASTE_REASON',
  'ADJUSTMENT_REASON',
  'ID_REUSED',
  'PRODUCT_NOT_FOUND',
  'INVALID',
]);

export function mapUnit(r: Tables<'units'>): Unit {
  return { id: r.id, code: r.code, name: r.name, symbol: r.symbol, allowsFraction: r.allows_fraction, builtIn: r.built_in, createdAt: toMs(r.created_at) };
}

export function mapCategory(r: Tables<'categories'>): Category {
  return { id: r.id, name: r.name, order: r.sort_order, createdAt: toMs(r.created_at) };
}

export function mapProduct(r: Tables<'products'>): Product {
  return {
    id: r.id,
    name: r.name,
    categoryId: r.category_id,
    unitId: r.unit_id,
    rollMode: r.roll_mode as Product['rollMode'],
    rollLength: r.roll_length === null ? null : toMilliValue(r.roll_length),
    minStock: toMilliValue(r.min_stock),
    active: r.active,
    notes: r.notes,
    createdAt: toMs(r.created_at),
    updatedAt: toMs(r.updated_at),
  };
}

export function mapMovement(r: Tables<'inventory_movements'>): Movement {
  return {
    id: r.id,
    productId: r.product_id,
    type: r.movement_type as MovementType,
    quantity: toMilliValue(r.quantity),
    entry: (r.entry ?? { method: 'base' }) as unknown as QuantityEntry,
    occurredAt: toMs(r.occurred_at),
    recordedAt: toMs(r.recorded_at),
    wasteReason: (r.waste_reason as WasteReason | null) ?? null,
    reasonText: r.reason_text,
    notes: r.notes,
    correctsMovementId: r.corrects_movement_id,
    status: 'posted',
    balanceBefore: r.balance_before === null ? undefined : toMilliValue(r.balance_before),
    balanceAfter: r.balance_after === null ? undefined : toMilliValue(r.balance_after),
  };
}

async function loadProductMovements(productId: string): Promise<Movement[]> {
  const rows = await fetchAll<Tables<'inventory_movements'>>((from, to) =>
    db().from('inventory_movements').select('*').eq('product_id', productId).eq('status', 'posted').order('id').range(from, to),
  );
  return rows.map(mapMovement);
}

export const supabaseInventoryRepository: InventoryRepository = {
  async load() {
    const [units, categories, products, movements] = await Promise.all([
      fetchAll<Tables<'units'>>((f, t) => db().from('units').select('*').order('created_at').order('id').range(f, t)),
      fetchAll<Tables<'categories'>>((f, t) => db().from('categories').select('*').order('sort_order').order('id').range(f, t)),
      fetchAll<Tables<'products'>>((f, t) => db().from('products').select('*').order('created_at').order('id').range(f, t)),
      fetchAll<Tables<'inventory_movements'>>((f, t) => db().from('inventory_movements').select('*').eq('status', 'posted').order('id').range(f, t)),
    ]);
    return {
      units: units.map(mapUnit),
      categories: categories.map(mapCategory),
      products: products.map(mapProduct),
      movements: movements.map(mapMovement),
    };
  },

  async getMeta<T>(key: string) {
    return getAppMeta<T>(key);
  },

  async setMeta(key, value) {
    setAppMeta(key, value);
  },

  async saveUnit(unit) {
    await call(() =>
      db().from('units').upsert({ id: unit.id, name: unit.name, symbol: unit.symbol, allows_fraction: unit.allowsFraction }, { onConflict: 'id' }),
    );
  },

  async deleteUnit(id) {
    await call(() => db().from('units').delete().eq('id', id));
  },

  async saveCategory(category) {
    await call(() => db().from('categories').upsert({ id: category.id, name: category.name, sort_order: category.order }, { onConflict: 'id' }));
  },

  async deleteCategory(id) {
    await call(() => db().from('categories').delete().eq('id', id));
  },

  async saveProduct(product, opening) {
    await call(() =>
      db().rpc('save_product', {
        p_id: product.id,
        p_name: product.name,
        p_category_id: product.categoryId,
        p_unit_id: product.unitId,
        p_roll_mode: product.rollMode,
        p_roll_length: (product.rollLength === null ? null : fromMilliValue(product.rollLength)) as number,
        p_min_stock: fromMilliValue(product.minStock),
        p_active: product.active,
        p_notes: product.notes,
        ...(opening
          ? {
              p_opening_id: opening.id,
              p_opening_quantity: fromMilliValue(opening.quantity),
              p_opening_entry: opening.entry as unknown as Json,
              p_opening_occurred_at: toIso(opening.occurredAt),
            }
          : {}),
      }),
    );
  },

  async deleteProduct(id) {
    await call(() => db().from('products').delete().eq('id', id), 'تعذر حذف الصنف. لم يتغير شيء.');
  },

  async postMovement(movement): Promise<PostOutcome> {
    let result: { status: 'posted' | 'duplicate'; movement: Tables<'inventory_movements'> };
    try {
      const data = await call(() =>
        db().rpc('post_inventory_movement', {
          p_id: movement.id,
          p_product_id: movement.productId,
          p_type: movement.type,
          p_quantity: fromMilliValue(movement.quantity),
          p_entry: movement.entry as unknown as Json,
          p_occurred_at: toIso(movement.occurredAt),
          ...(movement.wasteReason ? { p_waste_reason: movement.wasteReason } : {}),
          p_reason_text: movement.reasonText,
          p_notes: movement.notes,
          ...(movement.correctsMovementId ? { p_corrects_movement_id: movement.correctsMovementId } : {}),
          // The balance the user reviewed: the database refuses if it is no longer the real one.
          ...(movement.balanceBefore !== undefined && movement.balanceAfter !== undefined
            ? { p_expected_before: fromMilliValue(movement.balanceBefore), p_expected_after: fromMilliValue(movement.balanceAfter) }
            : {}),
        }),
        'تعذر حفظ الحركة في قاعدة البيانات. لم يتغير الرصيد؛ أعد المحاولة.',
      );
      result = data as unknown as typeof result;
    } catch (err) {
      if (err instanceof DbError && REJECTIONS.has(err.code)) throw new MovementRejected(err.message);
      throw err;
    }
    if (result.status === 'duplicate') return { status: 'duplicate', existing: mapMovement(result.movement) };
    return { status: 'posted', stored: await loadProductMovements(movement.productId) };
  },

  async seed() {
    // The production database is never seeded with sample data.
    throw new DbError('UNSUPPORTED', 'لا يتم إدخال بيانات تجريبية في قاعدة البيانات.');
  },

  /** Restore (inventory only): only into an empty database, validated and imported in one database transaction. */
  async replaceAll(data: InventoryData) {
    const units = await supabaseInventoryRepository.load().then((d) => d.units);
    try {
      await call(() => db().rpc('import_backup', { p: toImportPayload(data, { closings: [], draft: null }, units) as unknown as Json }));
    } catch (err) {
      throw err instanceof DbError ? err : toDbError(err as Error);
    }
  },
};

/**
 * Full restore of a backup file (inventory + closed days + draft) into an EMPTY database,
 * in one database transaction. Returns the counts the database reports after import.
 */
export async function restoreBackupToDatabase(data: InventoryData, closing: ClosingBackupSection): Promise<{ products: number; movements: number; closings: number }> {
  const units = (await supabaseInventoryRepository.load()).units;
  const result = await call(() => db().rpc('import_backup', { p: toImportPayload(data, closing, units) as unknown as Json }), 'تعذر استعادة النسخة. لم يتغير شيء.');
  return result as unknown as { products: number; movements: number; closings: number };
}
