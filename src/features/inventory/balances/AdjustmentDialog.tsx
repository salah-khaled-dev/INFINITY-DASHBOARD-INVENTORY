import { useEffect, useMemo, useRef, useState } from 'react';
import { Dialog, useToast } from '../../../design-system/overlays';
import { Button, cn, Field, Input } from '../../../design-system/primitives';
import { formatQuantity, formatStock } from '../../../lib/calculations/ledger';
import { formatSignedMilli, parseQuantity, type Milli } from '../../../lib/calculations/quantity';
import { newId, prepareMovement } from '../domain/operations';
import { useInventory } from '../InventoryProvider';
import type { Movement, Product } from '../types';

/**
 * Two documented ways to change a balance without editing history:
 *  - stock count: "the shelf actually has X" → adjustment of (X − recorded)
 *  - correction: "movement M should have been Y" → adjustment of the difference, linked to M
 */
export function AdjustmentDialog({
  open,
  onClose,
  product,
  correcting,
}: {
  open: boolean;
  onClose: () => void;
  product: Product | null;
  correcting?: Movement | null;
}) {
  const inv = useInventory();
  const toast = useToast();
  const [value, setValue] = useState('');
  const [reason, setReason] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const formId = useRef(newId());

  useEffect(() => {
    if (open) {
      setValue('');
      setReason('');
      setSubmitted(false);
      formId.current = newId();
    }
  }, [open, product?.id, correcting?.id]);

  const unit = product ? inv.unitsById.get(product.unitId) : undefined;
  const current: Milli = product ? (inv.balances.get(product.id) ?? 0) : 0;
  const parsed = parseQuantity(value, { allowZero: true, allowFraction: unit?.allowsFraction ?? true, label: correcting ? 'الكمية الصحيحة' : 'الرصيد الفعلي' });

  const delta = useMemo(() => {
    if (!parsed.ok) return null;
    if (!correcting) return parsed.value - current;
    // Positive when the corrected movement should have added more stock.
    const sign = correcting.type === 'outgoing' || correcting.type === 'waste' ? -1 : 1;
    return sign * (parsed.value - correcting.quantity);
  }, [parsed, current, correcting]);

  const draft =
    product && delta !== null
      ? {
          id: formId.current,
          productId: product.id,
          type: 'adjustment' as const,
          quantity: delta,
          entry: correcting
            ? { method: 'correction' as const, correctQuantity: parsed.ok ? parsed.value : 0, originalQuantity: correcting.quantity }
            : { method: 'counted' as const, counted: parsed.ok ? parsed.value : 0 },
          occurredAt: Date.now(),
          reasonText: reason,
          notes: '',
          correctsMovementId: correcting?.id ?? null,
        }
      : null;
  const check = draft ? prepareMovement(inv.data, draft) : null;
  const valueError = value.trim() && !parsed.ok ? parsed.error : check && !check.ok && check.field === 'quantity' ? check.error : submitted && !value.trim() ? 'أدخل القيمة.' : null;
  const reasonError = submitted && check && !check.ok && check.field === 'reason' ? check.error : null;

  const save = async () => {
    setSubmitted(true);
    if (!draft || !check?.ok) return;
    setSaving(true);
    const r = await inv.recordMovement(draft);
    setSaving(false);
    if (!r.ok) {
      toast({ tone: 'error', title: 'لم يتم حفظ التسوية', description: r.error });
      return;
    }
    toast({ tone: 'success', title: `تم حفظ التسوية على «${product!.name}»`, description: `الرصيد الآن: ${formatStock(product!, unit, r.after)}` });
    onClose();
  };

  if (!product) return null;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={correcting ? 'تصحيح حركة' : `تسوية رصيد: ${product.name}`}
      description={
        correcting
          ? 'الحركة الأصلية تبقى في السجل كما هي، وتُضاف حركة تسوية موثقة بالفرق.'
          : 'أدخل الرصيد الموجود فعلًا بعد الجرد. يُسجل الفرق كحركة تسوية موثقة، ولا يُعدل أي سجل سابق.'
      }
      footer={
        <>
          <Button variant="dark" onClick={save} loading={saving} disabled={Boolean(valueError) || delta === 0}>
            حفظ التسوية
          </Button>
          <Button variant="ghost" onClick={onClose}>
            إلغاء
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-px bg-line rounded-md overflow-hidden border border-line text-center">
          <div className="bg-subtle p-3">
            <div className="text-[12px] text-muted">{correcting ? 'الكمية المسجلة' : 'الرصيد المسجل'}</div>
            <div className="text-[16px] font-extrabold num">{formatQuantity(correcting ? correcting.quantity : current, unit)}</div>
          </div>
          <div className="bg-subtle p-3">
            <div className="text-[12px] text-muted">الفرق</div>
            <div className={cn('text-[16px] font-extrabold num', delta === null || delta === 0 ? 'text-faint' : delta > 0 ? 'text-in' : 'text-waste')}>
              {delta === null ? '—' : `${formatSignedMilli(delta)} ${unit?.symbol ?? ''}`}
            </div>
          </div>
        </div>
        <Field label={correcting ? `الكمية الصحيحة (${unit?.symbol})` : `الرصيد الفعلي (${unit?.symbol})`} required error={valueError}>
          {({ id, describedBy, invalid }) => (
            <Input id={id} aria-describedby={describedBy} invalid={invalid} value={value} onChange={(e) => setValue(e.target.value)} inputMode="decimal" dir="ltr" className="text-right num text-[17px] font-bold" data-autofocus />
          )}
        </Field>
        <Field label="سبب التسوية" required error={reasonError} hint="مثال: جرد شهري، خطأ في إدخال الكمية">
          {({ id, describedBy, invalid }) => (
            <Input id={id} aria-describedby={describedBy} invalid={invalid} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} />
          )}
        </Field>
      </div>
    </Dialog>
  );
}
