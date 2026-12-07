import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, CheckCircle2, History, PackageSearch, ShieldCheck } from 'lucide-react';
import { href } from '../../../app/router';
import { Badge, Button, cn, EmptyState, Field, Input, PageHeader, Panel } from '../../../design-system/primitives';
import { Dialog, useToast } from '../../../design-system/overlays';
import { buildLedger, formatQuantity, formatStock } from '../../../lib/calculations/ledger';
import { formatSignedMilli, type Milli } from '../../../lib/calculations/quantity';
import { fromDateTimeInput, fullDate, shortDate, timeOfDay, toDateTimeInput } from '../../../lib/dates';
import { defaultMethod, describeEntry, EMPTY_ENTRY, resolveEntry, type EntryState } from '../domain/entry';
import { newId, prepareMovement } from '../domain/operations';
import { useInventory } from '../InventoryProvider';
import { MovementBadge, ProductSelect, QuantityEntryFields, StockFigure } from '../components/shared';
import { RollStrip } from '../components/StockBars';
import { MOVEMENT_LABELS, MOVEMENT_STATUS_LABELS, WASTE_REASON_LABELS, type WasteReason } from '../types';

type OperationType = 'incoming' | 'outgoing' | 'waste';

const COPY: Record<
  OperationType,
  { title: string; description: string; submit: string; saved: string; accent: string; button: 'in' | 'out' | 'waste' }
> = {
  incoming: {
    title: 'تسجيل وارد',
    description: 'أضف ما استلمته للمخزون: لفة كاملة، جزء من لفة، أو كمية بالمتر أو بأي وحدة.',
    submit: 'حفظ الوارد',
    saved: 'تم حفظ الوارد',
    accent: 'border-t-in',
    button: 'in',
  },
  outgoing: {
    title: 'تسجيل خارج',
    description: 'سجّل المواد المسحوبة من المخزون للاستخدام في العمل.',
    submit: 'حفظ الخارج',
    saved: 'تم حفظ الخارج',
    accent: 'border-t-out',
    button: 'out',
  },
  waste: {
    title: 'تسجيل هالك',
    description: 'سجّل المواد التالفة أو المهدرة وسببها. الهالك يظهر منفصلًا عن الخارج في كل التقارير.',
    submit: 'حفظ الهالك',
    saved: 'تم حفظ الهالك',
    accent: 'border-t-waste',
    button: 'waste',
  },
};

const REASONS: WasteReason[] = ['wrong_cut', 'material_damage', 'material_defect', 'other'];

interface SavedReceipt {
  productName: string;
  quantity: string;
  before: string;
  after: string;
}

export function OperationPage({ type, initialProductId }: { type: OperationType; initialProductId: string | null }) {
  const inv = useInventory();
  const { data, balances, productsById, unitsById } = inv;
  const toast = useToast();
  const copy = COPY[type];

  const [productId, setProductId] = useState(() =>
    initialProductId && productsById.get(initialProductId)?.active ? initialProductId : '',
  );
  const product = productId ? productsById.get(productId) : undefined;
  const unit = product ? unitsById.get(product.unitId) : undefined;
  const [entry, setEntry] = useState<EntryState>(EMPTY_ENTRY);
  const [occurredAt, setOccurredAt] = useState(() => toDateTimeInput(Date.now()));
  const [dateTouched, setDateTouched] = useState(false);
  const [reason, setReason] = useState<WasteReason | null>(null);
  const [reasonText, setReasonText] = useState('');
  const [notes, setNotes] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [receipt, setReceipt] = useState<SavedReceipt | null>(null);
  const [reviewing, setReviewing] = useState(false);
  // One id per form: a double click or a retry can never post the same movement twice.
  const formId = useRef(newId());
  const postingLock = useRef(false);

  // Keep the time current until the user changes it on purpose.
  useEffect(() => {
    if (dateTouched) return;
    const t = window.setInterval(() => setOccurredAt(toDateTimeInput(Date.now())), 30_000);
    return () => window.clearInterval(t);
  }, [dateTouched]);

  useEffect(() => {
    if (product) setEntry({ ...EMPTY_ENTRY, method: defaultMethod(product, type) });
    // only when the product changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId]);

  const resolved = product ? resolveEntry(product, unit, entry) : { status: 'empty' as const };
  const occurredMs = fromDateTimeInput(occurredAt);

  const draft = useMemo(() => {
    if (!product || resolved.status !== 'ok' || occurredMs === null) return null;
    return {
      id: formId.current,
      productId: product.id,
      type,
      quantity: resolved.quantity,
      entry: resolved.entry,
      occurredAt: occurredMs,
      wasteReason: type === 'waste' ? reason : null,
      reasonText: type === 'waste' && reason === 'other' ? reasonText : '',
      notes,
    };
  }, [product, resolved, occurredMs, type, reason, reasonText, notes]);

  // Live validation (pure, no saving).
  const preview = draft ? prepareMovement(data, draft) : null;
  const liveQuantityError = preview && !preview.ok && preview.field === 'quantity' && preview.code !== 'duplicate' ? preview.error : null;

  const currentBalance: Milli = product ? (balances.get(product.id) ?? 0) : 0;

  const errors = {
    product: submitted && !product ? 'اختر الصنف.' : null,
    quantity:
      liveQuantityError ??
      (submitted && resolved.status === 'empty' ? 'أدخل الكمية.' : null) ??
      (submitted && preview && !preview.ok && preview.field === undefined ? preview.error : null),
    date:
      occurredMs === null
        ? submitted
          ? 'حدد التاريخ والوقت.'
          : null
        : preview && !preview.ok && preview.field === 'date'
          ? preview.error
          : null,
    reason: submitted && preview && !preview.ok && preview.field === 'reason' ? preview.error : submitted && type === 'waste' && !reason ? 'اختر سبب الهالك.' : null,
  };

  const recent = useMemo(() => {
    if (!product) return [];
    return buildLedger(data.movements.filter((m) => m.productId === product.id)).reverse().slice(0, 5);
  }, [data.movements, product]);

  /** Step 1: validate the draft and open the review. Nothing is stored yet. */
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (!draft || saving || !preview?.ok) return;
    setReviewing(true);
  };

  /** Step 2: post after explicit confirmation. Stock changes only when storage confirms. */
  const confirmPost = async () => {
    if (!draft || postingLock.current) return;
    postingLock.current = true;
    setSaving(true);
    // The time field holds whole minutes. When the user left it on "now", post the exact
    // moment instead, so a movement is never ordered before one recorded seconds earlier
    // in the same minute (e.g. an adjustment), which could wrongly reject it for low stock.
    const result = await inv.recordMovement(dateTouched ? draft : { ...draft, occurredAt: Date.now() });
    setSaving(false);
    postingLock.current = false;
    setReviewing(false);
    if (!result.ok) {
      toast({ tone: 'error', title: 'لم يتم اعتماد الحركة — الرصيد لم يتغير', description: result.error });
      return;
    }
    if (result.duplicate && receipt) return; // the same submission arrived twice: already confirmed on screen
    const p = productsById.get(result.movement.productId)!;
    const u = unitsById.get(p.unitId);
    const saved: SavedReceipt = {
      productName: p.name,
      quantity: formatQuantity(result.movement.quantity, u),
      before: formatStock(p, u, result.before),
      after: formatStock(p, u, result.after),
    };
    setReceipt(saved);
    toast({ tone: 'success', title: `${copy.saved}: ${saved.quantity} من ${saved.productName}`, description: `الرصيد الآن: ${saved.after}` });
    formId.current = newId();
    setEntry({ ...EMPTY_ENTRY, method: defaultMethod(p, type) });
    setNotes('');
    setReasonText('');
    setReason(null);
    setSubmitted(false);
    if (!dateTouched) setOccurredAt(toDateTimeInput(Date.now()));
  };

  const afterBalance = preview?.ok ? preview.after : null;
  const rejection = preview && !preview.ok && preview.code !== 'duplicate' && (preview.field === 'quantity' || submitted) ? preview.error : null;
  const draftState: 'draft' | 'rejected' | null = !product ? null : rejection ? 'rejected' : 'draft';

  return (
    <div>
      <PageHeader
        title={copy.title}
        description={copy.description}
        actions={
          <a href={href('movements', { type })} className="inline-flex items-center gap-1.5 text-[14px] font-bold text-ink-3 hover:text-ink">
            <History className="size-4" /> سجل {type === 'incoming' ? 'الوارد' : type === 'outgoing' ? 'الخارج' : 'الهالك'}
          </a>
        }
      />

      <div className="grid gap-5 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] items-start">
        <form onSubmit={onSubmit} noValidate className={cn('bg-surface border border-line rounded-lg border-t-4 p-5 sm:p-6 flex flex-col gap-5', copy.accent)}>
          <ProductSelect value={productId} onChange={setProductId} error={errors.product} />

          {product ? (
            <QuantityEntryFields
              key={product.id}
              product={product}
              unit={unit}
              type={type}
              state={entry}
              onChange={setEntry}
              error={errors.quantity}
              autoFocus={!initialProductId}
            />
          ) : null}

          {type === 'waste' ? (
            <fieldset className="flex flex-col gap-2">
              <legend className="text-[13px] font-bold text-ink-2 mb-1.5">
                سبب الهالك<span className="text-waste ms-0.5">*</span>
              </legend>
              <div className="grid grid-cols-2 gap-2">
                {REASONS.map((r) => (
                  <label
                    key={r}
                    className={cn(
                      'flex items-center gap-2.5 h-12 px-3 rounded-md border cursor-pointer text-[14px] font-bold transition-colors',
                      reason === r ? 'border-waste bg-waste-soft text-waste' : 'border-line-strong hover:border-faint text-ink-2',
                    )}
                  >
                    <input type="radio" name="waste-reason" value={r} checked={reason === r} onChange={() => setReason(r)} className="accent-[#c0262d] size-4" />
                    {WASTE_REASON_LABELS[r]}
                  </label>
                ))}
              </div>
              {reason === 'other' ? (
                <Field label="وصف السبب" required error={errors.reason} className="mt-1">
                  {({ id, describedBy, invalid }) => (
                    <Input id={id} aria-describedby={describedBy} invalid={invalid} value={reasonText} onChange={(e) => setReasonText(e.target.value)} placeholder="مثال: تلف أثناء النقل" />
                  )}
                </Field>
              ) : errors.reason ? (
                <p role="alert" className="text-[13px] font-semibold text-waste">
                  {errors.reason}
                </p>
              ) : null}
            </fieldset>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="التاريخ والوقت" required error={errors.date} hint={dateTouched ? 'تاريخ مخصص' : 'الآن (يتحدث تلقائيًا)'}>
              {({ id, describedBy, invalid }) => (
                <Input
                  id={id}
                  type="datetime-local"
                  aria-describedby={describedBy}
                  invalid={invalid}
                  value={occurredAt}
                  max={toDateTimeInput(Date.now() + 60_000)}
                  onChange={(e) => {
                    setDateTouched(true);
                    setOccurredAt(e.target.value);
                  }}
                  className="num"
                />
              )}
            </Field>
            <Field label="ملاحظات" hint="اختياري">
              {({ id, describedBy }) => (
                <Input id={id} aria-describedby={describedBy} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={type === 'outgoing' ? 'مثال: سيارة العميل / رقم الطلب' : 'اختياري'} maxLength={300} />
              )}
            </Field>
          </div>

          {draftState ? (
            <p className="flex flex-wrap items-center gap-2 text-[13px] text-muted" data-testid="movement-draft-state">
              <Badge tone={draftState === 'rejected' ? 'waste' : 'neutral'}>{MOVEMENT_STATUS_LABELS[draftState]}</Badge>
              {draftState === 'rejected' ? 'لا يمكن اعتمادها بهذه البيانات، ولن تؤثر على الرصيد.' : 'لم تُعتمد بعد ولا تؤثر على الرصيد حتى تراجعها وتعتمدها.'}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Button type="submit" variant={copy.button} size="lg" loading={saving} disabled={Boolean(liveQuantityError)} className="min-w-[170px] max-sm:w-full">
              {copy.submit}
            </Button>
            {product && afterBalance !== null ? (
              <span className="text-[14px] text-muted">
                الرصيد بعد الحفظ: <strong className="text-ink num">{formatStock(product, unit, afterBalance)}</strong>
              </span>
            ) : null}
          </div>
        </form>

        <Dialog
          open={reviewing && Boolean(product && draft && preview?.ok)}
          onClose={() => !saving && setReviewing(false)}
          title={`مراجعة ${MOVEMENT_LABELS[type]} قبل الاعتماد`}
          description="بعد الاعتماد تُسجل الحركة نهائيًا في سجل المخزون ولا تُعدل ولا تُحذف؛ أي تصحيح يتم بحركة تسوية موثقة."
          footer={
            <>
              <Button variant={copy.button} icon={ShieldCheck} onClick={confirmPost} loading={saving}>
                اعتماد الحركة
              </Button>
              <Button variant="ghost" onClick={() => setReviewing(false)} disabled={saving}>
                رجوع للتعديل
              </Button>
            </>
          }
        >
          {product && draft && preview?.ok ? (
            <dl className="grid grid-cols-2 gap-px bg-line border border-line rounded-md overflow-hidden text-[14px]" data-testid="movement-review">
              <ReviewCell label="الصنف" value={product.name} wide />
              <ReviewCell label="نوع الحركة" value={MOVEMENT_LABELS[type]} />
              <ReviewCell label="الكمية" value={`${formatQuantity(draft.quantity, unit)}${describeEntry(draft.entry, unit) ? ` (${describeEntry(draft.entry, unit)})` : ''}`} />
              <ReviewCell label="التاريخ والوقت" value={`${fullDate(draft.occurredAt)}، ${timeOfDay(draft.occurredAt)}`} wide />
              {type === 'waste' && reason ? (
                <ReviewCell label="سبب الهالك" value={`${WASTE_REASON_LABELS[reason]}${reason === 'other' && reasonText.trim() ? ` — ${reasonText.trim()}` : ''}`} wide />
              ) : null}
              {notes.trim() ? <ReviewCell label="ملاحظات" value={notes.trim()} wide /> : null}
              <ReviewCell label="الرصيد قبل" value={formatStock(product, unit, preview.before)} />
              <ReviewCell label="الرصيد بعد" value={formatStock(product, unit, preview.after)} strong />
            </dl>
          ) : null}
        </Dialog>

        <aside className="flex flex-col gap-5 min-w-0">
          {receipt ? (
            <div className="rounded-lg border border-in/30 bg-in-soft p-4 animate-[ib-pop_200ms_ease-out]" role="status">
              <p className="flex items-center gap-2 text-[15px] font-extrabold text-in">
                <CheckCircle2 className="size-5" /> {copy.saved}
                <Badge tone="ok">{MOVEMENT_STATUS_LABELS.posted}</Badge>
              </p>
              <p className="text-[14px] text-ink-2 mt-1">
                {receipt.quantity} — {receipt.productName}
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2 text-[14px] num">
                <span className="text-muted">{receipt.before}</span>
                <ArrowLeft className="size-4 text-faint" aria-label="أصبح" />
                <strong className="text-ink">{receipt.after}</strong>
              </div>
            </div>
          ) : null}

          <Panel title={product ? product.name : 'أثر العملية'} description={product ? 'الرصيد الحالي وأثر هذه الحركة' : undefined}>
            {product ? (
              <div className="flex flex-col gap-4">
                <div className="flex items-end justify-between gap-4 flex-wrap">
                  <StockFigure product={product} unit={unit} total={currentBalance} size="lg" />
                  {product.rollMode === 'fixed' && product.rollLength ? <RollStrip total={currentBalance} rollLength={product.rollLength} minStock={product.minStock} maxSegments={8} segmentWidth={24} /> : null}
                </div>
                {draft && resolved.status === 'ok' ? (
                  <div className="grid grid-cols-3 gap-px bg-line rounded-md overflow-hidden border border-line text-center">
                    <div className="bg-surface p-3">
                      <div className="text-[12px] text-muted">قبل</div>
                      <div className="text-[14px] font-bold num">{formatQuantity(preview?.ok ? preview.before : currentBalance, unit)}</div>
                    </div>
                    <div className="bg-surface p-3">
                      <div className="text-[12px] text-muted">الحركة</div>
                      <div className={cn('text-[14px] font-extrabold num', type === 'incoming' ? 'text-in' : type === 'outgoing' ? 'text-out' : 'text-waste')}>
                        {formatSignedMilli(type === 'incoming' ? resolved.quantity : -resolved.quantity)}
                      </div>
                    </div>
                    <div className="bg-surface p-3">
                      <div className="text-[12px] text-muted">بعد</div>
                      <div className={cn('text-[14px] font-extrabold num', afterBalance === null && 'text-waste')}>
                        {afterBalance === null ? 'غير مسموح' : formatQuantity(afterBalance, unit)}
                      </div>
                    </div>
                  </div>
                ) : null}
                <div>
                  <p className="text-[13px] font-bold text-ink-2 mb-2">آخر حركات هذا الصنف</p>
                  {recent.length === 0 ? (
                    <p className="text-[13px] text-muted">لا توجد حركات بعد.</p>
                  ) : (
                    <ul className="divide-y divide-line">
                      {recent.map(({ movement, after }) => (
                        <li key={movement.id} className="flex items-center justify-between gap-3 py-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <MovementBadge type={movement.type} />
                            <span className="text-[12px] text-muted num whitespace-nowrap">
                              {shortDate(movement.occurredAt)} · {timeOfDay(movement.occurredAt)}
                            </span>
                          </div>
                          <span className="text-[13px] font-bold num whitespace-nowrap">
                            {formatQuantity(movement.quantity, unit)} <span className="text-muted font-semibold">← {formatQuantity(after, unit)}</span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            ) : (
              <EmptyState icon={PackageSearch} title="اختر صنفًا" description="سيظهر هنا رصيده الحالي والرصيد بعد الحفظ." compact />
            )}
          </Panel>
        </aside>
      </div>
    </div>
  );
}

function ReviewCell({ label, value, wide, strong }: { label: string; value: string; wide?: boolean; strong?: boolean }) {
  return (
    <div className={cn('bg-subtle p-3', wide && 'col-span-2')}>
      <dt className="text-[12px] font-bold text-muted">{label}</dt>
      <dd className={cn('num mt-0.5', strong ? 'font-extrabold text-ink' : 'font-bold text-ink-2')}>{value}</dd>
    </div>
  );
}
