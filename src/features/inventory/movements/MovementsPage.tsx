import { useMemo, useState } from 'react';
import { History, Search, Undo2 } from 'lucide-react';
import { Badge, Button, cn, EmptyState, Input, PageHeader, Pagination, Select, usePageSlice } from '../../../design-system/primitives';
import { buildLedgerIndex, formatQuantity, signedDelta } from '../../../lib/calculations/ledger';
import { formatSignedMilli } from '../../../lib/calculations/quantity';
import { addDays, fullDate, startOfDateKey, startOfDay, timeOfDay, toDateKey, todayKey } from '../../../lib/dates';
import { AdjustmentDialog } from '../balances/AdjustmentDialog';
import { MOVEMENT_TEXT_CLASS, MovementBadge } from '../components/shared';
import { describeEntry } from '../domain/entry';
import { useInventory } from '../InventoryProvider';
import { MOVEMENT_LABELS, MOVEMENT_STATUS_LABELS, WASTE_REASON_LABELS, type Movement, type MovementType } from '../types';

const PAGE_SIZE = 40;
const TYPES: MovementType[] = ['incoming', 'outgoing', 'waste', 'adjustment', 'opening'];

export function MovementsPage({ params }: { params: URLSearchParams }) {
  const { data, productsById, unitsById } = useInventory();
  const [query, setQuery] = useState('');
  const [type, setType] = useState<MovementType | ''>(() => (TYPES.includes(params.get('type') as MovementType) ? (params.get('type') as MovementType) : ''));
  const [productId, setProductId] = useState(params.get('product') ?? '');
  const [from, setFrom] = useState(params.get('from') === 'today' ? todayKey() : '');
  const [to, setTo] = useState('');
  const [order, setOrder] = useState<'desc' | 'asc'>('desc');
  const [page, setPage] = useState(1);
  const [correcting, setCorrecting] = useState<Movement | null>(null);

  const ledger = useMemo(() => buildLedgerIndex(data.movements), [data.movements]);
  const correctedIds = useMemo(() => new Set(data.movements.map((m) => m.correctsMovementId).filter(Boolean) as string[]), [data.movements]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const fromMs = from ? startOfDateKey(from) : -Infinity;
    const toMs = to ? addDays(startOfDateKey(to), 1) : Infinity;
    const list = data.movements.filter((m) => {
      if (type && m.type !== type) return false;
      if (productId && m.productId !== productId) return false;
      if (m.occurredAt < fromMs || m.occurredAt >= toMs) return false;
      if (q) {
        const name = productsById.get(m.productId)?.name.toLowerCase() ?? '';
        if (!name.includes(q) && !m.notes.toLowerCase().includes(q) && !m.reasonText.toLowerCase().includes(q)) return false;
      }
      return true;
    });
    return list.sort((a, b) => (order === 'desc' ? -1 : 1) * (a.occurredAt - b.occurredAt || a.recordedAt - b.recordedAt));
  }, [data.movements, type, productId, from, to, query, order, productsById]);

  const { slice, page: current, pageCount } = usePageSlice(filtered, page, PAGE_SIZE);

  // Daily grouping of the visible page.
  const groups = useMemo(() => {
    const map = new Map<string, Movement[]>();
    for (const m of slice) {
      const key = toDateKey(m.occurredAt);
      const list = map.get(key);
      if (list) list.push(m);
      else map.set(key, [m]);
    }
    return [...map.entries()];
  }, [slice]);

  const reset = () => {
    setQuery('');
    setType('');
    setProductId('');
    setFrom('');
    setTo('');
    setPage(1);
  };
  const hasFilters = Boolean(query || type || productId || from || to);
  const onFilter = <T,>(setter: (v: T) => void) => (v: T) => {
    setter(v);
    setPage(1);
  };

  return (
    <div>
      <PageHeader title="سجل الحركات" description="كل حركة معتمدة محفوظة كما سُجلت، مع الرصيد قبلها وبعدها. التصحيح يتم بحركة تسوية موثقة، ولا يُعدل أو يُحذف أي سجل." />

      <div className="bg-surface border border-line rounded-lg">
        <div className="grid gap-3 p-4 border-b border-line sm:grid-cols-2 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_auto_auto_auto]">
          <div className="relative">
            <Search className="absolute right-3 top-1/2 -translate-y-1/2 size-4 text-faint pointer-events-none" />
            <Input value={query} onChange={(e) => onFilter(setQuery)(e.target.value)} placeholder="بحث بالصنف أو الملاحظات" className="pr-9 h-10" aria-label="بحث" />
          </div>
          <Select value={productId} onChange={(e) => onFilter(setProductId)(e.target.value)} className="h-10" aria-label="الصنف">
            <option value="">كل الأصناف</option>
            {data.products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
          <Select value={type} onChange={(e) => onFilter(setType)(e.target.value as MovementType | '')} className="h-10" aria-label="نوع الحركة">
            <option value="">كل الأنواع</option>
            {TYPES.map((t) => (
              <option key={t} value={t}>
                {MOVEMENT_LABELS[t]}
              </option>
            ))}
          </Select>
          <label className="flex items-center gap-2 text-[13px] font-bold text-ink-3">
            من
            <Input type="date" value={from} max={to || undefined} onChange={(e) => onFilter(setFrom)(e.target.value)} className="h-10 num" />
          </label>
          <label className="flex items-center gap-2 text-[13px] font-bold text-ink-3">
            إلى
            <Input type="date" value={to} min={from || undefined} onChange={(e) => onFilter(setTo)(e.target.value)} className="h-10 num" />
          </label>
          <Select value={order} onChange={(e) => setOrder(e.target.value as 'desc' | 'asc')} className="h-10" aria-label="الترتيب">
            <option value="desc">الأحدث أولًا</option>
            <option value="asc">الأقدم أولًا</option>
          </Select>
        </div>

        {hasFilters ? (
          <div className="flex items-center justify-between gap-3 px-4 py-2 border-b border-line bg-subtle/60 text-[13px]">
            <span className="text-muted num">{filtered.length} حركة مطابقة</span>
            <button type="button" onClick={reset} className="font-bold text-ink-3 hover:text-ink cursor-pointer">
              مسح المرشحات
            </button>
          </div>
        ) : null}

        {filtered.length === 0 ? (
          <EmptyState
            icon={History}
            title={data.movements.length === 0 ? 'لا توجد حركات بعد' : 'لا توجد حركات مطابقة'}
            description={data.movements.length === 0 ? 'سجّل وارد أو خارج أو هالك وسيظهر هنا.' : 'غيّر الفترة أو المرشحات.'}
          />
        ) : (
          <div>
            {groups.map(([dayKey, list]) => {
              const dayStart = startOfDateKey(dayKey);
              const counts = TYPES.map((t) => [t, list.filter((m) => m.type === t).length] as const).filter(([, n]) => n > 0);
              return (
                <section key={dayKey} aria-label={fullDate(dayStart)}>
                  <header className="sticky top-14 lg:top-0 z-10 flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-subtle border-y border-line">
                    <h2 className="text-[14px] font-extrabold text-ink">
                      {dayStart === startOfDay(Date.now()) ? 'اليوم — ' : ''}
                      {fullDate(dayStart)}
                    </h2>
                    <p className="text-[12px] text-muted">
                      {counts.map(([t, n]) => `${MOVEMENT_LABELS[t]} ${n}`).join('، ')}
                    </p>
                  </header>
                  <ul className="divide-y divide-line">
                    {list.map((m) => {
                      const p = productsById.get(m.productId);
                      const u = p ? unitsById.get(p.unitId) : undefined;
                      const entry = ledger.get(m.id);
                      const how = describeEntry(m.entry, u);
                      const delta = signedDelta(m);
                      const corrected = correctedIds.has(m.id);
                      const linked = m.correctsMovementId ? data.movements.find((x) => x.id === m.correctsMovementId) : undefined;
                      return (
                        <li key={m.id} className="grid gap-x-4 gap-y-1.5 px-4 py-3 grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[70px_92px_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.3fr)_auto] md:items-center">
                          <span className="hidden md:block text-[13px] text-muted num">{timeOfDay(m.occurredAt)}</span>
                          <span className="hidden md:block">
                            <MovementBadge type={m.type} />
                          </span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 md:hidden mb-1">
                              <MovementBadge type={m.type} />
                              <span className="text-[12px] text-muted num">{timeOfDay(m.occurredAt)}</span>
                            </div>
                            <p className="text-[14px] font-extrabold text-ink truncate">{p?.name ?? 'صنف محذوف'}</p>
                            {how ? <p className="text-[12px] text-muted num">{how}</p> : null}
                          </div>
                          <div className="text-left md:text-right row-span-2 md:row-span-1">
                            <p className={cn('text-[15px] font-extrabold num whitespace-nowrap', MOVEMENT_TEXT_CLASS[m.type])}>
                              {formatSignedMilli(delta)} {u?.symbol}
                            </p>
                            {entry ? (
                              <p className="text-[12px] text-muted num whitespace-nowrap" title="الرصيد قبل ← بعد الحركة">
                                {formatQuantity(entry.before, u)} ← {formatQuantity(entry.after, u)}
                              </p>
                            ) : null}
                          </div>
                          <div className="min-w-0 text-[13px] text-ink-3">
                            {m.wasteReason ? <p className="font-bold text-waste">{WASTE_REASON_LABELS[m.wasteReason]}</p> : null}
                            {m.reasonText ? <p>{m.reasonText}</p> : null}
                            {m.notes ? <p className="text-muted">{m.notes}</p> : null}
                            {linked ? <p className="text-adj text-[12px] font-bold">تصحيح لحركة {MOVEMENT_LABELS[linked.type]} بتاريخ {toDateKey(linked.occurredAt)}</p> : null}
                            {corrected ? <p className="text-adj text-[12px] font-bold">صُحّحت بحركة تسوية</p> : null}
                          </div>
                          <div className="col-span-2 md:col-span-1 flex items-center justify-end gap-2">
                            <Badge tone="ok" className="h-5 text-[11px]">
                              {MOVEMENT_STATUS_LABELS[m.status ?? 'posted']}
                            </Badge>
                            {m.type !== 'adjustment' && p ? (
                              <Button size="sm" variant="ghost" icon={Undo2} onClick={() => setCorrecting(m)}>
                                تصحيح
                              </Button>
                            ) : null}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
            <div className="px-4 pb-4">
              <Pagination page={current} pageCount={pageCount} total={filtered.length} pageSize={PAGE_SIZE} onPage={setPage} />
            </div>
          </div>
        )}
      </div>

      <AdjustmentDialog
        open={Boolean(correcting)}
        onClose={() => setCorrecting(null)}
        product={correcting ? (productsById.get(correcting.productId) ?? null) : null}
        correcting={correcting}
      />
    </div>
  );
}
