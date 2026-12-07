import type { SheetOrientation } from '../../../components/documents/BrandedDocumentSheet';
import { formatMilli, fromMilli, type Milli } from '../../../lib/calculations/quantity';
import { shortDate, timeOfDay } from '../../../lib/dates';

/**
 * One report = one model. The screen view, the A4/PDF document and the XLSX
 * file are all rendered from the same model, so their numbers always agree.
 */

export type CellTone = 'in' | 'out' | 'waste' | 'adj' | 'brand' | 'muted' | 'strong';

export interface ReportCell {
  /** What people read. */
  text: string;
  /** Real number for spreadsheets (quantities in units, not milli). */
  num?: number;
  /** Real date for spreadsheets (local ms). */
  date?: number;
  dateOnly?: boolean;
  tone?: CellTone;
  /** Short status pill on screen. */
  badge?: boolean;
}

export interface ReportColumn {
  label: string;
  numeric?: boolean;
  /** Relative width used in A4 tables. */
  width?: number;
  /** Hidden on narrow screens (still in PDF and XLSX). */
  secondary?: boolean;
}

export interface ReportTable {
  id: string;
  title: string;
  description?: string;
  columns: ReportColumn[];
  rows: ReportCell[][];
  /** Totals rows (bold). */
  footer?: ReportCell[][];
  emptyText: string;
}

export interface ReportHighlight {
  label: string;
  value: string;
  hint?: string;
  tone?: CellTone;
}

export type ReportKind = 'summary' | 'movements' | 'stock' | 'waste' | 'low';

export interface ReportModel {
  kind: ReportKind;
  title: string;
  /** Period text, or "الأرصدة الحالية حتى …" for point-in-time reports. */
  periodLabel: string;
  filters: Array<{ label: string; value: string }>;
  orientation: SheetOrientation;
  highlights: ReportHighlight[];
  tables: ReportTable[];
  /** Short file-name stem, ASCII. */
  fileStem: string;
}

/* ------------------------------ Cell helpers ------------------------------ */

export const text = (value: string, tone?: CellTone): ReportCell => ({ text: value || '—', tone: value ? tone : 'muted' });
export const badge = (value: string, tone: CellTone): ReportCell => ({ text: value, tone, badge: true });
export const qty = (milli: Milli, tone?: CellTone): ReportCell => ({ text: formatMilli(milli), num: fromMilli(milli), tone });
export const signedQty = (milli: Milli, tone?: CellTone): ReportCell => ({
  text: milli > 0 ? `+${formatMilli(milli)}` : formatMilli(milli),
  num: fromMilli(milli),
  tone,
});
export const count = (n: number, tone?: CellTone): ReportCell => ({ text: n.toLocaleString('en-US'), num: n, tone });
export const dateCell = (ms: number): ReportCell => ({ text: shortDate(ms), date: ms, dateOnly: true });
export const timeCell = (ms: number): ReportCell => ({ text: timeOfDay(ms) });
export const empty = (): ReportCell => ({ text: '—', tone: 'muted' });
