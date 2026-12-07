import { stampNow } from '../../../lib/dates';
import { xlsxBlob, type Cell, type Sheet } from '../../../lib/export/xlsx';
import type { ReportCell, ReportModel } from './model';

function toCell(c: ReportCell): Cell {
  if (c.date !== undefined) return { date: c.date, time: !c.dateOnly };
  if (c.num !== undefined) return c.num;
  return c.text === '—' ? '' : c.text;
}

/**
 * One sheet per report table. Each sheet starts with the report title, period,
 * filters and generation time, then the header row, data rows and totals.
 * Quantities stay numeric and dates stay real Excel dates.
 */
export function reportToSheets(model: ReportModel): Sheet[] {
  return model.tables.map((table) => {
    const preamble: Cell[][] = [
      [model.title],
      ['الفترة', model.periodLabel],
      ...model.filters.filter((f) => f.label !== 'الفترة').map((f) => [f.label, f.value] as Cell[]),
      ['تاريخ الإنشاء', stampNow()],
      [],
    ];
    const headerRow = preamble.length;
    const body = table.rows.map((r) => r.map(toCell));
    const footer = (table.footer ?? []).map((r) => r.map(toCell));
    const boldRows = footer.map((_, i) => headerRow + 1 + body.length + i);
    return {
      name: table.title,
      headerRow,
      boldRows: [0, ...boldRows],
      rows: [...preamble, table.columns.map((c) => c.label), ...body, ...footer],
      widths: table.columns.map((c) => Math.max(10, Math.round((c.width ?? 1) * 11))),
    };
  });
}

export function reportXlsxBlob(model: ReportModel): Blob {
  return xlsxBlob(reportToSheets(model));
}
