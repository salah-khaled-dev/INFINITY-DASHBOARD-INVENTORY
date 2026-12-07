import { useMemo } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeft,
  ArrowUpFromLine,
  BarChart3,
  CheckCircle2,
  History,
  PackagePlus,
  PackageX,
  type LucideIcon,
} from 'lucide-react';
import { href, type RouteId } from '../../app/router';
import { Badge, cn, EmptyState, Panel } from '../../design-system/primitives';
import { buildLedgerIndex, formatQuantity } from '../../lib/calculations/ledger';
import { formatMilli, rollBreakdown, rollsCountLabel, type Milli } from '../../lib/calculations/quantity';
import { addDays, fullDate, greeting, shortDate, startOfDay, timeOfDay } from '../../lib/dates';
import { MOVEMENT_TEXT_CLASS } from '../inventory/components/shared';
import { MinLevel, RollStrip } from '../inventory/components/StockBars';
import { useInventory } from '../inventory/InventoryProvider';
import { MOVEMENT_LABELS, WASTE_REASON_LABELS, type Movement, type MovementType, type Product, type Unit } from '../inventory/types';
import { ActivityChart, DashboardSkeleton, WastePanel } from './ActivityPanels';
import { signedDelta } from '../../lib/calculations/ledger';
import { formatSignedMilli } from '../../lib/calculations/quantity';

const DAY = 86_400_000;

const TIMELINE_NODE: Record<MovementType, string> = {
  opening: 'bg-brand',
  incoming: 'bg-in',
  outgoing: 'bg-out',
  waste: 'bg-waste',
  adjustment: 'bg-adj',
};

/** Today's quantities of one movement type, kept per unit (never summed across units). */
function perUnit(movements: Movement[], productsById: Map<string, Product>): Map<string, Milli> {
  const totals = new Map<string, Milli>();
  for (const m of movements) {
    const unitId = productsById.get(m.productId)?.unitId;
    if (unitId) totals.set(unitId, (totals.get(unitId) ?? 0) + m.quantity);
  }
  return totals;
}

export function DashboardPage() {
  const { data, balances, productsById, unitsById, meterUnitId, status } = useInventory();
  const now = Date.now();
  const todayStart = startOfDay(now);

  const active = data.products.filter((p) => p.active);
  const today = data.movements.filter((m) => m.occurredAt >= todayStart && m.occurredAt < todayStart + DAY);
  const films = active.filter((p) => p.unitId === meterUnitId);
  const ledgerIndex = useMemo(() => buildLedgerIndex(data.movements), [data.movements]);
  const recent = useMemo(
    () => [...data.movements].sort((a, b) => b.occurredAt - a.occurredAt || b.recordedAt - a.recordedAt).slice(0, 6),
    [data.movements],
  );

  if (status === 'loading') return <DashboardSkeleton />;

  const lowStock = active.filter((p) => p.minStock > 0 && (balances.get(p.id) ?? 0) <= p.minStock);
  const isEmpty = data.movements.length === 0;

  return (
    <div className="flex flex-col gap-5">
      {/* Header */}
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div>
          <p className="text-[13px] font-semibold text-muted">
            {greeting(now)} — {fullDate(now)}
          </p>
          <h1 className="text-[24px] sm:text-[26px] font-extrabold text-ink leading-tight">لوحة التحكم</h1>
        </div>
        <div className="grid grid-cols-3 gap-2 w-full sm:flex sm:w-auto">
          <OpButton to="incoming" label="وارد" icon={ArrowDownToLine} tone="in" />
          <OpButton to="outgoing" label="خارج" icon={ArrowUpFromLine} tone="out" />
          <OpButton to="waste" label="هالك" icon={PackageX} tone="waste" />
        </div>
      </header>

      {/* Today */}
      <TodayBand today={today} activeCount={active.length} lowCount={lowStock.length} />

      {isEmpty ? <Onboarding /> : null}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px] items-start">
        {/* Inventory board */}
        <Panel
          title="المخزون الحالي"
          description="كل قطعة في الشريط لفة كاملة واحدة؛ الخط البرتقالي هو الحد الأدنى"
          actions={<HeaderLink to="balances" label="كل الأرصدة" />}
          bodyClassName="px-0 pb-1"
        >
          {[...data.categories]
            .sort((a, b) => a.order - b.order)
            .map((category) => {
              const products = active.filter((p) => p.categoryId === category.id).sort((a, b) => a.createdAt - b.createdAt);
              if (products.length === 0) return null;
              return (
                <CategoryGroup key={category.id} name={category.name} products={products} balances={balances} unitsById={unitsById} />
              );
            })}
          {active.length === 0 ? (
            <EmptyState icon={PackagePlus} title="لا توجد أصناف نشطة" description="أضف موادك من شاشة الأصناف." compact />
          ) : null}
        </Panel>

        {/* Side column */}
        <div className="flex flex-col gap-5 min-w-0">
          <AttentionPanel lowStock={lowStock} />
          <Panel title="آخر الحركات" actions={<HeaderLink to="movements" label="السجل" />} bodyClassName="px-0 pb-1">
            {recent.length === 0 ? (
              <EmptyState icon={History} title="لا توجد حركات بعد" description="كل وارد أو خارج أو هالك يظهر هنا فور حفظه." compact />
            ) : (
              <ol className="relative px-5 pb-3 pt-1">
                <span className="absolute top-3 bottom-6 right-[27px] w-px bg-line" aria-hidden />
                {recent.map((m) => {
                  const p = productsById.get(m.productId);
                  const u = p ? unitsById.get(p.unitId) : undefined;
                  const after = ledgerIndex.get(m.id)?.after;
                  return (
                    <li key={m.id} className="relative flex gap-3 py-2">
                      <span className={cn('relative z-[1] mt-1 grid place-items-center size-[15px] rounded-full ring-4 ring-surface shrink-0', TIMELINE_NODE[m.type])} aria-hidden />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="text-[14px] font-bold text-ink truncate">{p?.name ?? 'صنف محذوف'}</span>
                          <span className={cn('text-[14px] font-extrabold num whitespace-nowrap', MOVEMENT_TEXT_CLASS[m.type])}>
                            {formatSignedMilli(signedDelta(m))} {u?.symbol}
                          </span>
                        </div>
                        <p className="text-[12px] text-muted truncate">
                          {MOVEMENT_LABELS[m.type]} — {m.occurredAt >= todayStart ? timeOfDay(m.occurredAt) : `${shortDate(m.occurredAt)} ${timeOfDay(m.occurredAt)}`}
                          {m.wasteReason ? ` — ${WASTE_REASON_LABELS[m.wasteReason]}` : ''}
                          {m.notes ? ` — ${m.notes}` : ''}
                          {after !== undefined ? ` — الرصيد ${formatQuantity(after, u)}` : ''}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </Panel>
        </div>
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px] items-start">
        <ActivityChart films={films} />
        <WastePanel films={films} />
      </div>

      <nav aria-label="روابط سريعة" className="flex flex-wrap gap-x-6 gap-y-2 text-[14px] font-bold text-ink-3 pb-2">
        <QuickLink to="balances" icon={PackagePlus} label="الأرصدة والتسويات" />
        <QuickLink to="movements" icon={History} label="سجل الحركات" />
        <QuickLink to="reports" icon={BarChart3} label="التقارير اليومية والأسبوعية" />
      </nav>
    </div>
  );
}

/* --------------------------------- Pieces --------------------------------- */

const TONE = {
  in: { text: 'text-in', soft: 'bg-in-soft', btn: 'hover:border-in' },
  out: { text: 'text-out', soft: 'bg-out-soft', btn: 'hover:border-out' },
  waste: { text: 'text-waste', soft: 'bg-waste-soft', btn: 'hover:border-waste' },
} as const;

function OpButton({ to, label, icon: Icon, tone }: { to: RouteId; label: string; icon: LucideIcon; tone: keyof typeof TONE }) {
  return (
    <a
      href={href(to)}
      className={cn('inline-flex items-center justify-center sm:justify-start gap-2 h-11 sm:h-10 ps-2 pe-3 sm:pe-4 rounded-md bg-surface border border-line-strong text-[14px] font-extrabold text-ink transition-colors', TONE[tone].btn)}
    >
      <span className={cn('grid place-items-center size-7 rounded-sm shrink-0', TONE[tone].soft, TONE[tone].text)}>
        <Icon className="size-4" aria-hidden />
      </span>
      <span>
        <span className="hidden sm:inline">تسجيل </span>
        {label}
      </span>
    </a>
  );
}

function HeaderLink({ to, label }: { to: RouteId; label: string }) {
  return (
    <a href={href(to)} className="inline-flex items-center gap-1 text-[13px] font-bold text-ink-3 hover:text-ink">
      {label} <ArrowLeft className="size-4" aria-hidden />
    </a>
  );
}

function QuickLink({ to, icon: Icon, label }: { to: RouteId; icon: LucideIcon; label: string }) {
  return (
    <a href={href(to)} className="inline-flex items-center gap-2 hover:text-ink">
      <Icon className="size-4" aria-hidden /> {label}
    </a>
  );
}

function TodayBand({ today, activeCount, lowCount }: { today: Movement[]; activeCount: number; lowCount: number }) {
  const { data, productsById, unitsById } = useInventory();
  const of = (t: MovementType) => today.filter((m) => m.type === t);
  const last = today.length ? Math.max(...today.map((m) => m.occurredAt)) : null;

  // Movements per day, last 7 days (all types) — a count, so units never mix.
  const todayStart = startOfDay(Date.now());
  const days = Array.from({ length: 7 }, (_, i) => addDays(todayStart, i - 6));
  const counts = days.map((d, i) => {
    const end = i === 6 ? addDays(d, 1) : days[i + 1];
    return data.movements.filter((m) => m.occurredAt >= d && m.occurredAt < end).length;
  });
  const max = Math.max(...counts, 1);

  return (
    <section aria-label="ملخص اليوم" className="grid gap-3 md:grid-cols-2 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,3fr)_minmax(0,0.95fr)]">
      {/* Movements today + 7-day rhythm */}
      <div className="bg-surface border border-line rounded-lg shadow-card p-4 flex items-end justify-between gap-4">
        <div>
          <p className="text-[13px] font-bold text-muted">حركات اليوم</p>
          <p className="text-[34px] font-extrabold text-ink leading-none mt-2 num">{today.length}</p>
          <p className="text-[12px] text-muted mt-2">{last ? `آخرها ${timeOfDay(last)}` : 'لم تُسجل حركات اليوم'}</p>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <div className="flex items-end gap-[5px] h-12" role="img" aria-label={`عدد الحركات في آخر 7 أيام: ${counts.join('، ')}`}>
            {counts.map((c, i) => (
              <span
                key={i}
                title={`${shortDate(days[i])}: ${c} حركة`}
                className={cn('w-[9px] rounded-[3px]', i === 6 ? 'bg-brand ring-1 ring-[#d9c800]' : c ? 'bg-ink/25' : 'bg-ink/[0.07]')}
                style={{ height: `${Math.max(10, (c / max) * 100)}%` }}
              />
            ))}
          </div>
          <span className="text-[11px] font-semibold text-faint">آخر 7 أيام</span>
        </div>
      </div>

      {/* Operations today: pastel surfaces, one line per unit */}
      <div className="grid grid-cols-3 gap-3 md:col-span-2 md:order-3 xl:col-span-1 xl:order-none">
        <TodayTile label="وارد" tone="in" movements={of('incoming')} productsById={productsById} unitsById={unitsById} />
        <TodayTile label="خارج" tone="out" movements={of('outgoing')} productsById={productsById} unitsById={unitsById} />
        <TodayTile label="هالك" tone="waste" movements={of('waste')} productsById={productsById} unitsById={unitsById} />
      </div>

      {/* Catalogue status */}
      <div className="bg-surface border border-line rounded-lg shadow-card overflow-hidden grid grid-cols-2 md:grid-cols-1 divide-x divide-x-reverse md:divide-x-0 md:divide-y divide-line">
        <a href={href('products')} className="flex items-center justify-between gap-2 px-4 py-3 hover:bg-subtle">
          <span className="text-[13px] font-bold text-muted">أصناف نشطة</span>
          <span className="text-[18px] font-extrabold num">{activeCount}</span>
        </a>
        <a href={href('balances', { filter: 'low' })} className={cn('flex items-center justify-between gap-2 px-4 py-3', lowCount ? 'bg-adj-soft hover:bg-[#ffecc7]' : 'hover:bg-subtle')}>
          <span className={cn('text-[13px] font-bold', lowCount ? 'text-adj' : 'text-muted')}>تحت الحد الأدنى</span>
          <span className={cn('text-[18px] font-extrabold num', lowCount ? 'text-adj' : 'text-ink')}>{lowCount}</span>
        </a>
      </div>
    </section>
  );
}

const TILE = {
  in: { bg: 'bg-in-soft', text: 'text-in', icon: ArrowDownToLine },
  out: { bg: 'bg-out-soft', text: 'text-out', icon: ArrowUpFromLine },
  waste: { bg: 'bg-waste-soft', text: 'text-waste', icon: PackageX },
} as const;

function TodayTile({
  label,
  tone,
  movements,
  productsById,
  unitsById,
}: {
  label: string;
  tone: keyof typeof TILE;
  movements: Movement[];
  productsById: Map<string, Product>;
  unitsById: Map<string, Unit>;
}) {
  const totals = [...perUnit(movements, productsById).entries()];
  const t = TILE[tone];
  const Icon = t.icon;
  return (
    <a href={href(tone === 'in' ? 'incoming' : tone === 'out' ? 'outgoing' : 'waste')} className={cn('group rounded-lg p-3.5 sm:p-4 min-w-0 flex flex-col transition-[filter] hover:brightness-[0.98]', t.bg)}>
      <span className={cn('flex items-center justify-between gap-2 text-[13px] font-bold', t.text)}>
        {label} اليوم
        <Icon className="size-4 opacity-70 group-hover:opacity-100" strokeWidth={2} aria-hidden />
      </span>
      {totals.length === 0 ? (
        <span className="text-[22px] font-extrabold text-ink/20 mt-2 leading-none">—</span>
      ) : (
        <span className="mt-2 flex flex-col gap-0.5">
          {totals.map(([unitId, q]) => (
            <span key={unitId} className={cn('text-[20px] sm:text-[22px] font-extrabold leading-tight num whitespace-nowrap', t.text)}>
              {formatMilli(q)} <span className="text-[13px] font-bold opacity-70">{unitsById.get(unitId)?.symbol}</span>
            </span>
          ))}
        </span>
      )}
      <span className="text-[12px] text-ink-3/70 mt-auto pt-1.5">{movements.length ? `${movements.length} حركة` : 'لا يوجد'}</span>
    </a>
  );
}

function CategoryGroup({
  name,
  products,
  balances,
  unitsById,
}: {
  name: string;
  products: Product[];
  balances: Map<string, Milli>;
  unitsById: Map<string, Unit>;
}) {
  // Group total only when every product shares one unit.
  const unitIds = new Set(products.map((p) => p.unitId));
  const sameUnit = unitIds.size === 1 ? unitsById.get(products[0].unitId) : undefined;
  const groupTotal = products.reduce((s, p) => s + (balances.get(p.id) ?? 0), 0);

  return (
    <section className="border-t border-line first:border-t-0">
      <header className="flex items-center justify-between gap-3 px-5 py-2 bg-subtle/70 border-b border-line">
        <h3 className="text-[13px] font-extrabold text-ink-2">{name}</h3>
        {sameUnit ? (
          <span className="text-[12px] font-bold text-muted num">
            الإجمالي {formatMilli(groupTotal)} {sameUnit.symbol}
          </span>
        ) : (
          <span className="text-[12px] text-muted">وحدات مختلفة</span>
        )}
      </header>
      <ul className="divide-y divide-line">
        {products.map((p) => (
          <StockRow key={p.id} product={p} total={balances.get(p.id) ?? 0} unit={unitsById.get(p.unitId)} />
        ))}
      </ul>
    </section>
  );
}

function StockRow({ product: p, total, unit }: { product: Product; total: Milli; unit: Unit | undefined }) {
  const low = p.minStock > 0 && total <= p.minStock;
  const symbol = unit?.symbol ?? '';
  const isFixed = p.rollMode === 'fixed' && p.rollLength;
  const breakdown = isFixed && total > 0 ? rollBreakdown(total, p.rollLength!) : null;

  return (
    <li className="group grid items-center gap-x-5 gap-y-2 px-5 py-3 grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[minmax(150px,1fr)_minmax(0,1.3fr)_150px_auto]">
      {/* Name */}
      <div className="min-w-0">
        <a href={href('movements', { product: p.id })} className="text-[15px] font-extrabold text-ink hover:underline">
          {p.name}
        </a>
        <p className="text-[12px] text-muted flex items-center gap-2 flex-wrap">
          {isFixed ? `لفة ${formatMilli(p.rollLength!)} ${symbol}` : p.rollMode === 'flexible' ? 'طول لفة مرن' : unit?.name}
          {low ? <Badge tone="adj">تحت الحد الأدنى</Badge> : null}
          {total <= 0 ? <span className="text-faint">لا يوجد رصيد</span> : null}
        </p>
      </div>

      {/* Visual */}
      <div className={cn('order-3 col-span-2 md:order-none md:col-span-1 min-w-0 overflow-hidden', !isFixed && p.minStock <= 0 && 'hidden md:block')}>
        {isFixed ? (
          <RollStrip total={total} rollLength={p.rollLength!} minStock={p.minStock} maxSegments={8} segmentWidth={30} />
        ) : (
          <MinLevel total={total} minStock={p.minStock} width={180} />
        )}
      </div>

      {/* Balance */}
      <div className="text-left md:text-right">
        {breakdown ? (
          <>
            <p className="text-[17px] font-extrabold text-ink leading-tight num whitespace-nowrap">
              {breakdown.fullRolls > 0 ? rollsCountLabel(breakdown.fullRolls) : ''}
              {breakdown.fullRolls > 0 && breakdown.remainder > 0 ? <span className="text-faint mx-1">+</span> : null}
              {breakdown.remainder > 0 ? `${formatMilli(breakdown.remainder)} ${symbol}` : ''}
            </p>
            <p className="text-[12px] text-muted num">الإجمالي {formatMilli(total)} {symbol}</p>
          </>
        ) : (
          <p className={cn('text-[17px] font-extrabold leading-tight num whitespace-nowrap', total <= 0 ? 'text-faint' : 'text-ink')}>
            {formatMilli(total)} <span className="text-[13px] font-bold text-muted">{symbol}</span>
          </p>
        )}
      </div>

      {/* Row actions */}
      <div className="hidden md:flex items-center gap-1 opacity-60 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
        <RowAction to="incoming" productId={p.id} label={`وارد ${p.name}`} icon={ArrowDownToLine} cls="hover:text-in hover:bg-in-soft" />
        <RowAction to="outgoing" productId={p.id} label={`خارج ${p.name}`} icon={ArrowUpFromLine} cls="hover:text-out hover:bg-out-soft" />
        <RowAction to="waste" productId={p.id} label={`هالك ${p.name}`} icon={PackageX} cls="hover:text-waste hover:bg-waste-soft" />
      </div>
    </li>
  );
}

function RowAction({ to, productId, label, icon: Icon, cls }: { to: RouteId; productId: string; label: string; icon: LucideIcon; cls: string }) {
  return (
    <a href={href(to, { product: productId })} aria-label={label} title={label} className={cn('grid place-items-center size-8 rounded-sm text-muted transition-colors', cls)}>
      <Icon className="size-4" aria-hidden />
    </a>
  );
}

function AttentionPanel({ lowStock }: { lowStock: Product[] }) {
  const { data, balances, unitsById, productsById } = useInventory();
  const weekAgo = addDays(startOfDay(Date.now()), -6);
  const recentWaste = data.movements
    .filter((m) => m.type === 'waste' && m.occurredAt >= weekAgo)
    .sort((a, b) => b.occurredAt - a.occurredAt);
  const hadStock = new Set(data.movements.map((m) => m.productId));
  const ranOut = data.products.filter((p) => p.active && hadStock.has(p.id) && (balances.get(p.id) ?? 0) <= 0 && !(p.minStock > 0));
  const noMinimums = data.products.filter((p) => p.active).every((p) => p.minStock <= 0);
  const nothing = lowStock.length === 0 && ranOut.length === 0 && recentWaste.length === 0;

  return (
    <Panel title="يحتاج انتباهك" className={lowStock.length ? 'ring-1 ring-[#f5d59a]' : undefined} bodyClassName="px-0 pb-1">
      {nothing ? (
        <div className="flex items-start gap-3 px-5 pb-4">
          <CheckCircle2 className="size-5 text-in shrink-0 mt-0.5" aria-hidden />
          <p className="text-[14px] text-ink-3 leading-relaxed">لا يوجد نقص في المخزون ولا هالك خلال آخر 7 أيام.</p>
        </div>
      ) : (
        <ul className="divide-y divide-line">
          {[...lowStock, ...ranOut].map((p) => {
            const u = unitsById.get(p.unitId);
            const total = balances.get(p.id) ?? 0;
            return (
              <li key={p.id} className="flex items-start gap-3 px-5 py-3 bg-adj-soft/60">
                <AlertTriangle className="size-4 text-adj shrink-0 mt-1" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] font-extrabold text-ink">{p.name}</p>
                  <p className="text-[12px] text-muted num">
                    {total <= 0 ? 'نفد الرصيد' : `الرصيد ${formatQuantity(total, u)}`}
                    {p.minStock > 0 ? ` — الحد ${formatQuantity(p.minStock, u)}` : ''}
                  </p>
                </div>
                <a href={href('incoming', { product: p.id })} className="shrink-0 text-[13px] font-bold text-in hover:underline mt-0.5">
                  وارد
                </a>
              </li>
            );
          })}
          {recentWaste.length > 0 ? (
            <li className="px-5 py-3">
              <p className="flex items-center gap-2 text-[14px] font-extrabold text-ink">
                <PackageX className="size-4 text-waste" aria-hidden /> هالك آخر 7 أيام
                <span className="text-[12px] font-bold text-muted num">({recentWaste.length} حركة)</span>
              </p>
              <ul className="mt-1.5 flex flex-col gap-1">
                {recentWaste.slice(0, 3).map((m) => {
                  const p = productsById.get(m.productId);
                  return (
                    <li key={m.id} className="flex items-center justify-between gap-2 text-[12px]">
                      <span className="text-ink-3 truncate">
                        {p?.name} — {m.wasteReason ? WASTE_REASON_LABELS[m.wasteReason] : ''}
                      </span>
                      <span className="font-bold text-waste num whitespace-nowrap">{formatQuantity(m.quantity, p ? unitsById.get(p.unitId) : undefined)}</span>
                    </li>
                  );
                })}
              </ul>
            </li>
          ) : null}
        </ul>
      )}
      {noMinimums ? (
        <p className="px-5 py-3 border-t border-line text-[12px] text-muted leading-relaxed">
          لم تحدد حدًا أدنى لأي صنف بعد.{' '}
          <a href={href('products')} className="font-bold text-ink underline">
            حدده من الأصناف
          </a>{' '}
          لتظهر تنبيهات النقص هنا.
        </p>
      ) : null}
    </Panel>
  );
}

function Onboarding() {
  const steps = [
    { title: 'راجع الأصناف', text: 'الوحدات، أطوال اللفات، الحد الأدنى.', to: href('products') },
    { title: 'سجّل الموجود الآن', text: 'أدخل رصيد المستودع اليوم كوارد.', to: href('incoming') },
    { title: 'سجّل يوميًا', text: 'الخارج والهالك يُخصمان تلقائيًا.', to: href('outgoing') },
  ];
  return (
    <section className="rounded-lg border border-[#eadb3a] bg-brand-soft px-5 py-4 flex flex-col xl:flex-row xl:items-center gap-4">
      <div className="xl:w-[300px] shrink-0">
        <h2 className="text-[16px] font-extrabold text-ink">ابدأ بإدخال رصيدك الحالي</h2>
        <p className="text-[13px] text-ink-3 mt-0.5 leading-relaxed">كل الأرصدة صفر. لا يوجد أي رقم مُفترض؛ كل رصيد يُحسب من حركاتك.</p>
      </div>
      <ol className="grid gap-2 sm:grid-cols-3 flex-1">
        {steps.map((s, i) => (
          <li key={s.title}>
            <a href={s.to} className="flex items-center gap-3 h-full rounded-md bg-surface border border-line px-3 py-2.5 hover:border-ink transition-colors">
              <span className="grid place-items-center size-7 rounded-full bg-ink text-brand text-[13px] font-extrabold shrink-0 num">{i + 1}</span>
              <span className="min-w-0">
                <span className="block text-[14px] font-extrabold text-ink">{s.title}</span>
                <span className="block text-[12px] text-muted">{s.text}</span>
              </span>
            </a>
          </li>
        ))}
      </ol>
    </section>
  );
}
