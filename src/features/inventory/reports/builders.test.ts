import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { toMilli } from '../../../lib/calculations/quantity';
import { buildXlsx } from '../../../lib/export/xlsx';
import { buildInitialCatalog } from '../data/catalog';
import { prepareMovement, type MovementDraft } from '../domain/operations';
import type { InventoryData } from '../types';
import { buildLowStockReport, buildMovementsReport, buildStockReport, buildSummaryReport, buildWasteReport, type ReportFilters } from './builders';
import { reportToSheets } from './exportXlsx';

const NOW = new Date(2026, 11, 7, 18, 0).getTime();
const at = (day: number, hour = 10) => new Date(2026, 11, day, hour, 0).getTime();

function fixture() {
  const data: InventoryData = buildInitialCatalog(NOW - 1e7);
  const add = (d: Omit<MovementDraft, 'entry'>) => {
    const r = prepareMovement(data, { entry: { method: 'base' }, ...d }, NOW);
    if (!r.ok) throw new Error(r.error);
    data.movements.push(r.movement);
  };
  // Before the period
  add({ productId: 'ppf-glossy', type: 'incoming', quantity: toMilli(30), occurredAt: at(1) });
  add({ productId: 'alcohol', type: 'incoming', quantity: toMilli(10), occurredAt: at(1) });
  // Inside the period (Dec 5–7)
  add({ productId: 'ppf-glossy', type: 'outgoing', quantity: toMilli(7.5), occurredAt: at(5) });
  add({ productId: 'ppf-glossy', type: 'waste', quantity: toMilli(1.25), occurredAt: at(6), wasteReason: 'wrong_cut' });
  add({ productId: 'ppf-colored', type: 'incoming', quantity: toMilli(22), occurredAt: at(6) });
  add({ productId: 'alcohol', type: 'outgoing', quantity: toMilli(0.5), occurredAt: at(6) });
  add({ productId: 'alcohol', type: 'waste', quantity: toMilli(0.25), occurredAt: at(7), wasteReason: 'other', reasonText: 'انسكاب' });
  data.products = data.products.map((p) => (p.id === 'ppf-glossy' ? { ...p, minStock: toMilli(25) } : p));
  const ctx = {
    data,
    unitsById: new Map(data.units.map((u) => [u.id, u])),
    categoriesById: new Map(data.categories.map((c) => [c.id, c])),
    now: NOW,
  };
  return { data, ctx };
}

const filters = (over: Partial<ReportFilters> = {}): ReportFilters => ({
  from: at(5, 0),
  to: at(8, 0),
  categoryId: null,
  productId: null,
  type: null,
  search: '',
  sort: 'newest',
  ...over,
});

describe('period summary', () => {
  it('opening + in − out − waste ± adj = closing, per product and per unit', () => {
    const { ctx } = fixture();
    const model = buildSummaryReport(ctx, filters());
    const table = model.tables[0];
    for (const row of table.rows) {
      const [opening, inc, out, waste, adj, closing] = [3, 4, 5, 6, 7, 8].map((i) => row[i].num ?? 0);
      expect(Math.round((opening + inc - out - waste + adj) * 1000)).toBe(Math.round(closing * 1000));
    }
    const glossy = table.rows.find((r) => r[0].text === 'PPF لامع')!;
    expect(glossy.map((c) => c.num).slice(3, 9)).toEqual([30, 0, 7.5, 1.25, 0, 21.25]);
    // Meters and liters are totalled in separate rows, never together.
    expect(table.footer).toHaveLength(2);
    const meterTotal = table.footer!.find((r) => r[0].text.includes('متر'))!;
    expect(meterTotal[8].num).toBe(21.25 + 22);
  });

  it('category filter limits the products', () => {
    const { ctx } = fixture();
    const model = buildSummaryReport(ctx, filters({ categoryId: 'cat-care' }));
    expect(model.tables[0].rows.map((r) => r[0].text)).toEqual(['كحول']);
  });
});

describe('movement report', () => {
  it('filters by type and keeps before/after balances', () => {
    const { ctx } = fixture();
    const model = buildMovementsReport(ctx, filters({ type: 'waste', sort: 'oldest' }));
    const rows = model.tables[0].rows;
    expect(rows).toHaveLength(2);
    expect(rows[0][2].text).toBe('PPF لامع');
    expect(rows[0][4].num).toBe(-1.25);
    expect(rows[0][6].num).toBe(22.5);
    expect(rows[0][7].num).toBe(21.25);
    expect(rows[1][8].text).toBe('أخرى: انسكاب');
  });
});

describe('stock report', () => {
  it('shows rolls only for fixed roll lengths and never invents a colored roll', () => {
    const { ctx } = fixture();
    const rows = buildStockReport(ctx, filters()).tables[0].rows;
    const glossy = rows.find((r) => r[0].text === 'PPF لامع')!;
    expect(glossy[4].num).toBe(1);
    expect(glossy[5].num).toBe(6.25);
    const colored = rows.find((r) => r[0].text === 'PPF ألوان')!;
    expect(colored[2].num).toBe(22);
    expect(colored[4].text).toBe('—');
    expect(colored[5].text).toBe('—');
  });
});

describe('low-stock report', () => {
  it('uses only configured minimums', () => {
    const { ctx } = fixture();
    const rows = buildLowStockReport(ctx, filters()).tables[0].rows;
    const glossy = rows.find((r) => r[0].text === 'PPF لامع')!;
    expect(glossy[5].text).toBe('تحت الحد الأدنى');
    const alcohol = rows.find((r) => r[0].text === 'كحول')!;
    expect(alcohol[3].text).toBe('الحد الأدنى غير محدد');
    expect(rows[0][0].text).toBe('PPF لامع'); // most urgent first
  });
});

describe('waste report', () => {
  it('separates waste from outgoing and groups by product and reason per unit', () => {
    const { ctx } = fixture();
    const model = buildWasteReport(ctx, filters());
    const [byProduct, byReason, detail] = model.tables;
    expect(byProduct.rows.map((r) => [r[0].text, r[3].num])).toEqual([
      ['PPF لامع', 1.25],
      ['كحول', 0.25],
    ]);
    expect(byReason.rows.map((r) => r[0].text)).toEqual(['قص خاطئ', 'أخرى']);
    expect(detail.rows).toHaveLength(2);
    // 1.25 / (7.5 + 1.25) = 14.3 %
    expect(model.highlights[2].value).toContain('14.3%');
  });
});

describe('xlsx from report model', () => {
  it('keeps numbers numeric and dates as dates, with period and filters on top', () => {
    const { ctx } = fixture();
    const model = buildMovementsReport(ctx, filters({ sort: 'oldest' }));
    const sheets = reportToSheets(model);
    const s = sheets[0];
    expect(s.rows[0][0]).toBe('تقرير حركة المخزون');
    expect(s.rows[1][0]).toBe('الفترة');
    const header = s.rows[s.headerRow!];
    expect(header[0]).toBe('التاريخ');
    const first = s.rows[s.headerRow! + 1];
    expect(typeof first[0]).toBe('object');
    expect(typeof first[4]).toBe('number');
    if (process.env.XLSX_REPORT_OUT) {
      const summary = reportToSheets(buildSummaryReport(ctx, filters()));
      writeFileSync(process.env.XLSX_REPORT_OUT, buildXlsx([...sheets, ...summary]));
    }
  });
});
