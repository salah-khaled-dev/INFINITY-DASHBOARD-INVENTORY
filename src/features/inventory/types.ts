import type { Milli } from '../../lib/calculations/quantity';

export interface Unit {
  id: string;
  /** Stable code of built-in units ("meter", "liter"…); null for units added by the user. */
  code?: string | null;
  /** Full Arabic name, e.g. "متر" */
  name: string;
  /** Short symbol shown next to numbers, e.g. "م" */
  symbol: string;
  allowsFraction: boolean;
  /** Built-in units cannot be deleted. */
  builtIn: boolean;
  createdAt: number;
}

export interface Category {
  id: string;
  name: string;
  order: number;
  createdAt: number;
}

/**
 * none     -> counted only in its unit (liters, bottles, pieces…)
 * fixed    -> meters, with a standard roll length (complete rolls + remainder)
 * flexible -> meters, every roll has its own real length; never shown as rolls
 */
export type RollMode = 'none' | 'fixed' | 'flexible';

export interface Product {
  id: string;
  name: string;
  categoryId: string;
  unitId: string;
  rollMode: RollMode;
  /** Only for rollMode === 'fixed' */
  rollLength: Milli | null;
  minStock: Milli;
  active: boolean;
  notes: string;
  createdAt: number;
  updatedAt: number;
}

export type MovementType = 'opening' | 'incoming' | 'outgoing' | 'waste' | 'adjustment';

export type WasteReason = 'wrong_cut' | 'material_damage' | 'material_defect' | 'other';

/** How the quantity was typed in, kept so history shows what the user actually entered. */
export type QuantityEntry =
  | { method: 'base' }
  | { method: 'rolls'; rolls: Milli; rollLength: Milli }
  | { method: 'rollsPlus'; rolls: number; extra: Milli; rollLength: Milli }
  | { method: 'flexRolls'; count: number; lengthEach: Milli }
  | { method: 'counted'; counted: Milli }
  | { method: 'correction'; correctQuantity: Milli; originalQuantity: Milli };

export interface Movement {
  id: string;
  productId: string;
  type: MovementType;
  /**
   * Quantity in the product stock unit.
   * opening/incoming/outgoing/waste: always > 0 (direction comes from type).
   * adjustment: signed delta (+ adds stock, - removes stock).
   */
  quantity: Milli;
  entry: QuantityEntry;
  /** When it happened (chosen by the user). */
  occurredAt: number;
  /** When it was saved. */
  recordedAt: number;
  wasteReason: WasteReason | null;
  /** Required for waste "other" and for every adjustment. */
  reasonText: string;
  notes: string;
  /** Adjustment created to correct an earlier movement. */
  correctsMovementId: string | null;
  /**
   * Every stored movement is POSTED: drafts live only in the entry form and rejected
   * entries are never stored. Records saved before this field existed are read as posted.
   */
  status: MovementStatus;
  /**
   * Product balance immediately before / after this movement, as calculated when it was
   * posted (audit snapshot). Absent on movements posted before it was recorded.
   * Live history uses the ledger, which also accounts for later back-dated entries.
   */
  balanceBefore?: Milli;
  balanceAfter?: Milli;
}

export type MovementStatus = 'posted';

export const MOVEMENT_STATUS_LABELS: Record<MovementStatus | 'draft' | 'rejected', string> = {
  draft: 'مسودة حركة',
  posted: 'حركة معتمدة',
  rejected: 'حركة مرفوضة',
};

export interface InventoryData {
  units: Unit[];
  categories: Category[];
  products: Product[];
  movements: Movement[];
}

export const MOVEMENT_LABELS: Record<MovementType, string> = {
  opening: 'رصيد افتتاحي',
  incoming: 'وارد',
  outgoing: 'خارج',
  waste: 'هالك',
  adjustment: 'تسوية',
};

export const WASTE_REASON_LABELS: Record<WasteReason, string> = {
  wrong_cut: 'قص خاطئ',
  material_damage: 'تلف المادة',
  material_defect: 'عيب في المادة',
  other: 'أخرى',
};

export const ROLL_MODE_LABELS: Record<RollMode, string> = {
  none: 'بدون لفات',
  fixed: 'طول لفة ثابت',
  flexible: 'طول لفة مرن',
};
