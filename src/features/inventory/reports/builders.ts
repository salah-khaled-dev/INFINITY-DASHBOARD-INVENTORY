import { buildLedgerIndex, compareChronological, computeBalances, signedDelta } from '../../../lib/calculations/ledger';
import { formatMilli, rollBreakdown, type Milli } from '../../../lib/calculations/quantity';
import { buildInventoryReport } from '../../../lib/calculations/reports';
import { fullDate, longDate, stampNow, toDateKey, weekdayName } from '../../../lib/dates';
import { describeEntry } from '../domain/entry';
import {
  MOVEMENT_LABELS,
  WASTE_REASON_LABELS,
  type Category,
  type InventoryData,
  type Movement,
  type MovementType,
  type Product,
  type Unit,
  type WasteReason,
} from '../types';
import { badge, count, dateCell, empty, qty, signedQty, text, timeCell, type CellTone, type ReportCell, type ReportModel } from './model';

export interface ReportFilters {
  /** Inclusive local-midnight start. */
  from: number;
  /** Exclusive end. */
  to: number;
  categoryId: string | null;
  productId: string | null;
  type: MovementType | null;
  search: string;
  sort: 'newest' | 'oldest' | 'product' | 'quantity';
}

export interface ReportContext {
  data: InventoryData;
  unitsById: Map<string, Unit>;
  categoriesById: Map<string, Category>;
  now?: number;
}

const TYPE_TONE: Record<MovementType, CellTone> = {
  opening: 'brand',
  incoming: 'in',
  outgoing: 'out',
  waste: 'waste',
  adjustment: 'adj',
};

/* --------------------------------- Helpers -------------------------------- */

/** 1 صنف، صنفان، 3–10 أصناف، 11+ صنفًا */
export function itemsLabel(n: number): string {
  if (n === 1) return 'صنف واحد';
  if (n === 2) return 'صنفان';
  if (n >= 3 && n <= 10) return `${n} أصناف`;
  return `${n.toLocaleString('en-US')} صنفًا`;
}

export function periodLabel(from: number, to: number): string {
  const last = to - 1;
  if (toDateKey(from) === toDateKey(last)) return fullDate(from);
  return `من ${weekdayName(from)} ${longDate(from)} إلى ${weekdayName(last)} ${longDate(last)}`;
}

function normalize(s: string): string {
  return s.toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').trim();
}

function scopeProducts(ctx: ReportContext, f: Pick<ReportFilters, 'categoryId' | 'productId' | 'search'>, includeSearch = true): Product[] {
  const q = includeSearch ? normalize(f.search) : '';
  const order = (p: Product) => ctx.categoriesById.get(p.categoryId)?.order ?? 99;
  return ctx.data.products
    .filter((p) => (!f.categoryId || p.categoryId === f.categoryId) && (!f.productId || p.id === f.productId))
    .filter((p) => !q || normalize(p.name).includes(q))
    .sort((a, b) => order(a) - order(b) || a.createdAt - b.createdAt);
}

function filterList(ctx: ReportContext, f: Partial<ReportFilters>, withPeriod: boolean): Array<{ label: string; value: string }> {
  const list: Array<{ label: string; value: string }> = [];
  if (withPeriod && f.from !== undefined && f.to !== undefined) list.push({ label: 'الفترة', value: periodLabel(f.from, f.to) });
  list.push({ label: 'الفئة', value: f.categoryId ? (ctx.categoriesById.get(f.categoryId)?.name ?? '—') : 'كل الفئات' });
  list.push({ label: 'الصنف', value: f.productId ? (ctx.data.products.find((p) => p.id === f.productId)?.name ?? '—') : 'كل الأصناف' });
  if (f.type !== undefined) list.push({ label: 'نوع الحركة', value: f.type ? MOVEMENT_LABELS[f.type] : 'كل الأنواع' });
  if (f.search) list.push({ label: 'بحث', value: f.search });
  return list;
}

/** "12.5 م، 3 عبوة" — per unit, never summed across units. */
function perUnitText(totals: Map<string, Milli>, unitsById: Map<string, Unit>): string {
  const parts = [...totals.entries()].filter(([, q]) => q !== 0).map(([u, q]) => `${formatMilli(q)} ${unitsById.get(u)?.symbol ?? ''}`);
  return parts.length ? parts.join('، ') : '—';
}

function addTo(map: Map<string, Milli>, key: string, value: Milli) {
  map.set(key, (map.get(key) ?? 0) + value);
}

function wasteReasonText(m: Movement): string {
  if (!m.wasteReason) return '';
  return m.wasteReason === 'other' && m.reasonText ? `أخرى: ${m.reasonText}` : WASTE_REASON_LABELS[m.wasteReason];
}

/* -------------------------- 1. Period summary ----------------------------- */

export function buildSummaryReport(ctx: ReportContext, f: ReportFilters): ReportModel {
  const products = scopeProducts(ctx, f);
  const report = buildInventoryReport(products, ctx.data.movements, { from: f.from, to: f.to });
  const rows = report.rows.filter((r) => r.movementCount > 0 || r.opening !== 0 || r.closing !== 0);

  const inByUnit = new Map<string, Milli>();
  const outByUnit = new Map<string, Milli>();
  const wasteByUnit = new Map<string, Milli>();
  for (const r of rows) {
    addTo(inByUnit, r.product.unitId, r.incoming);
    addTo(outByUnit, r.product.unitId, r.outgoing);
    addTo(wasteByUnit, r.product.unitId, r.waste);
  }
  const movementCount = rows.reduce((s, r) => s + r.movementCount, 0);

  // Totals per unit (meters with meters, liters with liters).
  const unitIds = [...new Set(rows.map((r) => r.product.unitId))];
  const footer = unitIds.map((unitId) => {
    const list = rows.filter((r) => r.product.unitId === unitId);
    const sum = (k: 'opening' | 'incoming' | 'outgoing' | 'waste' | 'adjustments' | 'closing') => list.reduce((s, r) => s + r[k], 0);
    const unit = ctx.unitsById.get(unitId);
    return [
      text(`الإجمالي — ${unit?.name ?? ''}`, 'strong'),
      text(itemsLabel(list.length)),
      text(unit?.symbol ?? ''),
      qty(sum('opening'), 'strong'),
      qty(sum('incoming'), 'in'),
      qty(sum('outgoing'), 'out'),
      qty(sum('waste'), 'waste'),
      signedQty(sum('adjustments'), 'adj'),
      qty(sum('closing'), 'strong'),
      empty(),
    ];
  });

  return {
    kind: 'summary',
    title: 'ملخص حركة المخزون',
    periodLabel: periodLabel(f.from, f.to),
    filters: filterList(ctx, { ...f, type: undefined }, true),
    orientation: 'landscape',
    fileStem: `inventory-summary-${toDateKey(f.from)}_${toDateKey(f.to - 1)}`,
    highlights: [
      { label: 'حركات الفترة', value: movementCount.toLocaleString('en-US'), hint: `${itemsLabel(rows.filter((r) => r.movementCount > 0).length)} عليها حركة` },
      { label: 'إجمالي الوارد', value: perUnitText(inByUnit, ctx.unitsById), tone: 'in' },
      { label: 'إجمالي الخارج', value: perUnitText(outByUnit, ctx.unitsById), tone: 'out' },
      { label: 'إجمالي الهالك', value: perUnitText(wasteByUnit, ctx.unitsById), tone: 'waste' },
    ],
    tables: [
      {
        id: 'summary',
        title: 'الأصناف خلال الفترة',
        description: 'رصيد أول المدة + الوارد − الخارج − الهالك ± التسويات = رصيد آخر المدة',
        columns: [
          { label: 'الصنف', width: 2.2 },
          { label: 'الفئة', width: 1.8, secondary: true },
          { label: 'الوحدة', width: 0.8 },
          { label: 'رصيد أول المدة', numeric: true, width: 1.2 },
          { label: 'الوارد', numeric: true, width: 1 },
          { label: 'الخارج', numeric: true, width: 1 },
          { label: 'الهالك', numeric: true, width: 1 },
          { label: 'التسويات', numeric: true, width: 1, secondary: true },
          { label: 'رصيد آخر المدة', numeric: true, width: 1.2 },
          { label: 'آخر المدة باللفات', width: 1.8, secondary: true },
        ],
        rows: rows.map((r) => {
          const unit = ctx.unitsById.get(r.product.unitId);
          const rolls =
            r.product.rollMode === 'fixed' && r.product.rollLength && r.closing > 0 ? rollsText(r.closing, r.product.rollLength, unit) : '';
          return [
            text(r.product.name, 'strong'),
            text(ctx.categoriesById.get(r.product.categoryId)?.name ?? ''),
            text(unit?.symbol ?? ''),
            qty(r.opening),
            r.incoming ? qty(r.incoming, 'in') : qty(0, 'muted'),
            r.outgoing ? qty(r.outgoing, 'out') : qty(0, 'muted'),
            r.waste ? qty(r.waste, 'waste') : qty(0, 'muted'),
            r.adjustments ? signedQty(r.adjustments, 'adj') : qty(0, 'muted'),
            qty(r.closing, 'strong'),
            text(rolls),
          ];
        }),
        footer,
        emptyText: 'لا توجد أرصدة أو حركات لهذه الفترة والفلاتر.',
      },
    ],
  };
}

function rollsText(total: Milli, rollLength: Milli, unit: Unit | undefined): string {
  const { fullRolls, remainder } = rollBreakdown(total, rollLength);
  const parts: string[] = [];
  if (fullRolls) parts.push(`${fullRolls} لفة`);
  if (remainder) parts.push(`${formatMilli(remainder)} ${unit?.symbol ?? ''}`);
  return parts.join(' + ');
}

/* -------------------------- 2. Movement report ---------------------------- */

export function buildMovementsReport(ctx: ReportContext, f: ReportFilters): ReportModel {
  const products = scopeProducts(ctx, f, false);
  const ids = new Set(products.map((p) => p.id));
  const byId = new Map(ctx.data.products.map((p) => [p.id, p]));
  const ledger = buildLedgerIndex(ctx.data.movements);
  const q = normalize(f.search);

  let list = ctx.data.movements.filter(
    (m) =>
      ids.has(m.productId) &&
      m.occurredAt >= f.from &&
      m.occurredAt < f.to &&
      (!f.type || m.type === f.type) &&
      (!q || normalize(`${byId.get(m.productId)?.name ?? ''} ${m.notes} ${m.reasonText}`).includes(q)),
  );
  list = [...list].sort((a, b) => {
    switch (f.sort) {
      case 'oldest':
        return compareChronological(a, b);
      case 'product':
        return (byId.get(a.productId)?.name ?? '').localeCompare(byId.get(b.productId)?.name ?? '', 'ar') || compareChronological(a, b);
      case 'quantity':
        return Math.abs(b.quantity) - Math.abs(a.quantity);
      default:
        return compareChronological(b, a);
    }
  });

  const byType = new Map<MovementType, Map<string, Milli>>();
  for (const m of list) {
    const unitId = byId.get(m.productId)?.unitId ?? '';
    const map = byType.get(m.type) ?? new Map<string, Milli>();
    addTo(map, unitId, m.type === 'adjustment' ? m.quantity : Math.abs(m.quantity));
    byType.set(m.type, map);
  }
  const countOf = (t: MovementType) => list.filter((m) => m.type === t).length;

  return {
    kind: 'movements',
    title: 'تقرير حركة المخزون',
    periodLabel: periodLabel(f.from, f.to),
    filters: filterList(ctx, f, true),
    orientation: 'landscape',
    fileStem: `inventory-movements-${toDateKey(f.from)}_${toDateKey(f.to - 1)}`,
    highlights: [
      { label: 'عدد الحركات', value: list.length.toLocaleString('en-US') },
      { label: `وارد (${countOf('incoming')})`, value: perUnitText(byType.get('incoming') ?? new Map(), ctx.unitsById), tone: 'in' },
      { label: `خارج (${countOf('outgoing')})`, value: perUnitText(byType.get('outgoing') ?? new Map(), ctx.unitsById), tone: 'out' },
      { label: `هالك (${countOf('waste')})`, value: perUnitText(byType.get('waste') ?? new Map(), ctx.unitsById), tone: 'waste' },
    ],
    tables: [
      {
        id: 'movements',
        title: 'سجل الحركات',
        columns: [
          { label: 'التاريخ', width: 1.1 },
          { label: 'الوقت', width: 0.8 },
          { label: 'الصنف', width: 1.8 },
          { label: 'نوع الحركة', width: 1 },
          { label: 'الكمية', numeric: true, width: 0.9 },
          { label: 'الوحدة', width: 0.7 },
          { label: 'الرصيد قبل', numeric: true, width: 0.9, secondary: true },
          { label: 'الرصيد بعد', numeric: true, width: 0.9 },
          { label: 'سبب الهالك', width: 1.3, secondary: true },
          { label: 'الملاحظات', width: 2.2, secondary: true },
        ],
        rows: list.map((m) => {
          const p = byId.get(m.productId);
          const unit = p ? ctx.unitsById.get(p.unitId) : undefined;
          const entry = ledger.get(m.id);
          const how = describeEntry(m.entry, unit);
          const notes = [m.type === 'adjustment' ? m.reasonText : '', m.notes, how ?? ''].filter(Boolean).join(' — ');
          return [
            dateCell(m.occurredAt),
            timeCell(m.occurredAt),
            text(p?.name ?? 'صنف محذوف', 'strong'),
            badge(MOVEMENT_LABELS[m.type], TYPE_TONE[m.type]),
            signedQty(signedDelta(m), TYPE_TONE[m.type]),
            text(unit?.symbol ?? ''),
            entry ? qty(entry.before) : empty(),
            entry ? qty(entry.after, 'strong') : empty(),
            text(wasteReasonText(m), 'waste'),
            text(notes),
          ];
        }),
        emptyText: 'لا توجد حركات تطابق الفترة والفلاتر المختارة.',
      },
    ],
  };
}

/* ---------------------------- 3. Stock report ----------------------------- */

function stockStatus(p: Product, balance: Milli): { label: string; tone: CellTone; rank: number } {
  if (p.minStock <= 0) return balance <= 0 ? { label: 'لا يوجد رصيد', tone: 'muted', rank: 3 } : { label: 'الحد الأدنى غير محدد', tone: 'muted', rank: 4 };
  if (balance <= 0) return { label: 'نفد', tone: 'waste', rank: 0 };
  if (balance <= p.minStock) return { label: 'تحت الحد الأدنى', tone: 'adj', rank: 1 };
  return { label: 'ضمن الحد', tone: 'in', rank: 2 };
}

export function buildStockReport(ctx: ReportContext, f: Pick<ReportFilters, 'categoryId' | 'productId' | 'search'>): ReportModel {
  const now = ctx.now ?? Date.now();
  const balances = computeBalances(ctx.data.movements);
  const products = scopeProducts(ctx, f).filter((p) => p.active || (balances.get(p.id) ?? 0) !== 0);
  const totals = new Map<string, { total: Milli; n: number }>();
  for (const p of products) {
    const t = totals.get(p.unitId) ?? { total: 0, n: 0 };
    t.total += balances.get(p.id) ?? 0;
    t.n += 1;
    totals.set(p.unitId, t);
  }
  const statuses = products.map((p) => stockStatus(p, balances.get(p.id) ?? 0));

  return {
    kind: 'stock',
    title: 'تقرير أرصدة الأصناف',
    periodLabel: `الأرصدة الحالية حتى ${fullDate(now)}`,
    filters: filterList(ctx, f, false),
    orientation: 'portrait',
    fileStem: `inventory-stock-${toDateKey(now)}`,
    highlights: [
      { label: 'الأصناف', value: String(products.length) },
      ...[...totals.entries()].map(([u, t]) => ({ label: `الإجمالي بالـ${ctx.unitsById.get(u)?.name ?? ''}`, value: `${formatMilli(t.total)} ${ctx.unitsById.get(u)?.symbol ?? ''}`, hint: itemsLabel(t.n) })),
    ],
    tables: [
      {
        id: 'stock',
        title: 'الأرصدة',
        description: 'اللفات تظهر فقط للأصناف ذات طول اللفة الثابت',
        columns: [
          { label: 'الصنف', width: 2 },
          { label: 'الفئة', width: 1.7, secondary: true },
          { label: 'الرصيد الحالي', numeric: true, width: 1.1 },
          { label: 'الوحدة', width: 0.7 },
          { label: 'لفات كاملة', numeric: true, width: 0.9 },
          { label: 'المتبقي بالمتر', numeric: true, width: 1 },
          { label: 'الحد الأدنى', numeric: true, width: 1, secondary: true },
          { label: 'حالة المخزون', width: 1.4 },
        ],
        rows: products.map((p, i) => {
          const balance = balances.get(p.id) ?? 0;
          const unit = ctx.unitsById.get(p.unitId);
          const fixed = p.rollMode === 'fixed' && p.rollLength;
          const rb = fixed && balance > 0 ? rollBreakdown(balance, p.rollLength!) : null;
          return [
            text(p.name + (p.active ? '' : ' (موقوف)'), 'strong'),
            text(ctx.categoriesById.get(p.categoryId)?.name ?? ''),
            qty(balance, 'strong'),
            text(unit?.symbol ?? ''),
            fixed ? count(rb?.fullRolls ?? 0) : empty(),
            fixed ? qty(rb?.remainder ?? 0) : empty(),
            p.minStock > 0 ? qty(p.minStock) : text('غير محدد', 'muted'),
            badge(statuses[i].label, statuses[i].tone),
          ];
        }),
        footer: [...totals.entries()].map(([u, t]) => [
          text(`الإجمالي — ${ctx.unitsById.get(u)?.name ?? ''}`, 'strong'),
          text(itemsLabel(t.n)),
          qty(t.total, 'strong'),
          text(ctx.unitsById.get(u)?.symbol ?? ''),
          empty(),
          empty(),
          empty(),
          empty(),
        ]),
        emptyText: 'لا توجد أصناف مطابقة.',
      },
    ],
  };
}

/* ---------------------------- 4. Waste report ----------------------------- */

const REASONS: WasteReason[] = ['wrong_cut', 'material_damage', 'material_defect', 'other'];

export function buildWasteReport(ctx: ReportContext, f: ReportFilters): ReportModel {
  const products = scopeProducts(ctx, f, false);
  const ids = new Set(products.map((p) => p.id));
  const byId = new Map(ctx.data.products.map((p) => [p.id, p]));
  const q = normalize(f.search);
  const inPeriod = (m: Movement) => ids.has(m.productId) && m.occurredAt >= f.from && m.occurredAt < f.to;
  const waste = ctx.data.movements
    .filter((m) => inPeriod(m) && m.type === 'waste')
    .filter((m) => !q || normalize(`${byId.get(m.productId)?.name ?? ''} ${m.notes} ${m.reasonText}`).includes(q))
    .sort((a, b) => compareChronological(b, a));
  const outgoing = ctx.data.movements.filter((m) => inPeriod(m) && m.type === 'outgoing');

  const wasteByUnit = new Map<string, Milli>();
  const outByUnit = new Map<string, Milli>();
  for (const m of waste) addTo(wasteByUnit, byId.get(m.productId)?.unitId ?? '', m.quantity);
  for (const m of outgoing) addTo(outByUnit, byId.get(m.productId)?.unitId ?? '', m.quantity);
  const ratio = [...wasteByUnit.entries()]
    .map(([u, w]) => {
      const used = w + (outByUnit.get(u) ?? 0);
      return used > 0 ? `${((w / used) * 100).toFixed(1)}% (${ctx.unitsById.get(u)?.symbol ?? ''})` : '';
    })
    .filter(Boolean)
    .join('، ');

  // By product
  const byProduct = new Map<string, { n: number; q: Milli }>();
  for (const m of waste) {
    const r = byProduct.get(m.productId) ?? { n: 0, q: 0 };
    r.n += 1;
    r.q += m.quantity;
    byProduct.set(m.productId, r);
  }
  // By reason, per unit
  const byReason: Array<{ reason: WasteReason; unitId: string; n: number; q: Milli }> = [];
  for (const reason of REASONS) {
    const list = waste.filter((m) => m.wasteReason === reason);
    const units = new Map<string, { n: number; q: Milli }>();
    for (const m of list) {
      const u = byId.get(m.productId)?.unitId ?? '';
      const r = units.get(u) ?? { n: 0, q: 0 };
      r.n += 1;
      r.q += m.quantity;
      units.set(u, r);
    }
    for (const [unitId, r] of units) byReason.push({ reason, unitId, ...r });
  }

  return {
    kind: 'waste',
    title: 'تقرير الهالك',
    periodLabel: periodLabel(f.from, f.to),
    filters: filterList(ctx, { ...f, type: undefined }, true),
    orientation: 'portrait',
    fileStem: `inventory-waste-${toDateKey(f.from)}_${toDateKey(f.to - 1)}`,
    highlights: [
      { label: 'حركات الهالك', value: waste.length.toLocaleString('en-US') },
      { label: 'إجمالي الهالك', value: perUnitText(wasteByUnit, ctx.unitsById), tone: 'waste' },
      { label: 'نسبة الهالك من المستخدم', value: ratio || '—', hint: 'الهالك ÷ (الخارج + الهالك) لكل وحدة' },
    ],
    tables: [
      {
        id: 'by-product',
        title: 'الهالك حسب الصنف',
        columns: [
          { label: 'الصنف', width: 2.2 },
          { label: 'الوحدة', width: 0.8 },
          { label: 'عدد الحركات', numeric: true, width: 1 },
          { label: 'الكمية', numeric: true, width: 1.1 },
        ],
        rows: [...byProduct.entries()]
          .sort((a, b) => b[1].q - a[1].q)
          .map(([pid, r]) => {
            const p = byId.get(pid);
            return [text(p?.name ?? '', 'strong'), text(ctx.unitsById.get(p?.unitId ?? '')?.symbol ?? ''), count(r.n), qty(r.q, 'waste')];
          }),
        emptyText: 'لا يوجد هالك في هذه الفترة.',
      },
      {
        id: 'by-reason',
        title: 'الهالك حسب السبب',
        columns: [
          { label: 'السبب', width: 2.2 },
          { label: 'الوحدة', width: 0.8 },
          { label: 'عدد الحركات', numeric: true, width: 1 },
          { label: 'الكمية', numeric: true, width: 1.1 },
        ],
        rows: byReason.map((r) => [text(WASTE_REASON_LABELS[r.reason], 'strong'), text(ctx.unitsById.get(r.unitId)?.symbol ?? ''), count(r.n), qty(r.q, 'waste')]),
        emptyText: 'لا يوجد هالك في هذه الفترة.',
      },
      {
        id: 'detail',
        title: 'تفاصيل الهالك',
        columns: [
          { label: 'التاريخ', width: 1.1 },
          { label: 'الوقت', width: 0.8, secondary: true },
          { label: 'الصنف', width: 1.7 },
          { label: 'الكمية', numeric: true, width: 0.8 },
          { label: 'الوحدة', width: 0.6 },
          { label: 'السبب', width: 1.3 },
          { label: 'الملاحظات', width: 2, secondary: true },
        ],
        rows: waste.map((m) => {
          const p = byId.get(m.productId);
          return [
            dateCell(m.occurredAt),
            timeCell(m.occurredAt),
            text(p?.name ?? '', 'strong'),
            qty(m.quantity, 'waste'),
            text(ctx.unitsById.get(p?.unitId ?? '')?.symbol ?? ''),
            text(m.wasteReason ? WASTE_REASON_LABELS[m.wasteReason] : ''),
            text([m.wasteReason === 'other' ? m.reasonText : '', m.notes].filter(Boolean).join(' — ')),
          ];
        }),
        emptyText: 'لا يوجد هالك في هذه الفترة.',
      },
    ],
  };
}

/* --------------------------- 5. Low-stock report -------------------------- */

export function buildLowStockReport(ctx: ReportContext, f: Pick<ReportFilters, 'categoryId' | 'productId' | 'search'>): ReportModel {
  const now = ctx.now ?? Date.now();
  const balances = computeBalances(ctx.data.movements);
  const products = scopeProducts(ctx, f).filter((p) => p.active);
  const rows = products
    .map((p) => ({ p, balance: balances.get(p.id) ?? 0, status: stockStatus(p, balances.get(p.id) ?? 0) }))
    .sort((a, b) => a.status.rank - b.status.rank);
  const n = (rank: number) => rows.filter((r) => r.status.rank === rank).length;

  return {
    kind: 'low',
    title: 'تقرير النواقص',
    periodLabel: `حتى ${fullDate(now)}`,
    filters: filterList(ctx, f, false),
    orientation: 'portrait',
    fileStem: `inventory-low-stock-${toDateKey(now)}`,
    highlights: [
      { label: 'نفد', value: String(n(0)), tone: n(0) ? 'waste' : undefined },
      { label: 'تحت الحد الأدنى', value: String(n(1)), tone: n(1) ? 'adj' : undefined },
      { label: 'ضمن الحد', value: String(n(2)), tone: 'in' },
      { label: 'الحد الأدنى غير محدد', value: String(n(3) + n(4)), hint: 'حدده من شاشة الأصناف لتظهر التنبيهات' },
    ],
    tables: [
      {
        id: 'low',
        title: 'حالة الأصناف مقابل الحد الأدنى',
        description: 'التنبيهات مبنية فقط على الحد الأدنى المسجل لكل صنف',
        columns: [
          { label: 'الصنف', width: 2.2 },
          { label: 'الفئة', width: 1.8, secondary: true },
          { label: 'الرصيد الحالي', numeric: true, width: 1.1 },
          { label: 'الحد الأدنى', numeric: true, width: 1.1 },
          { label: 'الوحدة', width: 0.7 },
          { label: 'حالة المخزون', width: 1.6 },
        ],
        rows: rows.map(({ p, balance, status }) => [
          text(p.name, 'strong'),
          text(ctx.categoriesById.get(p.categoryId)?.name ?? ''),
          qty(balance, 'strong'),
          p.minStock > 0 ? qty(p.minStock) : text('الحد الأدنى غير محدد', 'muted'),
          text(ctx.unitsById.get(p.unitId)?.symbol ?? ''),
          badge(status.label, status.tone),
        ]),
        emptyText: 'لا توجد أصناف نشطة مطابقة.',
      },
    ],
  };
}

export function generatedStamp(): string {
  return stampNow();
}

export type { ReportCell };
