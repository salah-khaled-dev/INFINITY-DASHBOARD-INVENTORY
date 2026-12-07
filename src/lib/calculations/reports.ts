import type { Movement, MovementType, Product, WasteReason } from '../../features/inventory/types';
import { buildLedgerIndex, compareChronological, signedDelta, type LedgerEntry } from './ledger';
import type { Milli } from './quantity';

export interface ReportQuery {
  /** Inclusive start (local midnight, ms). */
  from: number;
  /** Exclusive end (ms). */
  to: number;
  productId?: string | null;
  /** Restricts the movement list; balances always use the full history. */
  types?: MovementType[] | null;
}

export interface ProductReportRow {
  product: Product;
  /** Balance at `from`, plus any opening-balance entries recorded inside the period. */
  opening: Milli;
  incoming: Milli;
  outgoing: Milli;
  waste: Milli;
  /** Net of adjustments in the period (signed). */
  adjustments: Milli;
  closing: Milli;
  movementCount: number;
}

export interface UnitTotals {
  unitId: string;
  productCount: number;
  incoming: Milli;
  outgoing: Milli;
  waste: Milli;
  adjustments: Milli;
}

export interface WasteReasonRow {
  reason: WasteReason;
  count: number;
  /** Waste quantity per unit id. */
  byUnit: Map<string, Milli>;
}

export interface InventoryReport {
  query: ReportQuery;
  rows: ProductReportRow[];
  /** Totals grouped by unit — meters are never added to liters. */
  unitTotals: UnitTotals[];
  wasteReasons: WasteReasonRow[];
  movements: LedgerEntry[];
}

/**
 * Opening + incoming − outgoing − waste + adjustments = closing, per product,
 * computed only from saved movements.
 */
export function buildInventoryReport(
  products: Product[],
  movements: Movement[],
  query: ReportQuery,
): InventoryReport {
  const { from, to, productId, types } = query;
  const scopeProducts = products.filter((p) => !productId || p.id === productId);
  const productIds = new Set(scopeProducts.map((p) => p.id));
  const ledgerIndex = buildLedgerIndex(movements);

  const rowsById = new Map<string, ProductReportRow>();
  for (const product of scopeProducts) {
    rowsById.set(product.id, {
      product,
      opening: 0,
      incoming: 0,
      outgoing: 0,
      waste: 0,
      adjustments: 0,
      closing: 0,
      movementCount: 0,
    });
  }

  const inPeriod: Movement[] = [];
  for (const m of movements) {
    const row = rowsById.get(m.productId);
    if (!row || m.occurredAt >= to) continue;
    if (m.occurredAt < from) {
      row.opening += signedDelta(m);
      continue;
    }
    row.movementCount += 1;
    inPeriod.push(m);
    switch (m.type) {
      case 'opening':
        row.opening += m.quantity;
        break;
      case 'incoming':
        row.incoming += m.quantity;
        break;
      case 'outgoing':
        row.outgoing += m.quantity;
        break;
      case 'waste':
        row.waste += m.quantity;
        break;
      case 'adjustment':
        row.adjustments += m.quantity;
        break;
    }
  }

  const rows = [...rowsById.values()].map((row) => ({
    ...row,
    closing: row.opening + row.incoming - row.outgoing - row.waste + row.adjustments,
  }));

  const totals = new Map<string, UnitTotals>();
  for (const row of rows) {
    const key = row.product.unitId;
    const t = totals.get(key) ?? { unitId: key, productCount: 0, incoming: 0, outgoing: 0, waste: 0, adjustments: 0 };
    t.productCount += 1;
    t.incoming += row.incoming;
    t.outgoing += row.outgoing;
    t.waste += row.waste;
    t.adjustments += row.adjustments;
    totals.set(key, t);
  }

  const productUnit = new Map(scopeProducts.map((p) => [p.id, p.unitId]));
  const reasons = new Map<WasteReason, WasteReasonRow>();
  for (const m of inPeriod) {
    if (m.type !== 'waste' || !m.wasteReason) continue;
    const r = reasons.get(m.wasteReason) ?? { reason: m.wasteReason, count: 0, byUnit: new Map() };
    r.count += 1;
    const unitId = productUnit.get(m.productId) ?? '';
    r.byUnit.set(unitId, (r.byUnit.get(unitId) ?? 0) + m.quantity);
    reasons.set(m.wasteReason, r);
  }

  const listed = inPeriod
    .filter((m) => productIds.has(m.productId))
    .filter((m) => !types || types.length === 0 || types.includes(m.type))
    .sort(compareChronological)
    .map((m) => ledgerIndex.get(m.id)!)
    .filter(Boolean);

  return {
    query,
    rows,
    unitTotals: [...totals.values()],
    wasteReasons: [...reasons.values()].sort((a, b) => b.count - a.count),
    movements: listed,
  };
}

export interface DailyActivity {
  dayStart: number;
  incoming: Milli;
  outgoing: Milli;
  waste: Milli;
}

/** Per-day totals for the given products (one unit only — caller picks e.g. meters). */
export function dailyActivity(
  movements: Movement[],
  productIds: Set<string>,
  dayStarts: number[],
): DailyActivity[] {
  const days = dayStarts.map((dayStart) => ({ dayStart, incoming: 0, outgoing: 0, waste: 0 }));
  if (days.length === 0) return days;
  const end = days[days.length - 1].dayStart + 86_400_000 * 2;
  for (const m of movements) {
    if (!productIds.has(m.productId) || m.occurredAt < days[0].dayStart || m.occurredAt >= end) continue;
    let idx = -1;
    for (let i = days.length - 1; i >= 0; i -= 1) {
      if (m.occurredAt >= days[i].dayStart) {
        idx = i;
        break;
      }
    }
    if (idx < 0) continue;
    const next = days[idx + 1]?.dayStart;
    if (next === undefined) {
      const d = new Date(days[idx].dayStart);
      const nextMidnight = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
      if (m.occurredAt >= nextMidnight) continue;
    }
    if (m.type === 'incoming') days[idx].incoming += m.quantity;
    else if (m.type === 'outgoing') days[idx].outgoing += m.quantity;
    else if (m.type === 'waste') days[idx].waste += m.quantity;
  }
  return days;
}
