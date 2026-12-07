/**
 * Exact quantity arithmetic.
 *
 * Every stock quantity is stored as an integer number of thousandths of its unit
 * ("milli"): 7.5 m -> 7500. Integer maths means 15 + 7.5 is always 22.5 and never
 * 22.499999. Inputs accept up to three decimal places.
 */

export const SCALE = 1000;

/** Integer quantity in thousandths of the stock unit. */
export type Milli = number;

const ARABIC_INDIC = /[٠-٩]/g;
const EXTENDED_ARABIC_INDIC = /[۰-۹]/g;

/** Accepts Arabic-Indic digits and the Arabic decimal separator. */
export function normalizeDigits(input: string): string {
  return input
    .replace(ARABIC_INDIC, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(EXTENDED_ARABIC_INDIC, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٫,،]/g, '.')
    .replace(/\s+/g, '')
    .trim();
}

export type ParseResult = { ok: true; value: Milli } | { ok: false; error: string };

export interface ParseOptions {
  allowFraction?: boolean;
  allowZero?: boolean;
  /** Field name used inside error messages. */
  label?: string;
}

export function parseQuantity(input: string, options: ParseOptions = {}): ParseResult {
  const { allowFraction = true, allowZero = false, label = 'الكمية' } = options;
  const s = normalizeDigits(input);
  if (!s) return { ok: false, error: `أدخل ${label}.` };
  if (!/^\d+(\.\d*)?$/.test(s) && !/^\.\d+$/.test(s)) {
    return { ok: false, error: `${label} يجب أن تكون رقمًا موجبًا، مثل 7.5` };
  }
  const [intPart = '0', fracPart = ''] = s.split('.');
  if (fracPart.length > 3) {
    return { ok: false, error: `${label}: الحد الأقصى ثلاث خانات بعد الفاصلة.` };
  }
  if (intPart.replace(/^0+/, '').length > 9) {
    return { ok: false, error: `${label} أكبر من المسموح.` };
  }
  const value = Number(intPart || '0') * SCALE + Number(fracPart.padEnd(3, '0') || '0');
  if (!allowZero && value === 0) {
    return { ok: false, error: `${label} يجب أن تكون أكبر من صفر.` };
  }
  if (!allowFraction && value % SCALE !== 0) {
    return { ok: false, error: `${label}: هذه الوحدة لا تقبل الكسور، أدخل رقمًا صحيحًا.` };
  }
  return { ok: true, value };
}

export function toMilli(value: number): Milli {
  return Math.round(value * SCALE);
}

export function fromMilli(value: Milli): number {
  return value / SCALE;
}

/** 22500 -> "22.5", 30000 -> "30", 1234567 -> "1,234.567" */
export function formatMilli(value: Milli): string {
  const negative = value < 0;
  const abs = Math.abs(Math.round(value));
  const intPart = Math.floor(abs / SCALE);
  const frac = abs % SCALE;
  let text = intPart.toLocaleString('en-US');
  if (frac) text += `.${String(frac).padStart(3, '0').replace(/0+$/, '')}`;
  return `${negative ? '-' : ''}${text}`;
}

/** Same as formatMilli with an explicit sign: "+15", "-7.5", "0". */
export function formatSignedMilli(value: Milli): string {
  if (value > 0) return `+${formatMilli(value)}`;
  return formatMilli(value);
}

/** Value to put back into an input field (no thousands separators). */
export function milliToInput(value: Milli): string {
  return formatMilli(value).replace(/,/g, '');
}

export interface RollBreakdown {
  fullRolls: number;
  remainder: Milli;
}

/** Complete rolls = integer part of total / length; remainder = total mod length. */
export function rollBreakdown(total: Milli, rollLength: Milli): RollBreakdown {
  if (!Number.isInteger(rollLength) || rollLength <= 0) {
    throw new Error('طول اللفة يجب أن يكون أكبر من صفر.');
  }
  if (total <= 0) return { fullRolls: 0, remainder: total };
  const fullRolls = Math.floor(total / rollLength);
  return { fullRolls, remainder: total - fullRolls * rollLength };
}

/** Arabic count phrase for complete rolls. */
export function completeRollsLabel(count: number): string {
  if (count === 1) return 'لفة كاملة';
  if (count === 2) return 'لفتان كاملتان';
  if (count >= 3 && count <= 10) return `${count} لفات كاملة`;
  return `${count.toLocaleString('en-US')} لفة كاملة`;
}

/** Short count phrase (no "complete"): used in compact chips. */
export function rollsCountLabel(count: number): string {
  if (count === 1) return 'لفة';
  if (count === 2) return 'لفتان';
  if (count >= 3 && count <= 10) return `${count} لفات`;
  return `${count.toLocaleString('en-US')} لفة`;
}

/** "لفة كاملة + 7.5 م", "لفتان كاملتان", "5 م", "0 م". */
export function formatRollStock(total: Milli, rollLength: Milli, unitSymbol: string): string {
  if (total <= 0) return `${formatMilli(total)} ${unitSymbol}`;
  const { fullRolls, remainder } = rollBreakdown(total, rollLength);
  if (fullRolls === 0) return `${formatMilli(remainder)} ${unitSymbol}`;
  if (remainder === 0) return completeRollsLabel(fullRolls);
  return `${completeRollsLabel(fullRolls)} + ${formatMilli(remainder)} ${unitSymbol}`;
}

/* ---------------------------------- Money --------------------------------- */

/** Money is stored as integer halalas (1/100 SAR). */
export type Halalas = number;

export function parseMoney(input: string, label = 'المبلغ'): { ok: true; value: Halalas } | { ok: false; error: string } {
  const s = normalizeDigits(input);
  if (!s) return { ok: true, value: 0 };
  if (!/^\d+(\.\d*)?$/.test(s) && !/^\.\d+$/.test(s)) {
    return { ok: false, error: `${label} يجب أن يكون رقمًا موجبًا.` };
  }
  const [intPart = '0', fracPart = ''] = s.split('.');
  if (fracPart.length > 2) return { ok: false, error: `${label}: خانتان بعد الفاصلة كحد أقصى.` };
  if (intPart.replace(/^0+/, '').length > 10) return { ok: false, error: `${label} أكبر من المسموح.` };
  return { ok: true, value: Number(intPart || '0') * 100 + Number(fracPart.padEnd(2, '0') || '0') };
}

export function formatMoney(value: Halalas): string {
  const negative = value < 0;
  const abs = Math.abs(Math.round(value));
  const text = `${Math.floor(abs / 100).toLocaleString('en-US')}.${String(abs % 100).padStart(2, '0')}`;
  return `${negative ? '-' : ''}${text}`;
}
