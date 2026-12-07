/**
 * Prepares a backup file for import_backup(): every id becomes a UUID (older local backups used
 * ids such as "meter" or "ppf-glossy"), built-in units are mapped to the database's own units,
 * and quantities/money are converted to decimals. Pure function — nothing is written here.
 */
import { newId } from '../../../lib/id';
import { fromMilliValue, toIso } from '../../../lib/db';
import type { ClosingBackupSection } from './backup';
import type { InventoryData, Unit } from '../types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Old local ids of the built-in units → database unit codes. */
const LEGACY_UNIT_CODES: Record<string, string> = { meter: 'meter', liter: 'liter', bottle: 'bottle', piece: 'piece', kilogram: 'kilogram', box: 'box' };

export function toImportPayload(data: InventoryData, closing: ClosingBackupSection, dbUnits: Unit[]) {
  const ids = new Map<string, string>();
  const idFor = (old: string) => {
    if (UUID.test(old)) return old;
    let next = ids.get(old);
    if (!next) {
      next = newId();
      ids.set(old, next);
    }
    return next;
  };

  const byCode = new Map(dbUnits.filter((u) => u.code).map((u) => [u.code as string, u]));
  const byName = new Map(dbUnits.map((u) => [u.name.trim(), u]));
  const unitMap = new Map<string, string>();
  const newUnits: Array<{ id: string; name: string; symbol: string; allowsFraction: boolean }> = [];
  for (const u of data.units) {
    const existing = (LEGACY_UNIT_CODES[u.id] && byCode.get(LEGACY_UNIT_CODES[u.id])) || dbUnits.find((d) => d.id === u.id) || byName.get(u.name.trim());
    if (existing) unitMap.set(u.id, existing.id);
    else {
      const id = idFor(u.id);
      unitMap.set(u.id, id);
      newUnits.push({ id, name: u.name, symbol: u.symbol, allowsFraction: u.allowsFraction });
    }
  }

  return {
    units: newUnits,
    categories: data.categories.map((c) => ({ id: idFor(c.id), name: c.name, order: c.order })),
    products: data.products.map((p) => ({
      id: idFor(p.id),
      name: p.name,
      categoryId: idFor(p.categoryId),
      unitId: unitMap.get(p.unitId) ?? idFor(p.unitId),
      rollMode: p.rollMode,
      rollLength: p.rollLength === null ? null : fromMilliValue(p.rollLength),
      minStock: fromMilliValue(p.minStock),
      active: p.active,
      notes: p.notes ?? '',
      createdAt: p.createdAt ? toIso(p.createdAt) : null,
    })),
    movements: data.movements.map((m) => ({
      id: idFor(m.id),
      productId: idFor(m.productId),
      type: m.type,
      quantity: fromMilliValue(m.quantity),
      entry: m.entry,
      occurredAt: toIso(m.occurredAt),
      recordedAt: toIso(m.recordedAt),
      wasteReason: m.wasteReason,
      reasonText: m.reasonText ?? '',
      notes: m.notes ?? '',
      correctsMovementId: m.correctsMovementId ? idFor(m.correctsMovementId) : null,
    })),
    closings: closing.closings.map((c) => ({
      date: c.date,
      managerName: c.managerName,
      blankRows: c.blankRows,
      finalizedAt: toIso(c.finalizedAt),
      draftCreatedAt: c.draftCreatedAt ? toIso(c.draftCreatedAt) : null,
      lastModifiedAt: c.lastModifiedAt ? toIso(c.lastModifiedAt) : null,
      lastModificationReason: c.lastModificationReason ?? null,
      rows: c.invoices.map((i) => i.row),
      amendments: (c.amendments ?? []).map((a) => ({ at: toIso(a.at), reason: a.reason, previous: a.previous })),
    })),
    draft: closing.draft ? { date: closing.draft.date, managerName: closing.draft.managerName, blankRows: closing.draft.blankRows, rows: closing.draft.rows } : null,
  };
}
