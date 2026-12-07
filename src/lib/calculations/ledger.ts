import type { Movement, MovementType, Product, Unit } from '../../features/inventory/types';
import { formatMilli, formatRollStock, type Milli } from './quantity';

/** Effect of a movement on stock, in milli of the stock unit. */
export function signedDelta(movement: Pick<Movement, 'type' | 'quantity'>): Milli {
  switch (movement.type) {
    case 'opening':
    case 'incoming':
      return movement.quantity;
    case 'outgoing':
    case 'waste':
      return -movement.quantity;
    case 'adjustment':
      return movement.quantity;
  }
}

/** Chronological order: occurrence time, then save time, then id for stability. */
export function compareChronological(a: Movement, b: Movement): number {
  return a.occurredAt - b.occurredAt || a.recordedAt - b.recordedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export interface LedgerEntry {
  movement: Movement;
  before: Milli;
  after: Milli;
}

/** Running balance for one product's movements (any order in, chronological out). */
export function buildLedger(movements: Movement[]): LedgerEntry[] {
  const sorted = [...movements].sort(compareChronological);
  let balance = 0;
  return sorted.map((movement) => {
    const before = balance;
    balance += signedDelta(movement);
    return { movement, before, after: balance };
  });
}

/** Ledger entries keyed by movement id, for every product at once. */
export function buildLedgerIndex(movements: Movement[]): Map<string, LedgerEntry> {
  const byProduct = groupByProduct(movements);
  const index = new Map<string, LedgerEntry>();
  for (const list of byProduct.values()) {
    for (const entry of buildLedger(list)) index.set(entry.movement.id, entry);
  }
  return index;
}

export function groupByProduct(movements: Movement[]): Map<string, Movement[]> {
  const map = new Map<string, Movement[]>();
  for (const m of movements) {
    const list = map.get(m.productId);
    if (list) list.push(m);
    else map.set(m.productId, [m]);
  }
  return map;
}

/** Balance of every product. `before` (exclusive, ms) gives the balance at a point in time. */
export function computeBalances(movements: Movement[], before?: number): Map<string, Milli> {
  const balances = new Map<string, Milli>();
  for (const m of movements) {
    if (before !== undefined && m.occurredAt >= before) continue;
    balances.set(m.productId, (balances.get(m.productId) ?? 0) + signedDelta(m));
  }
  return balances;
}

export type TimelineCheck =
  | { ok: true; before: Milli; after: Milli }
  | {
      ok: false;
      /** Largest quantity that could leave stock at that moment without breaking history. */
      maxAllowed: Milli;
      /** Balance immediately before the candidate. */
      before: Milli;
      /** True when the problem is a later movement, not the candidate itself. */
      breaksLaterMovement: boolean;
    };

/**
 * Validates that adding `candidate` keeps every running balance of its product >= 0,
 * including movements recorded later in time (protects back-dated entries).
 */
export function checkCandidate(existing: Movement[], candidate: Movement): TimelineCheck {
  const productMovements = existing.filter((m) => m.productId === candidate.productId);
  const ledger = buildLedger([...productMovements, candidate]);
  const idx = ledger.findIndex((e) => e.movement.id === candidate.id);
  const entry = ledger[idx];
  let minAfterFromCandidate = entry.after;
  for (let i = idx; i < ledger.length; i += 1) {
    minAfterFromCandidate = Math.min(minAfterFromCandidate, ledger[i].after);
  }
  if (minAfterFromCandidate >= 0) return { ok: true, before: entry.before, after: entry.after };

  const delta = signedDelta(candidate);
  // How much more stock the candidate is consuming than the history can afford.
  const overshoot = -minAfterFromCandidate;
  const maxAllowed = Math.max(0, -delta - overshoot);
  return {
    ok: false,
    maxAllowed,
    before: entry.before,
    breaksLaterMovement: entry.after >= 0,
  };
}

/** Validates an entire data set (used before restoring a backup). */
export function findNegativeBalance(movements: Movement[]): LedgerEntry | null {
  for (const list of groupByProduct(movements).values()) {
    for (const entry of buildLedger(list)) {
      if (entry.after < 0) return entry;
    }
  }
  return null;
}

/** Human display of a stock amount for a product: rolls when meaningful, otherwise the unit. */
export function formatStock(product: Product, unit: Unit | undefined, total: Milli): string {
  const symbol = unit?.symbol ?? '';
  if (product.rollMode === 'fixed' && product.rollLength) {
    return formatRollStock(total, product.rollLength, symbol);
  }
  return `${formatMilli(total)} ${symbol}`.trim();
}

export function formatQuantity(total: Milli, unit: Unit | undefined): string {
  return `${formatMilli(total)} ${unit?.symbol ?? ''}`.trim();
}

export function isStockReducing(type: MovementType): boolean {
  return type === 'outgoing' || type === 'waste';
}
