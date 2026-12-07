/**
 * Posting an inventory movement (وارد / خارج / هالك / تسوية / رصيد افتتاحي).
 *
 *   1. prepareMovement — pure validation against the full product history
 *      (product, quantity & unit rules, no negative stock now or later, waste reason…).
 *   2. repository.postMovement — ONE transaction: re-reads the product's stored
 *      movements, re-checks, and inserts (insert-only, never overwrites).
 *   3. Only after the write is confirmed does the caller update the screen.
 *
 * A repeated submission of the same form id never posts twice. A rejected or
 * failed write changes nothing.
 */
import { buildLedger } from '../../../lib/calculations/ledger';
import { MovementRejected, type InventoryRepository } from '../data/repository';
import type { InventoryData, Movement } from '../types';
import { prepareMovement, recheckAgainstStored, type MovementDraft, type MovementResult } from './operations';

export interface PostingOutcome {
  result: MovementResult;
  /** The movement to append to what is on screen (only when nothing else changed). */
  appended: Movement | null;
  /** Storage holds data this screen has not seen: reload it. */
  refresh: boolean;
}

function ledgerPosition(movements: Movement[], movement: Movement) {
  const entry = buildLedger(movements.filter((m) => m.productId === movement.productId)).find((e) => e.movement.id === movement.id);
  return { before: entry?.before ?? movement.balanceBefore ?? 0, after: entry?.after ?? movement.balanceAfter ?? 0 };
}

export async function postMovement(repo: InventoryRepository, data: InventoryData, draft: MovementDraft, now: number = Date.now()): Promise<PostingOutcome> {
  const prepared = prepareMovement(data, draft, now);
  if (!prepared.ok) {
    if (prepared.code === 'duplicate' && draft.id) {
      const existing = data.movements.find((m) => m.id === draft.id)!;
      return { result: { ok: true, movement: existing, ...ledgerPosition(data.movements, existing), duplicate: true }, appended: null, refresh: false };
    }
    return { result: prepared, appended: null, refresh: false };
  }

  const movement = prepared.movement;
  let outcome;
  try {
    outcome = await repo.postMovement(movement, (stored) => recheckAgainstStored(stored, movement));
  } catch (err) {
    if (err instanceof MovementRejected) return { result: { ok: false, error: err.message, code: 'stale' }, appended: null, refresh: true };
    const message = err instanceof Error && err.message ? err.message : '';
    return {
      result: { ok: false, error: `تعذر حفظ الحركة على هذا الجهاز${message ? ` (${message})` : ''}. لم يتغير الرصيد؛ أعد المحاولة.` },
      appended: null,
      refresh: false,
    };
  }

  if (outcome.status === 'duplicate') {
    const known = data.movements.some((m) => m.id === outcome.existing.id);
    const position = known ? ledgerPosition(data.movements, outcome.existing) : { before: outcome.existing.balanceBefore ?? 0, after: outcome.existing.balanceAfter ?? 0 };
    return { result: { ok: true, movement: outcome.existing, ...position, duplicate: true }, appended: null, refresh: !known };
  }

  const knownForProduct = data.movements.filter((m) => m.productId === movement.productId).length;
  const unseen = outcome.stored.length !== knownForProduct + 1;
  return { result: prepared, appended: unseen ? null : movement, refresh: unseen };
}
