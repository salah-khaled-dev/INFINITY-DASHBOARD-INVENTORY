import { useEffect, useState } from 'react';
import { Lock } from 'lucide-react';
import { Drawer } from '../../design-system/overlays';
import { useToast } from '../../design-system/overlays';
import { Button, Field, Input, Segmented, Select, Textarea } from '../../design-system/primitives';
import { milliToInput, parseQuantity } from '../../lib/calculations/quantity';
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

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={isNew ? 'إضافة صنف' : `تعديل: ${product?.name}`}
      description={isNew ? 'الصنف يُضاف برصيد صفر، إلا إذا أدخلت رصيدًا افتتاحيًا.' : undefined}
      footer={
        <>
          <Button variant="primary" onClick={save} loading={saving}>
            {isNew ? 'إضافة الصنف' : 'حفظ التعديلات'}
          </Button>
          <Button variant="ghost" onClick={onClose}>
            إلغاء
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <Field label="اسم الصنف" required error={errors.name}>
          {({ id, describedBy, invalid }) => (
            <Input id={id} aria-describedby={describedBy} invalid={invalid} value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="مثال: PPF لامع" data-autofocus />
          )}
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="التصنيف" required error={errors.categoryId}>
            {({ id, describedBy, invalid }) => (
              <Select id={id} aria-describedby={describedBy} invalid={invalid} value={form.categoryId} onChange={(e) => set('categoryId', e.target.value)}>
                {data.categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="وحدة القياس" required error={errors.unitId} hint={locked ? 'مقفلة: للصنف حركات' : undefined}>
            {({ id, describedBy, invalid }) => (
              <Select id={id} aria-describedby={describedBy} invalid={invalid} value={form.unitId} disabled={locked} onChange={(e) => set('unitId', e.target.value)}>
                {data.units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} ({u.symbol})
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>

        {isMeter ? (
          <fieldset className="flex flex-col gap-3 rounded-md border border-line p-4">
            <legend className="px-1 text-[13px] font-bold text-ink-2">اللفات</legend>
            <Segmented<RollMode>
              label="نوع اللفة"
              value={form.rollMode}
              onChange={(v) => set('rollMode', v)}
              options={[
                { value: 'fixed', label: 'طول ثابت', disabled: locked && form.rollMode === 'none' },
                { value: 'flexible', label: 'طول مرن', disabled: locked && form.rollMode === 'none' },
                { value: 'none', label: 'بدون لفات', disabled: locked && form.rollMode !== 'none' },
              ]}
            />
            {form.rollMode === 'fixed' ? (
              <Field label="طول اللفة القياسي (م)" required error={errors.rollLength} hint="يُعرض الرصيد كلفات كاملة + المتبقي بالمتر.">
                {({ id, describedBy, invalid }) => (
                  <Input id={id} aria-describedby={describedBy} invalid={invalid} value={form.rollLength} onChange={(e) => set('rollLength', e.target.value)} inputMode="decimal" dir="ltr" className="text-right num" placeholder="15" />
                )}
              </Field>
            ) : form.rollMode === 'flexible' ? (
              <p className="text-[13px] text-muted leading-relaxed">كل لفة لها طول مختلف. يُعرض الرصيد بالمتر فقط، ويُدخل الوارد بالمتر أو بعدد اللفات وطولها الفعلي.</p>
            ) : (
              <p className="text-[13px] text-muted">يُعرض الرصيد بالمتر فقط.</p>
            )}
          </fieldset>
        ) : null}

        <div className="grid grid-cols-2 gap-3">
          <Field label={`الحد الأدنى (${unit?.symbol ?? ''})`} error={errors.minStock} hint="0 = بدون تنبيه">
            {({ id, describedBy, invalid }) => (
              <Input id={id} aria-describedby={describedBy} invalid={invalid} value={form.minStock} onChange={(e) => set('minStock', e.target.value)} inputMode="decimal" dir="ltr" className="text-right num" placeholder="0" />
            )}
          </Field>
          <Field label="الحالة">
            {({ id }) => (
              <label htmlFor={id} className="flex items-center gap-2.5 h-11 px-3 rounded-md border border-line-strong cursor-pointer">
                <input id={id} type="checkbox" checked={form.active} onChange={(e) => set('active', e.target.checked)} className="size-4 accent-[#0f172a]" />
                <span className="text-[14px] font-bold">{form.active ? 'نشط' : 'موقوف'}</span>
              </label>
            )}
          </Field>
        </div>

        <Field label="ملاحظات" hint="اختياري، مثل المورد أو مواصفات الفيلم">
          {({ id, describedBy }) => <Textarea id={id} aria-describedby={describedBy} value={form.notes} onChange={(e) => set('notes', e.target.value)} rows={2} maxLength={300} />}
        </Field>

        {isNew ? (
          <div className="rounded-md border border-line bg-subtle p-4 flex flex-col gap-3">
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input type="checkbox" checked={withOpening} onChange={(e) => setWithOpening(e.target.checked)} className="size-4 accent-[#0f172a]" />
              <span className="text-[14px] font-extrabold text-ink">إدخال رصيد افتتاحي</span>
            </label>
            <p className="text-[13px] text-muted -mt-1">الكمية الموجودة فعلًا في المستودع عند إضافة الصنف.</p>
            {withOpening ? (
              <>
                <QuantityEntryFields product={provisional} unit={unit} type="opening" state={opening} onChange={setOpening} error={errors.opening} />
                <Field label="تاريخ الرصيد">
                  {({ id }) => <Input id={id} type="datetime-local" value={openingAt} onChange={(e) => setOpeningAt(e.target.value)} className="num" />}
                </Field>
              </>
            ) : null}
          </div>
        ) : locked ? (
          <p className="flex items-start gap-2 text-[13px] text-muted leading-relaxed">
            <Lock className="size-4 shrink-0 mt-0.5" /> للصنف حركات مسجلة، لذلك لا يمكن تغيير وحدته. لتعديل رصيده استخدم «تسوية» من شاشة الأرصدة.
          </p>
        ) : null}
      </div>
    </Drawer>
  );
}
