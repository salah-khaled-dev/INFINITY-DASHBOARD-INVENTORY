import { checkCandidate, formatQuantity } from '../../../lib/calculations/ledger';
import { SCALE, type Milli } from '../../../lib/calculations/quantity';
import { newId } from '../../../lib/id';
import type { InventoryData, Movement, MovementType, Product, QuantityEntry, WasteReason } from '../types';

export interface MovementDraft {
  productId: string;
  type: MovementType;
  quantity: Milli;
  entry: QuantityEntry;
  occurredAt: number;
  wasteReason?: WasteReason | null;
  reasonText?: string;
  notes?: string;
  correctsMovementId?: string | null;
  /** Stable id per form submission: saving twice never creates two movements. */
  id?: string;
}

export type MovementResult =
  | {
      ok: true;
      movement: Movement;
      before: Milli;
      after: Milli;
      /** True when this exact submission had already been posted: nothing new was written. */
      duplicate?: boolean;
    }
  | { ok: false; error: string; field?: 'product' | 'quantity' | 'date' | 'reason'; code?: 'duplicate' | 'stale' };

/** Tolerance for device clocks: anything later than this is "the future". */
const FUTURE_TOLERANCE_MS = 2 * 60 * 1000;

export { newId };

/** Validates a movement against business rules and full product history. Pure function. */
export function prepareMovement(data: InventoryData, draft: MovementDraft, now: number = Date.now()): MovementResult {
  const product = data.products.find((p) => p.id === draft.productId);
  if (!product) return { ok: false, error: 'اختر الصنف.', field: 'product' };
  const unit = data.units.find((u) => u.id === product.unitId);

  if (!product.active && draft.type !== 'adjustment') {
    return { ok: false, error: `الصنف «${product.name}» موقوف. فعّله من شاشة الأصناف أولًا.`, field: 'product' };
  }
  if (!Number.isInteger(draft.quantity)) return { ok: false, error: 'الكمية غير صالحة.', field: 'quantity' };
  if (draft.type === 'adjustment') {
    if (draft.quantity === 0) return { ok: false, error: 'لا يوجد فرق لتسويته: الرصيد الفعلي يساوي الرصيد المسجل.', field: 'quantity' };
  } else if (draft.quantity <= 0) {
    return { ok: false, error: 'الكمية يجب أن تكون أكبر من صفر.', field: 'quantity' };
  }
  if (unit && !unit.allowsFraction && Math.abs(draft.quantity) % SCALE !== 0) {
    return { ok: false, error: `وحدة «${unit.name}» لا تقبل الكسور.`, field: 'quantity' };
  }
  if (!Number.isFinite(draft.occurredAt)) return { ok: false, error: 'حدد تاريخ ووقت الحركة.', field: 'date' };
  if (draft.occurredAt > now + FUTURE_TOLERANCE_MS) {
    return { ok: false, error: 'لا يمكن تسجيل حركة بتاريخ أو وقت في المستقبل.', field: 'date' };
  }

  const reasonText = (draft.reasonText ?? '').trim();
  if (draft.type === 'waste') {
    if (!draft.wasteReason) return { ok: false, error: 'اختر سبب الهالك.', field: 'reason' };
    if (draft.wasteReason === 'other' && reasonText.length < 3) {
      return { ok: false, error: 'اكتب وصفًا لسبب الهالك عند اختيار «أخرى».', field: 'reason' };
    }
  }
  if (draft.type === 'adjustment' && reasonText.length < 3) {
    return { ok: false, error: 'اكتب سبب التسوية. كل تعديل على الرصيد يجب أن يكون موثقًا.', field: 'reason' };
  }

  const productMovements = data.movements.filter((m) => m.productId === product.id);
  if (draft.type === 'opening' && productMovements.length > 0) {
    return { ok: false, error: 'لهذا الصنف حركات مسجلة، ولا يمكن إضافة رصيد افتتاحي له. استخدم التسوية.', field: 'quantity' };
  }

  if (draft.id) {
    const existing = data.movements.find((m) => m.id === draft.id);
    if (existing) {
      // Duplicate submission of the same form: it can never be posted a second time.
      return { ok: false, error: 'تم حفظ هذه الحركة مسبقًا.', field: 'quantity', code: 'duplicate' };
    }
  }

  const movement: Movement = {
    id: draft.id ?? newId(),
    productId: product.id,
    type: draft.type,
    quantity: draft.quantity,
    entry: draft.entry,
    occurredAt: draft.occurredAt,
    recordedAt: now,
    wasteReason: draft.type === 'waste' ? (draft.wasteReason ?? null) : null,
    reasonText,
    notes: (draft.notes ?? '').trim(),
    correctsMovementId: draft.correctsMovementId ?? null,
    status: 'posted',
  };

  const check = checkCandidate(productMovements, movement);
  if (!check.ok) {
    const requested = formatQuantity(Math.abs(draft.quantity), unit);
    const allowed = formatQuantity(check.maxAllowed, unit);
    if (check.breaksLaterMovement) {
      return {
        ok: false,
        field: 'quantity',
        error: `لا يمكن تسجيل ${requested} بهذا التاريخ لأن حركات لاحقة ستصبح برصيد سالب. أقصى كمية مسموحة في هذا التاريخ: ${allowed}.`,
      };
    }
    const what = draft.type === 'waste' ? 'كمية الهالك' : draft.type === 'outgoing' ? 'الكمية المطلوب إخراجها' : 'التسوية';
    return {
      ok: false,
      field: 'quantity',
      error: `${what} (${requested}) أكبر من الرصيد المتاح (${formatQuantity(check.before, unit)}). أقصى كمية مسموحة: ${allowed}.`,
    };
  }

  return { ok: true, movement: { ...movement, balanceBefore: check.before, balanceAfter: check.after }, before: check.before, after: check.after };
}

/**
 * Re-checks a prepared movement against the movements actually stored for its product
 * (called inside the write transaction). Returns a rejection message, or null to post.
 */
export function recheckAgainstStored(stored: Movement[], movement: Movement): string | null {
  if (stored.some((m) => m.id === movement.id)) return null; // handled as an idempotent duplicate by the caller
  if (movement.type === 'opening' && stored.length > 0) return 'لهذا الصنف حركات مسجلة، ولا يمكن إضافة رصيد افتتاحي له.';
  const check = checkCandidate(stored, movement);
  if (!check.ok) return 'تغيّر رصيد هذا الصنف من نافذة أو تبويب آخر، ولم تعد الكمية متاحة. تم تحديث البيانات؛ راجع الحركة ثم أعد المحاولة.';
  // Valid, but the balance the user reviewed is no longer the real one: ask them to review again.
  if (check.before !== movement.balanceBefore || check.after !== movement.balanceAfter) {
    return 'تغيّر رصيد هذا الصنف من نافذة أو تبويب آخر منذ المراجعة. تم تحديث البيانات؛ راجع الرصيد الجديد ثم أعد الاعتماد.';
  }
  return null;
}

export function productHasMovements(data: InventoryData, productId: string): boolean {
  return data.movements.some((m) => m.productId === productId);
}

export interface ProductInput {
  name: string;
  categoryId: string;
  unitId: string;
  rollMode: Product['rollMode'];
  rollLength: Milli | null;
  minStock: Milli;
  active: boolean;
  notes: string;
}

export type ProductValidation = { ok: true } | { ok: false; error: string; field: keyof ProductInput };

export function validateProductInput(
  data: InventoryData,
  input: ProductInput,
  existing: Product | null,
  meterUnitId: string,
): ProductValidation {
  const name = input.name.trim();
  if (name.length < 2) return { ok: false, error: 'اكتب اسم الصنف (حرفان على الأقل).', field: 'name' };
  if (name.length > 80) return { ok: false, error: 'اسم الصنف طويل جدًا.', field: 'name' };
  const duplicate = data.products.find(
    (p) => p.id !== existing?.id && p.name.trim().toLowerCase() === name.toLowerCase(),
  );
  if (duplicate) return { ok: false, error: 'يوجد صنف آخر بنفس الاسم.', field: 'name' };
  if (!data.categories.some((c) => c.id === input.categoryId)) return { ok: false, error: 'اختر التصنيف.', field: 'categoryId' };
  if (!data.units.some((u) => u.id === input.unitId)) return { ok: false, error: 'اختر وحدة القياس.', field: 'unitId' };
  if (input.rollMode !== 'none' && input.unitId !== meterUnitId) {
    return { ok: false, error: 'اللفات متاحة فقط للأصناف المقاسة بالمتر.', field: 'rollMode' };
  }
  if (input.rollMode === 'fixed' && (!input.rollLength || input.rollLength <= 0)) {
    return { ok: false, error: 'أدخل طول اللفة القياسي بالمتر.', field: 'rollLength' };
  }
  if (input.minStock < 0) return { ok: false, error: 'الحد الأدنى لا يمكن أن يكون سالبًا.', field: 'minStock' };
  if (existing && productHasMovements(data, existing.id)) {
    if (existing.unitId !== input.unitId) {
      return { ok: false, error: 'لا يمكن تغيير وحدة صنف له حركات مسجلة؛ أنشئ صنفًا جديدًا بدلًا من ذلك.', field: 'unitId' };
    }
    if ((existing.rollMode === 'none') !== (input.rollMode === 'none')) {
      return { ok: false, error: 'لا يمكن تحويل صنف له حركات بين القياس باللفات وغيره.', field: 'rollMode' };
    }
  }
  return { ok: true };
}
