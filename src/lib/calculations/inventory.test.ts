import { describe, expect, it } from 'vitest';
import { buildInitialCatalog } from '../../features/inventory/data/catalog';
import { validateBackup, createBackup } from '../../features/inventory/data/backup';
import { prepareMovement, type MovementDraft } from '../../features/inventory/domain/operations';
import type { InventoryData } from '../../features/inventory/types';
import { buildLedger, computeBalances, formatStock } from './ledger';
import { formatMilli, formatRollStock, parseQuantity, toMilli } from './quantity';
import { buildInventoryReport } from './reports';

const NOW = new Date(2026, 11, 7, 12, 0).getTime();
const at = (day: number, hour = 10) => new Date(2026, 11, day, hour, 0).getTime();

/** Applies drafts through the same validation the app uses. */
function apply(data: InventoryData, draft: Omit<MovementDraft, 'entry'> & { entry?: MovementDraft['entry'] }) {
  const result = prepareMovement(data, { entry: { method: 'base' }, ...draft }, NOW);
  if (result.ok) data.movements.push(result.movement);
  return result;
}

function fresh(): InventoryData {
  return buildInitialCatalog(NOW - 100_000);
}

function display(data: InventoryData, productId: string) {
  const product = data.products.find((p) => p.id === productId)!;
  const unit = data.units.find((u) => u.id === product.unitId);
  const balance = computeBalances(data.movements).get(productId) ?? 0;
  return { balance, text: formatStock(product, unit, balance) };
}

describe('quantity parsing and formatting', () => {
  it('parses decimals exactly, including Arabic digits', () => {
    expect(parseQuantity('7.5')).toEqual({ ok: true, value: 7500 });
    expect(parseQuantity('٧٫٥')).toEqual({ ok: true, value: 7500 });
    expect(parseQuantity('0.1')).toEqual({ ok: true, value: 100 });
    expect(parseQuantity('1.2345').ok).toBe(false);
    expect(parseQuantity('-3').ok).toBe(false);
    expect(parseQuantity('0').ok).toBe(false);
    expect(parseQuantity('1.5', { allowFraction: false }).ok).toBe(false);
  });

  it('never accumulates floating point error', () => {
    let total = 0;
    for (let i = 0; i < 10; i += 1) total += toMilli(0.1);
    expect(formatMilli(total)).toBe('1');
    expect(formatMilli(toMilli(0.1) + toMilli(0.2))).toBe('0.3');
  });

  it('formats roll stock as complete rolls + remainder', () => {
    expect(formatRollStock(22500, 15000, 'م')).toBe('لفة كاملة + 7.5 م');
    expect(formatRollStock(30000, 15000, 'م')).toBe('لفتان كاملتان');
    expect(formatRollStock(65000, 30000, 'م')).toBe('لفتان كاملتان + 5 م');
    expect(formatRollStock(7500, 15000, 'م')).toBe('7.5 م');
    expect(formatRollStock(0, 15000, 'م')).toBe('0 م');
    expect(formatRollStock(150000, 15000, 'م')).toBe('10 لفات كاملة');
  });
});

describe('QA scenarios (business logic)', () => {
  it('Scenario 1 — PPF Glossy: 15 + 7.5 = 22.5 m = 1 roll + 7.5 m', () => {
    const data = fresh();
    expect(apply(data, { productId: 'ppf-glossy', type: 'incoming', quantity: toMilli(15), occurredAt: at(1) }).ok).toBe(true);
    expect(apply(data, { productId: 'ppf-glossy', type: 'incoming', quantity: toMilli(7.5), occurredAt: at(2) }).ok).toBe(true);
    expect(display(data, 'ppf-glossy')).toEqual({ balance: 22500, text: 'لفة كاملة + 7.5 م' });
  });

  it('Scenario 2 — PPF Colored: 22 + 20 = 42 m, never shown as rolls', () => {
    const data = fresh();
    apply(data, { productId: 'ppf-colored', type: 'incoming', quantity: toMilli(22), occurredAt: at(1) });
    apply(data, { productId: 'ppf-colored', type: 'incoming', quantity: toMilli(20), occurredAt: at(2) });
    expect(display(data, 'ppf-colored')).toEqual({ balance: 42000, text: '42 م' });
  });

  it('Scenario 3 — Tint 01: 60 − 5 = 55 m = 1 roll + 25 m', () => {
    const data = fresh();
    apply(data, { productId: 'tint-01', type: 'incoming', quantity: toMilli(60), occurredAt: at(1) });
    expect(apply(data, { productId: 'tint-01', type: 'outgoing', quantity: toMilli(5), occurredAt: at(2) }).ok).toBe(true);
    expect(display(data, 'tint-01')).toEqual({ balance: 55000, text: 'لفة كاملة + 25 م' });
  });

  it('Scenario 4 — Waste reduces stock and is reported separately from outgoing', () => {
    const data = fresh();
    apply(data, { productId: 'ppf-matte', type: 'incoming', quantity: toMilli(30), occurredAt: at(1) });
    apply(data, { productId: 'ppf-matte', type: 'outgoing', quantity: toMilli(3), occurredAt: at(2) });
    const w = apply(data, {
      productId: 'ppf-matte',
      type: 'waste',
      quantity: toMilli(2),
      occurredAt: at(3),
      wasteReason: 'wrong_cut',
    });
    expect(w.ok).toBe(true);
    expect(display(data, 'ppf-matte').balance).toBe(25000);
    const report = buildInventoryReport(data.products, data.movements, { from: at(1, 0), to: at(4, 0) });
    const row = report.rows.find((r) => r.product.id === 'ppf-matte')!;
    expect(row.outgoing).toBe(3000);
    expect(row.waste).toBe(2000);
    expect(report.wasteReasons[0].reason).toBe('wrong_cut');
  });

  it('waste "other" requires a description; waste requires a reason', () => {
    const data = fresh();
    apply(data, { productId: 'ppf-matte', type: 'incoming', quantity: toMilli(10), occurredAt: at(1) });
    expect(apply(data, { productId: 'ppf-matte', type: 'waste', quantity: 1000, occurredAt: at(2) }).ok).toBe(false);
    expect(
      apply(data, { productId: 'ppf-matte', type: 'waste', quantity: 1000, occurredAt: at(2), wasteReason: 'other' }).ok,
    ).toBe(false);
    expect(
      apply(data, {
        productId: 'ppf-matte',
        type: 'waste',
        quantity: 1000,
        occurredAt: at(2),
        wasteReason: 'other',
        reasonText: 'سقطت اللفة',
      }).ok,
    ).toBe(true);
  });

  it('Scenario 5 — outgoing more than the balance is rejected with the available amount', () => {
    const data = fresh();
    apply(data, { productId: 'ppf-glossy', type: 'incoming', quantity: toMilli(9), occurredAt: at(1) });
    const r = apply(data, { productId: 'ppf-glossy', type: 'outgoing', quantity: toMilli(12), occurredAt: at(2) });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('9 م');
    expect(display(data, 'ppf-glossy').balance).toBe(9000);
  });

  it('back-dated outgoing that would break later history is rejected', () => {
    const data = fresh();
    apply(data, { productId: 'tint-02', type: 'incoming', quantity: toMilli(30), occurredAt: at(1) });
    apply(data, { productId: 'tint-02', type: 'outgoing', quantity: toMilli(25), occurredAt: at(5) });
    // On day 3 there are 30 m, but taking 10 m then would make day 5 negative.
    const r = apply(data, { productId: 'tint-02', type: 'outgoing', quantity: toMilli(10), occurredAt: at(3) });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('5 م');
  });

  it('rejects future dates and fractions on whole units', () => {
    const data = fresh();
    expect(apply(data, { productId: 'polish', type: 'incoming', quantity: 1500, occurredAt: at(1) }).ok).toBe(false);
    expect(apply(data, { productId: 'polish', type: 'incoming', quantity: 2000, occurredAt: NOW + 86_400_000 }).ok).toBe(false);
    expect(apply(data, { productId: 'alcohol', type: 'incoming', quantity: 500, occurredAt: at(1) }).ok).toBe(true);
  });

  it('Scenario 6 — daily report: opening, movements and closing for a day', () => {
    const data = fresh();
    apply(data, { productId: 'tint-01', type: 'incoming', quantity: toMilli(60), occurredAt: at(5, 9) });
    apply(data, { productId: 'tint-01', type: 'incoming', quantity: toMilli(30), occurredAt: at(6, 9) });
    apply(data, { productId: 'tint-01', type: 'outgoing', quantity: toMilli(5), occurredAt: at(6, 11) });
    apply(data, { productId: 'tint-01', type: 'waste', quantity: toMilli(1.5), occurredAt: at(6, 12), wasteReason: 'material_damage' });
    apply(data, { productId: 'tint-01', type: 'outgoing', quantity: toMilli(4), occurredAt: at(7, 9) });
    const report = buildInventoryReport(data.products, data.movements, { from: at(6, 0), to: at(7, 0) });
    const row = report.rows.find((r) => r.product.id === 'tint-01')!;
    expect(row).toMatchObject({ opening: 60000, incoming: 30000, outgoing: 5000, waste: 1500, adjustments: 0, closing: 83500 });
    expect(report.movements).toHaveLength(3);
    // Units are totalled separately — meters never mixed with liters.
    expect(report.unitTotals.find((t) => t.unitId === 'meter')?.incoming).toBe(30000);
    expect(report.unitTotals.find((t) => t.unitId === 'liter')?.incoming).toBe(0);
  });

  it('ledger keeps before/after balances in chronological order', () => {
    const data = fresh();
    apply(data, { productId: 'ppf-glossy', type: 'incoming', quantity: toMilli(15), occurredAt: at(2) });
    apply(data, { productId: 'ppf-glossy', type: 'incoming', quantity: toMilli(15), occurredAt: at(1) });
    const ledger = buildLedger(data.movements.filter((m) => m.productId === 'ppf-glossy'));
    expect(ledger.map((e) => [e.before, e.after])).toEqual([
      [0, 15000],
      [15000, 30000],
    ]);
  });

  it('adjustments require a reason and cannot make stock negative', () => {
    const data = fresh();
    apply(data, { productId: 'alcohol', type: 'incoming', quantity: toMilli(5), occurredAt: at(1) });
    expect(apply(data, { productId: 'alcohol', type: 'adjustment', quantity: -1000, occurredAt: at(2) }).ok).toBe(false);
    expect(
      apply(data, { productId: 'alcohol', type: 'adjustment', quantity: -6000, occurredAt: at(2), reasonText: 'جرد فعلي' }).ok,
    ).toBe(false);
    expect(
      apply(data, { productId: 'alcohol', type: 'adjustment', quantity: -1000, occurredAt: at(2), reasonText: 'جرد فعلي' }).ok,
    ).toBe(true);
    expect(display(data, 'alcohol').balance).toBe(4000);
  });

  it('the same form id is never saved twice', () => {
    const data = fresh();
    const draft = { id: 'form-1', productId: 'ppf-glossy', type: 'incoming' as const, quantity: 1000, occurredAt: at(1) };
    expect(apply(data, draft).ok).toBe(true);
    expect(apply(data, draft).ok).toBe(false);
    expect(data.movements).toHaveLength(1);
  });
});

describe('backup', () => {
  it('round-trips and rejects broken files', () => {
    const data = fresh();
    apply(data, { productId: 'ppf-glossy', type: 'incoming', quantity: toMilli(15), occurredAt: at(1) });
    const backup = JSON.parse(JSON.stringify(createBackup(data, NOW)));
    const v = validateBackup(backup);
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.backup.data.movements).toHaveLength(1);

    expect(validateBackup({ app: 'other' }).ok).toBe(false);
    const broken = JSON.parse(JSON.stringify(backup));
    broken.data.movements[0].type = 'outgoing';
    expect(validateBackup(broken).ok).toBe(false);
  });
});
