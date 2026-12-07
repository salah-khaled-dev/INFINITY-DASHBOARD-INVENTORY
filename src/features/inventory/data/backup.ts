import { findNegativeBalance } from '../../../lib/calculations/ledger';
import { checkClosingRecord, type ClosingDraft, type ClosingRecord } from '../../daily-closing/closing';
import type { Category, InventoryData, Movement, MovementType, Product, Unit, WasteReason } from '../types';

export const BACKUP_APP_ID = 'infinity-bright-inventory';
/** 1: inventory only. 2: + finalized daily closings and the working closing draft. */
export const BACKUP_VERSION = 2;

export interface ClosingBackupSection {
  closings: ClosingRecord[];
  draft: ClosingDraft | null;
}

export interface BackupFile {
  app: typeof BACKUP_APP_ID;
  version: number;
  exportedAt: string;
  counts: { units: number; categories: number; products: number; movements: number; closings: number };
  data: InventoryData;
  dailyClosing: ClosingBackupSection;
}

export function createBackup(data: InventoryData, now: number = Date.now(), dailyClosing: ClosingBackupSection = { closings: [], draft: null }): BackupFile {
  return {
    app: BACKUP_APP_ID,
    version: BACKUP_VERSION,
    exportedAt: new Date(now).toISOString(),
    counts: {
      units: data.units.length,
      categories: data.categories.length,
      products: data.products.length,
      movements: data.movements.length,
      closings: dailyClosing.closings.length,
    },
    data,
    dailyClosing,
  };
}

function validateClosingSection(raw: unknown): { ok: true; section: ClosingBackupSection } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, section: { closings: [], draft: null } };
  if (!isObj(raw) || !Array.isArray(raw.closings)) return { ok: false, error: 'بيانات الإغلاق اليومي في الملف تالفة.' };
  for (const record of raw.closings) {
    const problem = checkClosingRecord(record);
    if (problem) return { ok: false, error: problem };
  }
  const closings = raw.closings as ClosingRecord[];
  if (new Set(closings.map((c) => c.id)).size !== closings.length) return { ok: false, error: 'الملف يحتوي إغلاقين لنفس اليوم.' };
  const d = raw.draft;
  const draft =
    isObj(d) && isStr(d.date) && Array.isArray(d.rows) && isStr(d.managerName)
      ? ({ ...(d as unknown as ClosingDraft), id: 'current' as const })
      : null;
  return { ok: true, section: { closings, draft } };
}

export function backupFileName(now: number = Date.now()): string {
  const d = new Date(now);
  const p = (n: number) => String(n).padStart(2, '0');
  return `infinity-bright-backup-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.json`;
}

export type BackupValidation = { ok: true; backup: BackupFile } | { ok: false; error: string };

const MOVEMENT_TYPES: MovementType[] = ['opening', 'incoming', 'outgoing', 'waste', 'adjustment'];
const WASTE_REASONS: WasteReason[] = ['wrong_cut', 'material_damage', 'material_defect', 'other'];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

function checkUnit(u: unknown): u is Unit {
  return isObj(u) && isStr(u.id) && isStr(u.name) && isStr(u.symbol) && typeof u.allowsFraction === 'boolean';
}
function checkCategory(c: unknown): c is Category {
  return isObj(c) && isStr(c.id) && isStr(c.name);
}
function checkProduct(p: unknown): p is Product {
  return (
    isObj(p) &&
    isStr(p.id) &&
    isStr(p.name) &&
    isStr(p.categoryId) &&
    isStr(p.unitId) &&
    (p.rollMode === 'none' || p.rollMode === 'fixed' || p.rollMode === 'flexible') &&
    (p.rollLength === null || (isInt(p.rollLength) && p.rollLength > 0)) &&
    isInt(p.minStock) &&
    typeof p.active === 'boolean'
  );
}
function checkMovement(m: unknown): m is Movement {
  return (
    isObj(m) &&
    isStr(m.id) &&
    isStr(m.productId) &&
    MOVEMENT_TYPES.includes(m.type as MovementType) &&
    isInt(m.quantity) &&
    isInt(m.occurredAt) &&
    isInt(m.recordedAt) &&
    (m.wasteReason === null || WASTE_REASONS.includes(m.wasteReason as WasteReason)) &&
    (m.status === undefined || m.status === 'posted')
  );
}

/** Strict validation before anything is replaced. Returns the first problem found, in Arabic. */
export function validateBackup(raw: unknown): BackupValidation {
  if (!isObj(raw)) return { ok: false, error: 'الملف ليس نسخة احتياطية صالحة.' };
  if (raw.app !== BACKUP_APP_ID) return { ok: false, error: 'هذا الملف ليس نسخة احتياطية من نظام مخزون INFINITY BRIGHT.' };
  if (!isInt(raw.version) || raw.version > BACKUP_VERSION) {
    return { ok: false, error: 'إصدار النسخة الاحتياطية أحدث من هذا التطبيق.' };
  }
  const data = raw.data;
  if (!isObj(data)) return { ok: false, error: 'النسخة الاحتياطية لا تحتوي بيانات.' };
  const { units, categories, products, movements } = data;
  if (!Array.isArray(units) || !units.every(checkUnit)) return { ok: false, error: 'بيانات الوحدات في الملف تالفة.' };
  if (!Array.isArray(categories) || !categories.every(checkCategory)) return { ok: false, error: 'بيانات التصنيفات في الملف تالفة.' };
  if (!Array.isArray(products) || !products.every(checkProduct)) return { ok: false, error: 'بيانات الأصناف في الملف تالفة.' };
  if (!Array.isArray(movements) || !movements.every(checkMovement)) return { ok: false, error: 'بيانات الحركات في الملف تالفة.' };

  const unitIds = new Set(units.map((u) => u.id));
  const categoryIds = new Set(categories.map((c) => c.id));
  const productIds = new Set(products.map((p) => p.id));
  if (productIds.size !== products.length) return { ok: false, error: 'الملف يحتوي أصنافًا مكررة.' };
  if (new Set(movements.map((m) => m.id)).size !== movements.length) return { ok: false, error: 'الملف يحتوي حركات مكررة.' };
  for (const p of products) {
    if (!unitIds.has(p.unitId)) return { ok: false, error: `الصنف «${p.name}» يستخدم وحدة غير موجودة في الملف.` };
    if (!categoryIds.has(p.categoryId)) return { ok: false, error: `الصنف «${p.name}» مرتبط بتصنيف غير موجود في الملف.` };
  }
  for (const m of movements) {
    if (!productIds.has(m.productId)) return { ok: false, error: 'توجد حركة مرتبطة بصنف غير موجود في الملف.' };
  }
  const negative = findNegativeBalance(movements);
  if (negative) return { ok: false, error: 'الملف يؤدي إلى رصيد سالب لأحد الأصناف، ولن يتم استيراده.' };

  const closing = validateClosingSection(raw.dailyClosing);
  if (!closing.ok) return closing;

  return {
    ok: true,
    backup: {
      app: BACKUP_APP_ID,
      version: raw.version,
      exportedAt: isStr(raw.exportedAt) ? raw.exportedAt : '',
      counts: {
        units: units.length,
        categories: categories.length,
        products: products.length,
        movements: movements.length,
        closings: closing.section.closings.length,
      },
      dailyClosing: closing.section,
      data: {
        units: units.map((u) => Object.assign({ builtIn: false, createdAt: 0 }, u)),
        categories: categories.map((c, i) => Object.assign({ order: i + 1, createdAt: 0 }, c)),
        products: products.map((p) => Object.assign({ notes: '', createdAt: 0, updatedAt: 0 }, p)),
        movements: movements.map((m) =>
          Object.assign({ entry: { method: 'base' as const }, reasonText: '', notes: '', correctsMovementId: null, status: 'posted' as const }, m),
        ),
      },
    },
  };
}

/** Triggers a JSON download in the browser. */
export function downloadJson(fileName: string, payload: unknown): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  downloadBlob(fileName, blob);
}

export function downloadBlob(fileName: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
