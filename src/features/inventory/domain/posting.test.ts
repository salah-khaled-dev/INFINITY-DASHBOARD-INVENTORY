import { describe, expect, it } from 'vitest';
import { computeBalances, formatStock } from '../../../lib/calculations/ledger';
import { toMilli } from '../../../lib/calculations/quantity';
import { validateBackup, createBackup } from '../data/backup';
import { buildInitialCatalog } from '../data/catalog';
import { createMemoryInventoryRepository } from '../data/repository';
import type { InventoryData, Movement, WasteReason } from '../types';
import type { MovementDraft } from './operations';
import { postMovement } from './posting';

const NOW = new Date(2026, 11, 7, 12, 0).getTime();
const at = (day: number, hour = 10) => new Date(2026, 11, day, hour, 0).getTime();

/** Mimics the provider: post through the repository, then update the in-memory copy only on success. */
async function setup() {
  const repo = createMemoryInventoryRepository(buildInitialCatalog(NOW - 100_000));
  let data: InventoryData = await repo.load();
  const post = async (d: Omit<MovementDraft, 'entry'> & { entry?: MovementDraft['entry'] }) => {
    const out = await postMovement(repo, data, { entry: { method: 'base' }, ...d }, NOW);
    if (out.appended) data = { ...data, movements: [...data.movements, out.appended] };
    if (out.refresh) data = await repo.load();
    return out.result;
  };
  const stock = async (productId: string) => computeBalances((await repo.load()).movements).get(productId) ?? 0;
  return { repo, post, stock, get data() { return data; } };
}

describe('inventory posting lifecycle', () => {
  it('inbound is persisted and survives a reload (decimal + partial rolls)', async () => {
    const t = await setup();
    expect((await t.post({ productId: 'ppf-glossy', type: 'incoming', quantity: toMilli(7.5), occurredAt: at(1) })).ok).toBe(true);
    expect((await t.post({ productId: 'ppf-glossy', type: 'incoming', quantity: toMilli(15) * 1.5, entry: { method: 'rolls', rolls: 1500, rollLength: 15000 }, occurredAt: at(1, 11) })).ok).toBe(true);
    const reloaded = await t.repo.load();
    expect(reloaded.movements).toHaveLength(2);
    expect(reloaded.movements.every((m) => m.status === 'posted')).toBe(true);
    const glossy = reloaded.products.find((p) => p.id === 'ppf-glossy')!;
    const unit = reloaded.units.find((u) => u.id === glossy.unitId);
    // 7.5 m + 1.5 rolls of 15 m = 30 m = two complete rolls.
    expect(await t.stock('ppf-glossy')).toBe(30_000);
    expect(formatStock(glossy, unit, 22_500)).toBe('لفة كاملة + 7.5 م');
  });

  it('different roll lengths: PPF colored keeps each roll at its real length', async () => {
    const t = await setup();
    await t.post({ productId: 'ppf-colored', type: 'incoming', quantity: toMilli(22), occurredAt: at(1) });
    await t.post({ productId: 'ppf-colored', type: 'incoming', quantity: toMilli(20), entry: { method: 'flexRolls', count: 1, lengthEach: toMilli(20) }, occurredAt: at(1, 11) });
    expect(await t.stock('ppf-colored')).toBe(42_000);
    await t.post({ productId: 'tint-01', type: 'incoming', quantity: toMilli(60), occurredAt: at(1) });
    expect(await t.stock('tint-01')).toBe(60_000);
  });

  it('outbound updates the balance; above-stock outbound is rejected and stock is unchanged', async () => {
    const t = await setup();
    await t.post({ productId: 'tint-01', type: 'incoming', quantity: toMilli(60), occurredAt: at(1) });
    const out = await t.post({ productId: 'tint-01', type: 'outgoing', quantity: toMilli(5), occurredAt: at(2) });
    expect(out.ok && [out.before, out.after]).toEqual([60_000, 55_000]);
    const tooMuch = await t.post({ productId: 'tint-01', type: 'outgoing', quantity: toMilli(56), occurredAt: at(3) });
    expect(tooMuch.ok).toBe(false);
    expect(await t.stock('tint-01')).toBe(55_000);
    expect((await t.repo.load()).movements).toHaveLength(2);
  });

  it('waste: every reason reduces stock exactly once; "other" requires notes; before/after are stored', async () => {
    const t = await setup();
    await t.post({ productId: 'ppf-matte', type: 'incoming', quantity: toMilli(15), occurredAt: at(1) });
    const reasons: WasteReason[] = ['wrong_cut', 'material_damage', 'material_defect', 'other'];
    const noNotes = await t.post({ productId: 'ppf-matte', type: 'waste', quantity: toMilli(1), wasteReason: 'other', reasonText: '', occurredAt: at(2) });
    expect(noNotes.ok).toBe(false);
    expect(await t.stock('ppf-matte')).toBe(15_000);
    let expected = 15_000;
    for (const [i, reason] of reasons.entries()) {
      const r = await t.post({ productId: 'ppf-matte', type: 'waste', quantity: toMilli(1.5), wasteReason: reason, reasonText: reason === 'other' ? 'تلف أثناء النقل' : '', occurredAt: at(2, 11 + i) });
      expect(r.ok).toBe(true);
      expected -= 1500;
      expect(await t.stock('ppf-matte')).toBe(expected);
    }
    const wastes = (await t.repo.load()).movements.filter((m) => m.type === 'waste');
    expect(wastes).toHaveLength(4);
    expect(wastes.map((w) => w.wasteReason)).toEqual(reasons);
    expect(wastes.map((w) => [w.balanceBefore, w.balanceAfter])).toEqual([
      [15_000, 13_500],
      [13_500, 12_000],
      [12_000, 10_500],
      [10_500, 9_000],
    ]);
    expect(wastes[3].reasonText).toBe('تلف أثناء النقل');
    // Waste is never merged into outbound.
    expect((await t.repo.load()).movements.some((m) => m.type === 'outgoing')).toBe(false);
  });

  it('duplicate submission of the same form posts once', async () => {
    const t = await setup();
    const draft = { id: 'form-1', productId: 'ppf-glossy', type: 'incoming' as const, quantity: toMilli(15), occurredAt: at(1) };
    const [a, b] = await Promise.all([t.post(draft), t.post(draft)]);
    expect(a.ok && b.ok).toBe(true);
    const c = await t.post(draft);
    expect(c.ok && c.duplicate).toBe(true);
    expect((await t.repo.load()).movements).toHaveLength(1);
    expect(await t.stock('ppf-glossy')).toBe(15_000);
  });

  it('a retry after a lost response (stored, but this screen does not know) is not applied twice', async () => {
    const t = await setup();
    const draft = { id: 'form-2', productId: 'ppf-glossy', type: 'incoming' as const, quantity: toMilli(15), occurredAt: at(1), entry: { method: 'base' as const } };
    // First attempt reached storage but the screen never learned about it.
    await postMovement(t.repo, t.data, draft, NOW);
    const retry = await t.post(draft);
    expect(retry.ok && retry.duplicate).toBe(true);
    expect((await t.repo.load()).movements).toHaveLength(1);
  });

  it('failed persistence changes nothing', async () => {
    const t = await setup();
    t.repo.failWrites = true;
    const r = await t.post({ productId: 'ppf-glossy', type: 'incoming', quantity: toMilli(15), occurredAt: at(1) });
    expect(r.ok).toBe(false);
    expect(t.data.movements).toHaveLength(0);
    expect((await t.repo.load()).movements).toHaveLength(0);
    t.repo.failWrites = false;
    expect((await t.post({ productId: 'ppf-glossy', type: 'incoming', quantity: toMilli(15), occurredAt: at(1) })).ok).toBe(true);
  });

  it('stale screen (another tab consumed stock) cannot push stock negative', async () => {
    const t = await setup();
    await t.post({ productId: 'tint-02', type: 'incoming', quantity: toMilli(10), occurredAt: at(1) });
    const staleView = t.data;
    // "Other tab" takes 8 m directly in storage.
    await postMovement(t.repo, staleView, { productId: 'tint-02', type: 'outgoing', quantity: toMilli(8), occurredAt: at(2), entry: { method: 'base' } }, NOW);
    // This screen still thinks 10 m are available.
    const r = await postMovement(t.repo, staleView, { productId: 'tint-02', type: 'outgoing', quantity: toMilli(5), occurredAt: at(3), entry: { method: 'base' } }, NOW);
    expect(r.result.ok).toBe(false);
    expect(r.refresh).toBe(true);
    expect(await t.stock('tint-02')).toBe(2_000);
  });

  it('posted movements cannot be overwritten: the repository has no edit/delete and inserts are insert-only', async () => {
    const t = await setup();
    const r = await t.post({ id: 'm-1', productId: 'ppf-glossy', type: 'incoming', quantity: toMilli(15), occurredAt: at(1) });
    expect(r.ok).toBe(true);
    const repoKeys = Object.keys(t.repo);
    expect(repoKeys.some((k) => /update.*movement|delete.*movement|edit/i.test(k))).toBe(false);
    // Same id with different content is treated as the already-posted movement, not as an update.
    const tampered: Movement = { ...(t.data.movements[0] as Movement), quantity: 999_000 };
    const out = await t.repo.postMovement(tampered, () => null);
    expect(out.status).toBe('duplicate');
    expect((await t.repo.load()).movements[0].quantity).toBe(15_000);
  });

  it('records saved before the status field existed are read as posted (no data rewrite)', async () => {
    const base = buildInitialCatalog(NOW);
    const legacy = { id: 'old', productId: 'ppf-glossy', type: 'incoming', quantity: 15000, entry: { method: 'base' }, occurredAt: at(1), recordedAt: at(1), wasteReason: null, reasonText: '', notes: '', correctsMovementId: null };
    const repo = createMemoryInventoryRepository({ ...base, movements: [legacy as unknown as Movement] });
    const loaded = await repo.load();
    expect(loaded.movements[0].status).toBe('posted');
    expect(loaded.movements[0].quantity).toBe(15000);
    // A legacy backup without status/balance fields still validates and restores.
    const file = JSON.parse(JSON.stringify(createBackup({ ...base, movements: [legacy as unknown as Movement] }, NOW)));
    const v = validateBackup(file);
    expect(v.ok && v.backup.data.movements[0].status).toBe('posted');
  });
});
