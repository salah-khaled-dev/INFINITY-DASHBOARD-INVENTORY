import { useEffect, useState, type ReactNode } from 'react';
import { Lock, Plus } from 'lucide-react';
import { Drawer } from '../../design-system/overlays';
import { useToast } from '../../design-system/overlays';
import { Button, cn, Field, Input, Select, Textarea } from '../../design-system/primitives';
import { formatMilli, milliToInput, parseQuantity } from '../../lib/calculations/quantity';
import { fromDateTimeInput, toDateTimeInput } from '../../lib/dates';
import { QuantityEntryFields } from '../inventory/components/shared';
import { defaultMethod, EMPTY_ENTRY, resolveEntry, type EntryState } from '../inventory/domain/entry';
import { productHasMovements } from '../inventory/domain/operations';
import { useInventory } from '../inventory/InventoryProvider';
import type { Product, RollMode } from '../inventory/types';

interface FormState {
  name: string;
  categoryId: string;
  unitId: string;
  rollMode: RollMode;
  rollLength: string;
  minStock: string;
  active: boolean;
  notes: string;
}

export function ProductDrawer({ open, product, onClose }: { open: boolean; product: Product | null; onClose: () => void }) {
  const inv = useInventory();
  const { data, meterUnitId } = inv;
  const toast = useToast();
  const isNew = !product;
  const locked = product ? productHasMovements(data, product.id) : false;

  const initial = (): FormState => ({
    name: product?.name ?? '',
    categoryId: product?.categoryId ?? data.categories[0]?.id ?? '',
    unitId: product?.unitId ?? meterUnitId,
    rollMode: product?.rollMode ?? 'none',
    rollLength: product?.rollLength ? milliToInput(product.rollLength) : '',
    minStock: product?.minStock ? milliToInput(product.minStock) : '',
    active: product?.active ?? true,
    notes: product?.notes ?? '',
  });

  const [form, setForm] = useState<FormState>(initial);
  const [errors, setErrors] = useState<Partial<Record<keyof FormState | 'opening', string>>>({});
  const [withOpening, setWithOpening] = useState(false);
  const [opening, setOpening] = useState<EntryState>(EMPTY_ENTRY);
  const [openingAt, setOpeningAt] = useState(() => toDateTimeInput(Date.now()));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setForm(initial());
      setErrors({});
      setWithOpening(false);
      setOpening(EMPTY_ENTRY);
      setOpeningAt(toDateTimeInput(Date.now()));
    }
    // reset when opened for another product
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, product?.id]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));
  const unit = data.units.find((u) => u.id === form.unitId);
  const isMeter = form.unitId === meterUnitId;

  // A provisional product so the opening-balance input understands rolls.
  const rollLengthParsed = parseQuantity(form.rollLength, { label: 'طول اللفة' });
  const provisional: Product = {
    id: product?.id ?? 'new',
    name: form.name,
    categoryId: form.categoryId,
    unitId: form.unitId,
    rollMode: isMeter ? form.rollMode : 'none',
    rollLength: isMeter && form.rollMode === 'fixed' && rollLengthParsed.ok ? rollLengthParsed.value : null,
    minStock: 0,
    active: true,
    notes: '',
    createdAt: 0,
    updatedAt: 0,
  };

  useEffect(() => {
    setOpening((s) => ({ ...EMPTY_ENTRY, method: defaultMethod(provisional, 'opening'), value: s.value }));
    // when roll configuration changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.unitId, form.rollMode, provisional.rollLength]);

  const save = async () => {
    const nextErrors: typeof errors = {};
    const rollMode: RollMode = isMeter ? form.rollMode : 'none';
    let rollLength: number | null = null;
    if (rollMode === 'fixed') {
      if (!rollLengthParsed.ok) nextErrors.rollLength = rollLengthParsed.error;
      else rollLength = rollLengthParsed.value;
    }
    let minStock = 0;
    if (form.minStock.trim()) {
      const r = parseQuantity(form.minStock, { label: 'الحد الأدنى', allowZero: true, allowFraction: unit?.allowsFraction ?? true });
      if (!r.ok) nextErrors.minStock = r.error;
      else minStock = r.value;
    }
    let openingInput = null;
    if (isNew && withOpening) {
      const resolved = resolveEntry(provisional, unit, opening);
      const at = fromDateTimeInput(openingAt);
      if (resolved.status === 'empty') nextErrors.opening = 'أدخل كمية الرصيد الافتتاحي أو ألغِ خيار الرصيد الافتتاحي.';
      else if (resolved.status === 'error') nextErrors.opening = resolved.error;
      else if (at === null) nextErrors.opening = 'حدد تاريخ الرصيد الافتتاحي.';
      else openingInput = { quantity: resolved.quantity, entry: resolved.entry, occurredAt: at };
    }
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;

    const input = {
      name: form.name,
      categoryId: form.categoryId,
      unitId: form.unitId,
      rollMode,
      rollLength,
      minStock,
      active: form.active,
      notes: form.notes,
    };
    setSaving(true);
    const result = isNew ? await inv.createProduct(input, openingInput) : await inv.updateProduct(product!.id, input);
    setSaving(false);
    if (!result.ok) {
      if (result.field) setErrors({ [result.field]: result.error });
      else toast({ tone: 'error', title: 'لم يتم الحفظ', description: result.error });
      return;
    }
    toast({ tone: 'success', title: isNew ? `تمت إضافة «${result.value.name}»` : `تم حفظ تعديلات «${result.value.name}»` });
    onClose();
  };

  /* ---- inline category creation (an empty catalog must not block adding the first product) ---- */
  const noCategories = data.categories.length === 0;
  const [addingCategory, setAddingCategory] = useState(false);
  const [newCategory, setNewCategory] = useState('');
  const [categoryError, setCategoryError] = useState<string | null>(null);
  const [savingCategory, setSavingCategory] = useState(false);
  useEffect(() => {
    if (open) {
      setAddingCategory(false);
      setNewCategory('');
      setCategoryError(null);
    }
  }, [open]);
  const showCategoryInput = addingCategory || noCategories;
  const createCategory = async () => {
    setSavingCategory(true);
    const r = await inv.saveCategory({ name: newCategory });
    setSavingCategory(false);
    if (!r.ok) return setCategoryError(r.error);
    set('categoryId', r.value.id);
    setErrors((e) => ({ ...e, categoryId: undefined }));
    setAddingCategory(false);
    setNewCategory('');
    setCategoryError(null);
  };

  /* ---- live summary of what is being created ---- */
  const category = data.categories.find((c) => c.id === form.categoryId);
  const resolvedOpening = isNew && withOpening ? resolveEntry(provisional, unit, opening) : null;
  const rollSummary = !isMeter
    ? null
    : form.rollMode === 'fixed'
      ? provisional.rollLength
        ? `لفة ${formatMilli(provisional.rollLength)} م`
        : 'لفة بطول ثابت'
      : form.rollMode === 'flexible'
        ? 'لفات بأطوال مختلفة'
        : 'بالمتر فقط';
  const minParsed = form.minStock.trim() ? parseQuantity(form.minStock, { allowZero: true }) : null;

  return (
    <Drawer
      open={open}
      onClose={onClose}
      width="max-w-[560px]"
      title={isNew ? 'إضافة صنف' : `تعديل: ${product?.name}`}
      description={isNew ? 'الصنف يُضاف برصيد صفر، إلا إذا أدخلت رصيدًا افتتاحيًا.' : undefined}
      footer={
        <>
          <Button variant="primary" size="lg" onClick={save} loading={saving} className="flex-1 sm:flex-none sm:min-w-44">
            {isNew ? 'إضافة الصنف' : 'حفظ التعديلات'}
          </Button>
          <Button variant="ghost" size="lg" onClick={onClose}>
            إلغاء
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-7">
        {/* Shelf tag: the product as it will appear, updated while typing */}
        <div aria-live="polite" className="relative overflow-hidden rounded-[12px] bg-ink text-white px-4 py-3.5 shadow-raised">
          <span className="absolute inset-y-0 start-0 w-1.5 bg-brand" aria-hidden />
          <p className={cn('text-[17px] font-extrabold leading-snug truncate', !form.name.trim() && 'text-white/40')}>{form.name.trim() || 'اسم الصنف'}</p>
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[12px] font-bold">
            <TagChip>{category?.name ?? 'بدون تصنيف'}</TagChip>
            <TagChip>{unit ? `${unit.name} (${unit.symbol})` : 'اختر الوحدة'}</TagChip>
            {rollSummary ? <TagChip>{rollSummary}</TagChip> : null}
            {minParsed?.ok && minParsed.value > 0 ? <TagChip>تنبيه عند {formatMilli(minParsed.value)} {unit?.symbol}</TagChip> : null}
            <span className={cn('ms-auto inline-flex items-center gap-1.5 rounded-full px-2 py-0.5', form.active ? 'text-brand' : 'text-white/50')}>
              <span className={cn('size-1.5 rounded-full', form.active ? 'bg-brand' : 'bg-white/40')} aria-hidden />
              {form.active ? 'نشط' : 'موقوف'}
            </span>
          </div>
          {resolvedOpening?.status === 'ok' ? (
            <p className="mt-2.5 border-t border-white/10 pt-2 text-[12.5px] text-white/70">
              رصيد افتتاحي <span className="num font-extrabold text-white">{formatMilli(resolvedOpening.quantity)} {unit?.symbol}</span>
            </p>
          ) : null}
        </div>

        <FormSection title="البيانات الأساسية">
          <Field label="اسم الصنف" required error={errors.name}>
            {({ id, describedBy, invalid }) => (
              <Input id={id} aria-describedby={describedBy} invalid={invalid} value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="مثال: PPF لامع" data-autofocus />
            )}
          </Field>

          <div className="flex flex-col gap-1.5">
            {showCategoryInput ? (
              <Field
                label={noCategories ? 'التصنيف' : 'تصنيف جديد'}
                required
                error={categoryError ?? errors.categoryId}
                hint={noCategories ? 'لا توجد تصنيفات بعد. اكتب اسم أول تصنيف، مثل «أفلام الحماية».' : undefined}
              >
                {({ id, describedBy, invalid }) => (
                  <div className="flex gap-2">
                    <Input
                      id={id}
                      aria-describedby={describedBy}
                      invalid={invalid}
                      value={newCategory}
                      onChange={(e) => setNewCategory(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void createCategory();
                        }
                      }}
                      placeholder="اسم التصنيف"
                    />
                    <Button variant="dark" onClick={() => void createCategory()} loading={savingCategory} icon={Plus} className="h-11 shrink-0">
                      إضافة التصنيف
                    </Button>
                    {!noCategories ? (
                      <Button variant="ghost" onClick={() => setAddingCategory(false)} className="h-11 shrink-0">
                        إلغاء
                      </Button>
                    ) : null}
                  </div>
                )}
              </Field>
            ) : (
              <Field label="التصنيف" required error={errors.categoryId}>
                {({ id, describedBy, invalid }) => (
                  <div className="flex gap-2">
                    <Select id={id} aria-describedby={describedBy} invalid={invalid} value={form.categoryId} onChange={(e) => set('categoryId', e.target.value)}>
                      {data.categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </Select>
                    <Button variant="secondary" icon={Plus} onClick={() => setAddingCategory(true)} className="h-11 shrink-0">
                      تصنيف جديد
                    </Button>
                  </div>
                )}
              </Field>
            )}
          </div>
        </FormSection>

        <FormSection title="وحدة القياس" note={locked ? 'مقفلة لأن للصنف حركات مسجلة.' : 'الوحدة التي يُسجَّل بها الرصيد والحركات.'}>
          <div role="radiogroup" aria-label="وحدة القياس" className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {data.units.map((u) => {
              const selected = form.unitId === u.id;
              return (
                <button
                  key={u.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={locked && !selected}
                  onClick={() => set('unitId', u.id)}
                  className={cn(
                    'flex items-center justify-between gap-2 h-12 rounded-[10px] border px-3 text-start transition-[border-color,box-shadow,background-color] cursor-pointer',
                    'focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ink/15 disabled:cursor-not-allowed disabled:opacity-45',
                    selected ? 'border-ink bg-surface shadow-[inset_0_0_0_1px_var(--color-ink)]' : 'border-line-strong bg-surface hover:border-faint',
                  )}
                >
                  <span className="text-[14px] font-bold text-ink truncate">{u.name}</span>
                  <span className={cn('shrink-0 rounded-[6px] px-1.5 py-0.5 text-[12px] font-bold', selected ? 'bg-brand text-ink' : 'bg-subtle text-muted')}>{u.symbol}</span>
                </button>
              );
            })}
          </div>
          {errors.unitId ? <p role="alert" className="text-[13px] font-semibold text-waste">{errors.unitId}</p> : null}
        </FormSection>

        {isMeter ? (
          <FormSection title="اللفات" note="كيف يُعرض رصيد هذا الصنف ويُدخل الوارد.">
            <div role="radiogroup" aria-label="نوع اللفة" className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {ROLL_OPTIONS.map((opt) => {
                const selected = form.rollMode === opt.value;
                const disabled = locked && (opt.value === 'none' ? form.rollMode !== 'none' : form.rollMode === 'none');
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={opt.label}
                    disabled={disabled}
                    onClick={() => set('rollMode', opt.value)}
                    className={cn(
                      'flex flex-col items-start gap-0.5 rounded-[10px] border p-3 text-start transition-[border-color,box-shadow] cursor-pointer',
                      'focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ink/15 disabled:cursor-not-allowed disabled:opacity-45',
                      selected ? 'border-ink shadow-[inset_0_0_0_1px_var(--color-ink)]' : 'border-line-strong hover:border-faint',
                    )}
                  >
                    <span className="flex w-full items-center justify-between text-[14px] font-extrabold text-ink">
                      {opt.label}
                      <span className={cn('size-4 rounded-full border-2 grid place-items-center', selected ? 'border-ink' : 'border-line-strong')} aria-hidden>
                        {selected ? <span className="size-2 rounded-full bg-ink" /> : null}
                      </span>
                    </span>
                    <span className="text-[12.5px] text-muted leading-snug">{opt.description}</span>
                  </button>
                );
              })}
            </div>
            {form.rollMode === 'fixed' ? (
              <Field label="طول اللفة القياسي" required error={errors.rollLength} hint="يُعرض الرصيد كلفات كاملة + المتبقي بالمتر.">
                {({ id, describedBy, invalid }) => (
                  <SuffixInput suffix="م">
                    <Input id={id} aria-describedby={describedBy} invalid={invalid} value={form.rollLength} onChange={(e) => set('rollLength', e.target.value)} inputMode="decimal" dir="ltr" className="text-right num ps-12" placeholder="15" />
                  </SuffixInput>
                )}
              </Field>
            ) : null}
          </FormSection>
        ) : null}

        <FormSection title="التنبيه والحالة">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="الحد الأدنى للتنبيه" error={errors.minStock} hint="اتركه فارغًا أو 0 لإيقاف التنبيه.">
              {({ id, describedBy, invalid }) => (
                <SuffixInput suffix={unit?.symbol ?? ''}>
                  <Input id={id} aria-describedby={describedBy} invalid={invalid} value={form.minStock} onChange={(e) => set('minStock', e.target.value)} inputMode="decimal" dir="ltr" className="text-right num ps-14" placeholder="0" />
                </SuffixInput>
              )}
            </Field>
            <div className="flex flex-col gap-1.5">
              <span className="text-[13px] font-bold text-ink-2">الحالة</span>
              <Switch checked={form.active} onChange={(v) => set('active', v)} label="الصنف نشط" description={form.active ? 'يظهر في الوارد والخارج' : 'موقوف: لا تُسجل له حركات'} />
            </div>
          </div>
          <Field label="ملاحظات" hint="اختياري، مثل المورد أو مواصفات الفيلم.">
            {({ id, describedBy }) => <Textarea id={id} aria-describedby={describedBy} value={form.notes} onChange={(e) => set('notes', e.target.value)} rows={2} maxLength={300} className="resize-none" />}
          </Field>
        </FormSection>

        {isNew ? (
          <div className={cn('rounded-[12px] border transition-colors', withOpening ? 'border-ink/20 bg-subtle' : 'border-line')}>
            <div className="p-3.5">
              <Switch checked={withOpening} onChange={setWithOpening} label="إدخال رصيد افتتاحي" description="الكمية الموجودة فعلًا في المستودع الآن." />
            </div>
            {withOpening ? (
              <div className="flex flex-col gap-4 border-t border-line px-3.5 pt-4 pb-4">
                <QuantityEntryFields product={provisional} unit={unit} type="opening" state={opening} onChange={setOpening} error={errors.opening} />
                <Field label="تاريخ الرصيد">
                  {({ id }) => <Input id={id} type="datetime-local" value={openingAt} onChange={(e) => setOpeningAt(e.target.value)} className="num" />}
                </Field>
              </div>
            ) : null}
          </div>
        ) : locked ? (
          <p className="flex items-start gap-2 rounded-[10px] bg-subtle p-3 text-[13px] text-muted leading-relaxed">
            <Lock className="size-4 shrink-0 mt-0.5" /> للصنف حركات مسجلة، لذلك لا يمكن تغيير وحدته. لتعديل رصيده استخدم «تسوية» من شاشة الأرصدة.
          </p>
        ) : null}
      </div>
    </Drawer>
  );
}

const ROLL_OPTIONS: Array<{ value: RollMode; label: string; description: string }> = [
  { value: 'fixed', label: 'طول ثابت', description: 'كل اللفات بطول واحد. الرصيد لفات + متبقي.' },
  { value: 'flexible', label: 'طول مرن', description: 'لكل لفة طولها. الرصيد بالمتر.' },
  { value: 'none', label: 'بدون لفات', description: 'بالمتر فقط.' },
];

function FormSection({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3.5">
      <header>
        <h3 className="text-[15px] font-extrabold text-ink">{title}</h3>
        {note ? <p className="text-[12.5px] text-muted mt-0.5">{note}</p> : null}
      </header>
      {children}
    </section>
  );
}

function TagChip({ children }: { children: ReactNode }) {
  return <span className="inline-flex items-center rounded-[6px] bg-white/10 px-2 py-0.5 text-white/85">{children}</span>;
}

/** Puts the unit symbol inside the field, on the left (the number's end in RTL forms). */
function SuffixInput({ suffix, children }: { suffix: string; children: ReactNode }) {
  return (
    <div className="relative">
      {children}
      {suffix ? (
        <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-[13px] font-bold text-muted" aria-hidden>
          {suffix}
        </span>
      ) : null}
    </div>
  );
}

function Switch({ checked, onChange, label, description }: { checked: boolean; onChange: (value: boolean) => void; label: string; description?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="group flex w-full items-center gap-3 rounded-[10px] text-start cursor-pointer focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ink/15"
    >
      <span className={cn('relative h-6 w-10 shrink-0 rounded-full transition-colors', checked ? 'bg-ink' : 'bg-line-strong')} aria-hidden>
        <span
          className={cn(
            'absolute top-0.5 size-5 rounded-full bg-surface shadow-[0_1px_2px_rgb(15_23_42/0.25)] transition-[inset-inline-start] duration-150',
            checked ? 'start-[18px]' : 'start-0.5',
          )}
        >
          {checked ? <span className="absolute inset-[6px] rounded-full bg-brand" /> : null}
        </span>
      </span>
      <span className="min-w-0 leading-snug">
        <span className="block text-[14px] font-extrabold text-ink">{label}</span>
        {description ? <span className="block text-[12.5px] text-muted">{description}</span> : null}
      </span>
    </button>
  );
}
