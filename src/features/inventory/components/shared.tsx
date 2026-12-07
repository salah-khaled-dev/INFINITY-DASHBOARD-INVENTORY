import { ArrowDownToLine, ArrowUpFromLine, PackageOpen, SlidersHorizontal, PackageX, type LucideIcon } from 'lucide-react';
import { formatMilli, rollBreakdown, type Milli } from '../../../lib/calculations/quantity';
import { Badge, cn, Field, Input, Segmented, Select } from '../../../design-system/primitives';
import { availableMethods, resolveEntry, type EntryState } from '../domain/entry';
import { useInventory } from '../InventoryProvider';
import { MOVEMENT_LABELS, type MovementType, type Product, type Unit } from '../types';

export const MOVEMENT_TONE: Record<MovementType, 'in' | 'out' | 'waste' | 'adj' | 'brand'> = {
  opening: 'brand',
  incoming: 'in',
  outgoing: 'out',
  waste: 'waste',
  adjustment: 'adj',
};

export const MOVEMENT_ICON: Record<MovementType, LucideIcon> = {
  opening: PackageOpen,
  incoming: ArrowDownToLine,
  outgoing: ArrowUpFromLine,
  waste: PackageX,
  adjustment: SlidersHorizontal,
};

export const MOVEMENT_TEXT_CLASS: Record<MovementType, string> = {
  opening: 'text-ink',
  incoming: 'text-in',
  outgoing: 'text-out',
  waste: 'text-waste',
  adjustment: 'text-adj',
};

export function MovementBadge({ type }: { type: MovementType }) {
  const Icon = MOVEMENT_ICON[type];
  return (
    <Badge tone={MOVEMENT_TONE[type]}>
      <Icon className="size-3.5" aria-hidden />
      {MOVEMENT_LABELS[type]}
    </Badge>
  );
}

/** Balance shown as the business reads it: rolls first, total meters underneath. */
export function StockFigure({
  product,
  unit,
  total,
  size = 'md',
}: {
  product: Product;
  unit: Unit | undefined;
  total: Milli;
  size?: 'sm' | 'md' | 'lg';
}) {
  const symbol = unit?.symbol ?? '';
  const big = size === 'lg' ? 'text-[28px]' : size === 'md' ? 'text-[17px]' : 'text-[15px]';
  if (product.rollMode === 'fixed' && product.rollLength && total > 0) {
    const { fullRolls, remainder } = rollBreakdown(total, product.rollLength);
    return (
      <div className="min-w-0">
        <div className={cn('font-extrabold text-ink leading-tight num whitespace-nowrap', big)}>
          {fullRolls > 0 ? (
            <>
              {fullRolls} <span className="text-[0.7em] font-bold text-muted">{fullRolls >= 3 && fullRolls <= 10 ? 'لفات' : 'لفة'}</span>
            </>
          ) : null}
          {fullRolls > 0 && remainder > 0 ? <span className="text-faint mx-1">+</span> : null}
          {remainder > 0 ? (
            <>
              {formatMilli(remainder)} <span className="text-[0.7em] font-bold text-muted">{symbol}</span>
            </>
          ) : null}
        </div>
        <div className="text-[12px] text-muted num">
          الإجمالي {formatMilli(total)} {symbol}
        </div>
      </div>
    );
  }
  return (
    <div className="min-w-0">
      <div className={cn('font-extrabold leading-tight num whitespace-nowrap', big, total < 0 ? 'text-waste' : 'text-ink')}>
        {formatMilli(total)} <span className="text-[0.7em] font-bold text-muted">{symbol}</span>
      </div>
      {product.rollMode === 'flexible' ? <div className="text-[12px] text-muted">طول لفة مرن</div> : null}
    </div>
  );
}

/** Level bar comparing balance to minimum stock. */
export function LevelBar({ total, min }: { total: Milli; min: Milli }) {
  if (min <= 0) return <span className="text-[12px] text-faint">بدون حد أدنى</span>;
  const ratio = Math.min(1, total / (min * 3));
  const low = total <= min;
  return (
    <div className="w-full min-w-[90px]">
      <div className="relative h-1.5 rounded-full bg-ink/[0.07] overflow-hidden">
        <div className={cn('absolute inset-y-0 right-0 rounded-full', low ? 'bg-adj' : 'bg-in')} style={{ width: `${Math.max(3, ratio * 100)}%` }} />
        <div className="absolute inset-y-0 w-px bg-ink/40" style={{ right: `${100 / 3}%` }} title="الحد الأدنى" />
      </div>
      <div className={cn('text-[12px] mt-1 font-semibold', low ? 'text-adj' : 'text-muted')}>
        {low ? 'تحت الحد الأدنى' : 'فوق الحد الأدنى'}
      </div>
    </div>
  );
}

/** Product select grouped by category, showing current balance. */
export function ProductSelect({
  value,
  onChange,
  error,
  includeInactive = false,
  label = 'الصنف',
  allowAll,
}: {
  value: string;
  onChange: (id: string) => void;
  error?: string | null;
  includeInactive?: boolean;
  label?: string;
  allowAll?: string;
}) {
  const { data, balances, unitsById } = useInventory();
  const groups = [...data.categories]
    .sort((a, b) => a.order - b.order)
    .map((c) => ({
      category: c,
      products: data.products
        .filter((p) => p.categoryId === c.id && (includeInactive || p.active))
        .sort((a, b) => a.createdAt - b.createdAt),
    }))
    .filter((g) => g.products.length > 0);
  return (
    <Field label={label} error={error} required={!allowAll}>
      {({ id, describedBy, invalid }) => (
        <Select id={id} aria-describedby={describedBy} invalid={invalid} value={value} onChange={(e) => onChange(e.target.value)}>
          {allowAll ? <option value="">{allowAll}</option> : <option value="">اختر الصنف…</option>}
          {groups.map((g) => (
            <optgroup key={g.category.id} label={g.category.name}>
              {g.products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {allowAll ? '' : ` — الرصيد ${formatMilli(balances.get(p.id) ?? 0)} ${unitsById.get(p.unitId)?.symbol ?? ''}`}
                  {!p.active ? ' (موقوف)' : ''}
                </option>
              ))}
            </optgroup>
          ))}
        </Select>
      )}
    </Field>
  );
}

/** Quantity input that understands rolls, meters and the product's own unit. */
export function QuantityEntryFields({
  product,
  unit,
  type,
  state,
  onChange,
  error,
  autoFocus,
}: {
  product: Product;
  unit: Unit | undefined;
  type: MovementType;
  state: EntryState;
  onChange: (next: EntryState) => void;
  error?: string | null;
  autoFocus?: boolean;
}) {
  const methods = availableMethods(product, type);
  const resolved = resolveEntry(product, unit, state);
  const shownError = error ?? (resolved.status === 'error' ? resolved.error : null);
  const symbol = unit?.symbol ?? '';
  const set = (patch: Partial<EntryState>) => onChange({ ...state, ...patch });
  const decimalProps = { inputMode: 'decimal' as const, autoComplete: 'off', dir: 'ltr' as const, className: 'text-right num text-[17px] font-bold' };

  return (
    <div className="flex flex-col gap-3">
      {methods.length > 1 ? (
        <Segmented
          label="طريقة إدخال الكمية"
          value={state.method}
          onChange={(m) => set({ method: m })}
          options={methods.map((m) => ({ value: m.value, label: m.label }))}
        />
      ) : null}

      {state.method === 'base' ? (
        <Field
          label={`الكمية (${unit?.name ?? ''})`}
          required
          error={shownError}
          hint={unit && !unit.allowsFraction ? 'هذه الوحدة تقبل الأعداد الصحيحة فقط.' : 'يمكن إدخال كسور مثل 7.5'}
        >
          {({ id, describedBy, invalid }) => (
            <div className="relative">
              <Input id={id} aria-describedby={describedBy} invalid={invalid} value={state.value} onChange={(e) => set({ value: e.target.value })} placeholder="0" autoFocus={autoFocus} {...decimalProps} />
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[14px] font-bold text-muted pointer-events-none">{symbol}</span>
            </div>
          )}
        </Field>
      ) : null}

      {state.method === 'rolls' ? (
        <Field
          label="عدد اللفات"
          required
          error={shownError}
          hint={`اللفة الواحدة ${formatMilli(product.rollLength ?? 0)} ${symbol}. يمكن إدخال جزء من لفة مثل 0.5`}
        >
          {({ id, describedBy, invalid }) => (
            <div className="relative">
              <Input id={id} aria-describedby={describedBy} invalid={invalid} value={state.rolls} onChange={(e) => set({ rolls: e.target.value })} placeholder="0" autoFocus={autoFocus} {...decimalProps} />
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[14px] font-bold text-muted pointer-events-none">لفة</span>
            </div>
          )}
        </Field>
      ) : null}

      {state.method === 'rollsPlus' ? (
        <div className="grid grid-cols-2 gap-3">
          <Field label="لفات كاملة" error={null}>
            {({ id }) => (
              <Input id={id} value={state.rolls} onChange={(e) => set({ rolls: e.target.value })} placeholder="0" inputMode="numeric" dir="ltr" className="text-right num text-[17px] font-bold" />
            )}
          </Field>
          <Field label={`+ ${unit?.name ?? 'متر'}`} error={null}>
            {({ id }) => (
              <Input id={id} value={state.extra} onChange={(e) => set({ extra: e.target.value })} placeholder="0" {...decimalProps} />
            )}
          </Field>
          {shownError ? (
            <p role="alert" className="col-span-2 text-[13px] font-semibold text-waste -mt-1">
              {shownError}
            </p>
          ) : null}
        </div>
      ) : null}

      {state.method === 'flexRolls' ? (
        <div className="grid grid-cols-2 gap-3">
          <Field label="عدد اللفات" error={null}>
            {({ id }) => (
              <Input id={id} value={state.count} onChange={(e) => set({ count: e.target.value })} placeholder="1" inputMode="numeric" dir="ltr" className="text-right num text-[17px] font-bold" />
            )}
          </Field>
          <Field label="طول كل لفة فعليًا (م)" error={null}>
            {({ id }) => (
              <Input id={id} value={state.lengthEach} onChange={(e) => set({ lengthEach: e.target.value })} placeholder="0" {...decimalProps} />
            )}
          </Field>
          <p className={cn('col-span-2 text-[13px] -mt-1', shownError ? 'text-waste font-semibold' : 'text-muted')} role={shownError ? 'alert' : undefined}>
            {shownError ?? 'طول اللفة في هذا الصنف غير ثابت؛ أدخل الطول الفعلي المستلم.'}
          </p>
        </div>
      ) : null}

      {resolved.status === 'ok' && resolved.summary && !error ? (
        <p className="text-[13px] font-semibold text-ink-3 bg-subtle border border-line rounded-sm px-3 py-2 num">{resolved.summary}</p>
      ) : null}
    </div>
  );
}
