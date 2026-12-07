import { useState } from 'react';
import { PackageX } from 'lucide-react';
import { cn, EmptyState, Panel, Segmented } from '../../design-system/primitives';
import { useElementSize } from '../../design-system/useElementSize';
import { formatQuantity } from '../../lib/calculations/ledger';
import { formatMilli, type Milli } from '../../lib/calculations/quantity';
import { dailyActivity } from '../../lib/calculations/reports';
import { addDays, fullDate, startOfDay } from '../../lib/dates';
import { useInventory } from '../inventory/InventoryProvider';
import { WASTE_REASON_LABELS, type Product, type WasteReason } from '../inventory/types';

/** Diverging bars: incoming rises above the line, outgoing and waste fall below it. Films only (meters). */
export function ActivityChart({ films }: { films: Product[] }) {
  const { data } = useInventory();
  const [range, setRange] = useState<'14' | '30'>('14');
  const days = Number(range);
  const todayStart = startOfDay(Date.now());
  const dayStarts = Array.from({ length: days }, (_, i) => addDays(todayStart, i - days + 1));
  const ids = new Set(films.map((f) => f.id));
  const activity = dailyActivity(data.movements, ids, dayStarts);
  const totals = activity.reduce((acc, d) => ({ in: acc.in + d.incoming, out: acc.out + d.outgoing, waste: acc.waste + d.waste }), { in: 0, out: 0, waste: 0 });
  const { ref, width } = useElementSize<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);

  const H = 240;
  const top = 18;
  const bottom = 30;
  const maxUp = Math.max(...activity.map((d) => d.incoming), 0);
  const maxDown = Math.max(...activity.map((d) => d.outgoing + d.waste), 0);
  const plotH = H - top - bottom;
  const sum = maxUp + maxDown;
  const zeroY = top + (sum === 0 ? plotH / 2 : (plotH * maxUp) / sum);
  const scale = sum === 0 ? 0 : plotH / sum;
  const band = width > 0 ? width / days : 0;
  const barW = Math.max(4, Math.min(26, band * 0.56));
  const labelEvery = band < 26 ? (band < 14 ? 5 : 2) : 1;
  // RTL timeline: oldest day on the right, today on the left.
  const xOf = (i: number) => width - (i + 0.5) * band;
  const hovered = hover !== null ? activity[hover] : null;

  return (
    <Panel
      title="حركة الأفلام اليومية"
      description="بالمتر: الوارد فوق الخط، والخارج والهالك تحته"
      actions={<Segmented size="sm" label="الفترة" value={range} onChange={setRange} options={[{ value: '14', label: '14 يومًا' }, { value: '30', label: '30 يومًا' }]} />}
    >
      <div className="flex flex-wrap gap-x-6 gap-y-1 mb-3 text-[13px]">
        <LegendItem color="bg-in" label="وارد" value={`${formatMilli(totals.in)} م`} />
        <LegendItem color="bg-out" label="خارج" value={`${formatMilli(totals.out)} م`} />
        <LegendItem color="bg-waste" label="هالك" value={`${formatMilli(totals.waste)} م`} />
      </div>
      <div ref={ref} className="relative w-full" style={{ height: H }}>
        {width > 0 ? (
          <svg width={width} height={H} role="img" aria-label="رسم بياني لحركة الأفلام اليومية بالمتر" onMouseLeave={() => setHover(null)}>
            <line x1={0} x2={width} y1={zeroY} y2={zeroY} stroke="#0f172a" strokeOpacity={0.35} />
            {activity.map((d, i) => {
              const x = xOf(i);
              const upH = d.incoming * scale;
              const outH = d.outgoing * scale;
              const wasteH = d.waste * scale;
              const isToday = i === days - 1;
              return (
                <g key={d.dayStart} onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} tabIndex={-1}>
                  <rect x={x - band / 2} y={top} width={band} height={plotH} fill={hover === i ? '#0f172a' : 'transparent'} fillOpacity={0.04} />
                  {upH > 0 ? <rect x={x - barW / 2} y={zeroY - upH} width={barW} height={upH} rx={2} fill="#08875e" /> : null}
                  {outH > 0 ? <rect x={x - barW / 2} y={zeroY + 1} width={barW} height={outH} rx={2} fill="#3358d4" /> : null}
                  {wasteH > 0 ? <rect x={x - barW / 2} y={zeroY + 1 + outH} width={barW} height={wasteH} rx={2} fill="#d12e34" /> : null}
                  {(days - 1 - i) % labelEvery === 0 ? (
                    <text x={x} y={H - 8} textAnchor="middle" fontSize={12} fill={isToday ? '#0f172a' : '#64748b'} fontWeight={isToday ? 800 : 500}>
                      {isToday ? 'اليوم' : new Date(d.dayStart).getDate()}
                    </text>
                  ) : null}
                </g>
              );
            })}
          </svg>
        ) : null}
        {sum === 0 ? (
          <div className="absolute inset-0 grid place-items-center">
            <p className="text-[14px] text-muted bg-surface px-3">لا توجد حركات أفلام في هذه الفترة.</p>
          </div>
        ) : null}
        {hovered && hover !== null ? (
          <div
            className="pointer-events-none absolute top-0 rounded-md bg-ink text-white px-3 py-2 text-[12px] shadow-pop whitespace-nowrap"
            style={{ left: Math.min(Math.max(8, xOf(hover) - 70), Math.max(8, width - 150)) }}
          >
            <p className="font-bold">{fullDate(hovered.dayStart)}</p>
            <p className="num">وارد {formatMilli(hovered.incoming)} م — خارج {formatMilli(hovered.outgoing)} م — هالك {formatMilli(hovered.waste)} م</p>
          </div>
        ) : null}
      </div>
    </Panel>
  );
}

function LegendItem({ color, label, value }: { color: string; label: string; value: string }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span className={cn('size-2.5 rounded-sm', color)} aria-hidden />
      <span className="text-muted">{label}</span>
      <strong className="text-ink num">{value}</strong>
    </span>
  );
}

export function WastePanel({ films }: { films: Product[] }) {
  const { data, productsById, unitsById } = useInventory();
  const from = addDays(startOfDay(Date.now()), -29);
  const ids = new Set(films.map((f) => f.id));
  const recent = data.movements.filter((m) => m.occurredAt >= from);
  const filmWaste = recent.filter((m) => m.type === 'waste' && ids.has(m.productId));
  const filmOut = recent.filter((m) => m.type === 'outgoing' && ids.has(m.productId));
  const wasteM = filmWaste.reduce((s, m) => s + m.quantity, 0);
  const outM = filmOut.reduce((s, m) => s + m.quantity, 0);
  const rate = wasteM + outM > 0 ? (wasteM / (wasteM + outM)) * 100 : null;

  const byReason = new Map<WasteReason, number>();
  const allWaste = recent.filter((m) => m.type === 'waste');
  for (const m of allWaste) if (m.wasteReason) byReason.set(m.wasteReason, (byReason.get(m.wasteReason) ?? 0) + 1);
  const reasonRows = [...byReason.entries()].sort((a, b) => b[1] - a[1]);
  const maxCount = Math.max(...reasonRows.map((r) => r[1]), 1);

  const byProduct = new Map<string, Milli>();
  for (const m of allWaste) byProduct.set(m.productId, (byProduct.get(m.productId) ?? 0) + m.quantity);
  const top = [...byProduct.entries()].sort((a, b) => b[1] - a[1])[0];
  const topProduct = top ? productsById.get(top[0]) : undefined;

  return (
    <Panel title="الهالك" description="آخر 30 يومًا، منفصل عن الخارج">
      {allWaste.length === 0 ? (
        <EmptyState icon={PackageX} title="لا يوجد هالك مسجل" description="عند تسجيل هالك ستظهر هنا نسبته وأسبابه." compact />
      ) : (
        <div className="flex flex-col gap-5">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <p className="text-[13px] text-muted font-bold">هالك الأفلام</p>
              <p className="text-[24px] font-extrabold text-waste num leading-tight">{formatMilli(wasteM)} م</p>
            </div>
            <div>
              <p className="text-[13px] text-muted font-bold">نسبة الهالك</p>
              <p className="text-[24px] font-extrabold text-ink num leading-tight">{rate === null ? '—' : `${rate.toFixed(1)}%`}</p>
              <p className="text-[12px] text-muted">من إجمالي المستخدم</p>
            </div>
          </div>
          <div>
            <p className="text-[13px] font-bold text-ink-2 mb-2">حسب السبب (عدد الحركات)</p>
            <ul className="flex flex-col gap-2">
              {reasonRows.map(([reason, count]) => (
                <li key={reason} className="grid grid-cols-[96px_minmax(0,1fr)_28px] items-center gap-2 text-[13px]">
                  <span className="font-semibold text-ink-3 truncate">{WASTE_REASON_LABELS[reason]}</span>
                  <span className="h-2 rounded-full bg-ink/[0.06] overflow-hidden">
                    <span className="block h-full rounded-full bg-waste" style={{ width: `${(count / maxCount) * 100}%` }} />
                  </span>
                  <span className="font-extrabold num text-left">{count}</span>
                </li>
              ))}
            </ul>
          </div>
          {topProduct ? (
            <p className="text-[13px] text-muted border-t border-line pt-3">
              الأعلى هالكًا: <strong className="text-ink">{topProduct.name}</strong>{' '}
              <span className="num">({formatQuantity(top![1], unitsById.get(topProduct.unitId))})</span>
            </p>
          ) : null}
        </div>
      )}
    </Panel>
  );
}

export function DashboardSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="جاري التحميل">
      <div className="ib-skeleton h-10 w-72" />
      <div className="ib-skeleton h-24 w-full" />
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="ib-skeleton h-80 xl:col-span-2" />
        <div className="ib-skeleton h-80" />
      </div>
    </div>
  );
}
