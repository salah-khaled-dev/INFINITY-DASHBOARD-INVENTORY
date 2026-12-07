import { formatMilli, parseQuantity, rollsCountLabel, SCALE, type Milli } from '../../../lib/calculations/quantity';
import type { MovementType, Product, QuantityEntry, Unit } from '../types';

export type EntryMethod = 'base' | 'rolls' | 'rollsPlus' | 'flexRolls';

export interface EntryState {
  method: EntryMethod;
  value: string;
  rolls: string;
  extra: string;
  count: string;
  lengthEach: string;
}

export const EMPTY_ENTRY: EntryState = { method: 'base', value: '', rolls: '', extra: '', count: '', lengthEach: '' };

export function availableMethods(product: Product, type: MovementType): Array<{ value: EntryMethod; label: string }> {
  if (product.rollMode === 'fixed' && product.rollLength) {
    return [
      { value: 'rolls', label: 'باللفة' },
      { value: 'base', label: 'بالمتر' },
      { value: 'rollsPlus', label: 'لفات + أمتار' },
    ];
  }
  if (product.rollMode === 'flexible' && (type === 'incoming' || type === 'opening')) {
    return [
      { value: 'base', label: 'بالمتر' },
      { value: 'flexRolls', label: 'لفات بطولها الفعلي' },
    ];
  }
  return [{ value: 'base', label: 'بالكمية' }];
}

export function defaultMethod(product: Product, type: MovementType): EntryMethod {
  if (product.rollMode === 'fixed' && (type === 'incoming' || type === 'opening')) return 'rolls';
  return 'base';
}

export type ResolvedEntry =
  | { status: 'empty' }
  | { status: 'error'; error: string }
  | { status: 'ok'; quantity: Milli; entry: QuantityEntry; summary: string | null };

/** Converts what the user typed into an exact quantity in the stock unit. */
export function resolveEntry(product: Product, unit: Unit | undefined, state: EntryState): ResolvedEntry {
  const symbol = unit?.symbol ?? '';
  switch (state.method) {
    case 'base': {
      if (!state.value.trim()) return { status: 'empty' };
      const r = parseQuantity(state.value, { allowFraction: unit?.allowsFraction ?? true });
      if (!r.ok) return { status: 'error', error: r.error };
      return { status: 'ok', quantity: r.value, entry: { method: 'base' }, summary: null };
    }
    case 'rolls': {
      const length = product.rollLength;
      if (!length) return { status: 'error', error: 'لم يحدد طول اللفة لهذا الصنف.' };
      if (!state.rolls.trim()) return { status: 'empty' };
      const r = parseQuantity(state.rolls, { label: 'عدد اللفات' });
      if (!r.ok) return { status: 'error', error: r.error };
      const quantity = Math.round((r.value * length) / SCALE);
      return {
        status: 'ok',
        quantity,
        entry: { method: 'rolls', rolls: r.value, rollLength: length },
        summary: `${formatMilli(r.value)} لفة × ${formatMilli(length)} ${symbol} = ${formatMilli(quantity)} ${symbol}`,
      };
    }
    case 'rollsPlus': {
      const length = product.rollLength;
      if (!length) return { status: 'error', error: 'لم يحدد طول اللفة لهذا الصنف.' };
      if (!state.rolls.trim() && !state.extra.trim()) return { status: 'empty' };
      const rolls = state.rolls.trim() ? parseQuantity(state.rolls, { label: 'عدد اللفات الكاملة', allowFraction: false, allowZero: true }) : ({ ok: true, value: 0 } as const);
      if (!rolls.ok) return { status: 'error', error: rolls.error };
      const extra = state.extra.trim() ? parseQuantity(state.extra, { label: 'الأمتار الإضافية', allowZero: true }) : ({ ok: true, value: 0 } as const);
      if (!extra.ok) return { status: 'error', error: extra.error };
      const count = rolls.value / SCALE;
      const quantity = count * length + extra.value;
      if (quantity <= 0) return { status: 'error', error: 'الكمية يجب أن تكون أكبر من صفر.' };
      return {
        status: 'ok',
        quantity,
        entry: { method: 'rollsPlus', rolls: count, extra: extra.value, rollLength: length },
        summary: `${count} × ${formatMilli(length)} ${symbol} + ${formatMilli(extra.value)} ${symbol} = ${formatMilli(quantity)} ${symbol}`,
      };
    }
    case 'flexRolls': {
      if (!state.count.trim() && !state.lengthEach.trim()) return { status: 'empty' };
      const count = parseQuantity(state.count, { label: 'عدد اللفات', allowFraction: false });
      if (!count.ok) return { status: 'error', error: count.error };
      const each = parseQuantity(state.lengthEach, { label: 'طول اللفة الفعلي' });
      if (!each.ok) return { status: 'error', error: each.error };
      const n = count.value / SCALE;
      const quantity = n * each.value;
      return {
        status: 'ok',
        quantity,
        entry: { method: 'flexRolls', count: n, lengthEach: each.value },
        summary: `${n} × ${formatMilli(each.value)} ${symbol} = ${formatMilli(quantity)} ${symbol}`,
      };
    }
  }
}

/** Short description of how a saved movement was entered, e.g. "2 لفة × 15 م". */
export function describeEntry(entry: QuantityEntry | undefined, unit: Unit | undefined): string | null {
  const s = unit?.symbol ?? '';
  if (!entry) return null;
  switch (entry.method) {
    case 'base':
      return null;
    case 'rolls':
      return `${formatMilli(entry.rolls)} لفة × ${formatMilli(entry.rollLength)} ${s}`;
    case 'rollsPlus':
      return `${rollsCountLabel(entry.rolls)} + ${formatMilli(entry.extra)} ${s}`;
    case 'flexRolls':
      return `${rollsCountLabel(entry.count)} × ${formatMilli(entry.lengthEach)} ${s}`;
    case 'counted':
      return `جرد فعلي: ${formatMilli(entry.counted)} ${s}`;
    case 'correction':
      return `تصحيح ${formatMilli(entry.originalQuantity)} ← ${formatMilli(entry.correctQuantity)} ${s}`;
  }
}
