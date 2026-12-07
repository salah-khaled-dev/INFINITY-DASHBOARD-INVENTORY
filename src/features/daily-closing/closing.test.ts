import { describe, expect, it } from 'vitest';
import { calculateClosing, emptyRow, upgradeDraft, type ClosingRow } from './closing';

const row = (id: string, amount: string, method: ClosingRow['method'], paid: string): ClosingRow => ({
  ...emptyRow(id),
  invoiceNo: id,
  amount,
  method,
  paid,
});

describe('daily closing calculations (Scenario 8)', () => {
  it('totals, outstanding and per-method breakdown', () => {
    const t = calculateClosing([
      row('1001', '1150', 'cash', '1150'),
      row('1002', '4600.50', 'card', '4600.50'),
      row('1003', '2300', 'transfer', '2300'),
      row('1004', '3450', 'credit', '1000'),
      row('1005', '2000', 'tabby', '2000'),
      row('1006', '1500', 'tamara', '1500'),
      emptyRow('blank'),
    ]);
    expect(t.invoiceCount).toBe(6);
    expect(t.totalSales).toBe(1150_00 + 4600_50 + 2300_00 + 3450_00 + 2000_00 + 1500_00);
    expect(t.totalCollected).toBe(1150_00 + 4600_50 + 2300_00 + 1000_00 + 2000_00 + 1500_00);
    expect(t.outstanding).toBe(2450_00);
    expect(t.outstanding).toBe(t.totalSales - t.totalCollected);
    const byMethod = Object.fromEntries(t.breakdown.map((b) => [b.method, b]));
    expect(byMethod.cash).toMatchObject({ count: 1, paid: 1150_00 });
    expect(byMethod.card).toMatchObject({ count: 1, paid: 4600_50 });
    expect(byMethod.transfer).toMatchObject({ count: 1, paid: 2300_00 });
    expect(byMethod.credit).toMatchObject({ count: 1, invoiced: 3450_00, paid: 1000_00 });
    expect(byMethod.tabby).toMatchObject({ count: 1, paid: 2000_00 });
    expect(byMethod.tamara).toMatchObject({ count: 1, paid: 1500_00 });
    // The breakdown reconciles with the total collected.
    expect(t.breakdown.reduce((s, b) => s + b.paid, 0)).toBe(t.totalCollected);
    expect(t.breakdown.reduce((s, b) => s + b.count, 0)).toBe(t.invoiceCount);
  });

  it('flags paid greater than the invoice and invalid numbers', () => {
    const t = calculateClosing([row('1', '100', 'cash', '150'), row('2', 'abc', 'cash', '')]);
    expect(t.hasErrors).toBe(true);
    expect(t.rows[0].errors.paid).toBeTruthy();
    expect(t.rows[1].errors.amount).toBeTruthy();
  });

  it('upgrading an old draft resets only the blank print lines', () => {
    const old = { id: 'current' as const, date: '2026-12-05', managerName: 'م', blankRows: 6, rows: [row('1', '100', 'cash', '100')], updatedAt: 1 };
    const up = upgradeDraft(old);
    expect(up.blankRows).toBe(0);
    expect(up.rows).toEqual(old.rows);
    expect(up.managerName).toBe('م');
    expect(upgradeDraft({ ...up, blankRows: 10 }).blankRows).toBe(10); // explicit choice is kept afterwards
  });

  it('removing a row updates totals', () => {
    const rows = [row('1', '100', 'cash', '100'), row('2', '200', 'card', '200')];
    expect(calculateClosing(rows).totalSales).toBe(300_00);
    expect(calculateClosing(rows.slice(1)).totalSales).toBe(200_00);
  });
});
