import { useMemo, useState } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, Boxes, History, MoreVertical, Search, SlidersHorizontal, PackageX } from 'lucide-react';
import { href } from '../../../app/router';
import { DropdownMenu } from '../../../design-system/overlays';
import { Badge, EmptyState, Input, PageHeader, Segmented, Select } from '../../../design-system/primitives';
import { computeBalances, formatQuantity } from '../../../lib/calculations/ledger';
import { formatMilli, type Milli } from '../../../lib/calculations/quantity';
import { addDays, fullDate, shortDate, startOfDateKey, todayKey } from '../../../lib/dates';
import { LevelBar, StockFigure } from '../components/shared';
import { RollStrip } from '../components/StockBars';
import { useInventory } from '../InventoryProvider';
import type { Product } from '../types';
import { AdjustmentDialog } from './AdjustmentDialog';

type Filter = 'all' | 'low' | 'empty';

export function BalancesPage({ initialFilter }: { initialFilter: string | null }) {
  const { data, balances, unitsById, categoriesById } = useInventory();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [filter, setFilter] = useState<Filter>(initialFilter === 'low' ? 'low' : 'all');
  const [asOf, setAsOf] = useState(todayKey());
  const [adjusting, setAdjusting] = useState<Product | null>(null);

  const isToday = asOf === todayKey();
  const asOfEnd = addDays(startOfDateKey(asOf), 1);
  const shownBalances = useMemo(() => (isToday ? balances : computeBalances(data.movements, asOfEnd)), [isToday, balances, data.movements, asOfEnd]);

  const lastMovement = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of data.movements) {
      if (m.occurredAt >= asOfEnd) continue;
      map.set(m.productId, Math.max(map.get(m.productId) ?? 0, m.occurredAt));
    }
    return map;
  }, [data.movements, asOfEnd]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return data.products
      .filter((p) => p.active || (shownBalances.get(p.id) ?? 0) !== 0)
      .filter((p) => !category || p.categoryId === category)
      .filter((p) => !q || p.name.toLowerCase().includes(q))
      .filter((p) => {
        const b = shownBalances.get(p.id) ?? 0;
        if (filter === 'low') return p.minStock > 0 && b <= p.minStock;
        if (filter === 'empty') return b <= 0;
        return true;
      })
      .sort((a, b) => (categoriesById.get(a.categoryId)?.order ?? 99) - (categoriesById.get(b.categoryId)?.order ?? 99) || a.createdAt - b.createdAt);
  }, [data.products, shownBalances, category, query, filter, categoriesById]);

  const unitTotals = useMemo(() => {
    const totals = new Map<string, { total: Milli; count: number }>();
    for (const p of rows) {
      const t = totals.get(p.unitId) ?? { total: 0, count: 0 };
      t.total += shownBalances.get(p.id) ?? 0;
      t.count += 1;
      totals.set(p.unitId, t);
    }
    return [...totals.entries()];
  }, [rows, shownBalances]);

  const menu = (p: Product) => [
    { label: 'تسجيل وارد', icon: ArrowDownToLine, onSelect: () => go(href('incoming', { product: p.id })), disabled: !p.active },
    { label: 'تسجيل خارج', icon: ArrowUpFromLine, onSelect: () => go(href('outgoing', { product: p.id })), disabled: !p.active },
    { label: 'تسجيل هالك', icon: PackageX, onSelect: () => go(href('waste', { product: p.id })), disabled: !p.active },
    { label: 'تسوية بعد الجرد', icon: SlidersHorizontal, onSelect: () => setAdjusting(p), disabled: !isToday },
    { label: 'سجل الصنف', icon: History, onSelect: () => go(href('movements', { product: p.id })) },
  ];

  return (
    <div>
      <PageHeader
        title="أرصدة المخزون"
        description={isToday ? 'الرصيد الحالي محسوبًا من كل الحركات المسجلة.' : `الرصيد كما كان في نهاية ${fullDate(startOfDateKey(asOf))}.`}
      />

      {/* Unit totals: never mixes meters with liters */}
      <section aria-label="الإجمالي حسب الوحدة" className="flex flex-wrap gap-x-8 gap-y-3 mb-5">
        {unitTotals.map(([unitId, t]) => {
          const u = unitsById.get(unitId);
          return (
            <div key={unitId}>
              <p className="text-[13px] font-bold text-muted">
                إجمالي {u?.name} <span className="font-semibold">({t.count} صنف)</span>
              </p>
              <p className="text-[24px] font-extrabold text-ink num leading-tight">
                {formatMilli(t.total)} <span className="text-[15px] text-muted">{u?.symbol}</span>
              </p>
            </div>
          );
        })}
      </section>

      <div className="bg-surface border border-line rounded-lg">
        <div className="flex flex-wrap items-center gap-3 p-4 border-b border-line">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="absolute right-3 top-1/2 -translate-y-1/2 size-4 text-faint pointer-events-none" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="ابحث عن صنف" className="pr-9 h-10" aria-label="بحث" />
          </div>
          <Select value={category} onChange={(e) => setCategory(e.target.value)} className="h-10 w-auto min-w-[160px]" aria-label="التصنيف">
            <option value="">كل التصنيفات</option>
            {data.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          <Segmented<Filter>
            label="عرض"
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: 'الكل' },
              { value: 'low', label: 'تحت الحد' },
              { value: 'empty', label: 'نفد' },
            ]}
          />
          <label className="flex items-center gap-2 text-[13px] font-bold text-ink-3">
            الرصيد في
            <Input type="date" value={asOf} max={todayKey()} onChange={(e) => setAsOf(e.target.value || todayKey())} className="h-10 w-auto num" />
          </label>
        </div>

        {rows.length === 0 ? (
          <EmptyState icon={Boxes} title="لا توجد أصناف مطابقة" description="غيّر البحث أو المرشحات." />
        ) : (
          <>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-[14px]">
                <thead>
                  <tr className="text-[12px] text-muted border-b border-line bg-subtle/60">
                    <th className="text-right font-bold px-4 py-2.5">الصنف</th>
                    <th className="text-right font-bold px-4 py-2.5">الرصيد</th>
                    <th className="text-right font-bold px-4 py-2.5 hidden lg:table-cell">اللفات</th>
                    <th className="text-right font-bold px-4 py-2.5">الحد الأدنى</th>
                    <th className="text-right font-bold px-4 py-2.5 w-[150px]">المستوى</th>
                    <th className="text-right font-bold px-4 py-2.5">آخر حركة</th>
                    <th className="w-12" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {rows.map((p) => {
                    const unit = unitsById.get(p.unitId);
                    const total = shownBalances.get(p.id) ?? 0;
                    const last = lastMovement.get(p.id);
                    return (
                      <tr key={p.id} className="hover:bg-subtle/70 align-middle">
                        <td className="px-4 py-3">
                          <div className="font-extrabold text-ink">{p.name}</div>
                          <div className="text-[12px] text-muted">
                            {categoriesById.get(p.categoryId)?.name}
                            {!p.active ? ' — موقوف' : ''}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <StockFigure product={p} unit={unit} total={total} size="sm" />
                        </td>
                        <td className="px-4 py-3 hidden lg:table-cell">
                          {p.rollMode === 'fixed' && p.rollLength ? <RollStrip total={total} rollLength={p.rollLength} minStock={p.minStock} maxSegments={6} segmentWidth={20} /> : <span className="text-[12px] text-faint">{p.rollMode === 'flexible' ? 'طول مرن' : '—'}</span>}
                        </td>
                        <td className="px-4 py-3 num">{p.minStock > 0 ? formatQuantity(p.minStock, unit) : <span className="text-faint">—</span>}</td>
                        <td className="px-4 py-3">
                          <LevelBar total={total} min={p.minStock} />
                        </td>
                        <td className="px-4 py-3 text-[13px] text-muted num whitespace-nowrap">{last ? shortDate(last) : '—'}</td>
                        <td className="px-2 py-3">
                          <DropdownMenu label={`إجراءات ${p.name}`} trigger={<MoreVertical className="size-4" />} items={menu(p)} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <ul className="md:hidden divide-y divide-line">
              {rows.map((p) => {
                const unit = unitsById.get(p.unitId);
                const total = shownBalances.get(p.id) ?? 0;
                const low = p.minStock > 0 && total <= p.minStock;
                return (
                  <li key={p.id} className="px-4 py-3.5 flex flex-col gap-2">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-[15px] font-extrabold text-ink flex items-center gap-2">
                          {p.name} {low ? <Badge tone="adj">تحت الحد</Badge> : null}
                        </p>
                        <p className="text-[12px] text-muted">{categoriesById.get(p.categoryId)?.name}</p>
                      </div>
                      <DropdownMenu label={`إجراءات ${p.name}`} trigger={<MoreVertical className="size-4" />} items={menu(p)} />
                    </div>
                    <div className="flex items-end justify-between gap-3">
                      <StockFigure product={p} unit={unit} total={total} size="md" />
                      {p.rollMode === 'fixed' && p.rollLength ? <RollStrip total={total} rollLength={p.rollLength} minStock={p.minStock} maxSegments={6} segmentWidth={20} /> : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>

      <AdjustmentDialog open={Boolean(adjusting)} product={adjusting} onClose={() => setAdjusting(null)} />
    </div>
  );
}

function go(hash: string) {
  window.location.hash = hash.slice(1);
}
