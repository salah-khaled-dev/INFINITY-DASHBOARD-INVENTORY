import { FileSearch } from 'lucide-react';
import { cn, EmptyState, Pagination, usePageSlice } from '../../../design-system/primitives';
import { useState } from 'react';
import type { CellTone, ReportCell, ReportModel, ReportTable } from './model';

const TONE_TEXT: Record<CellTone, string> = {
  in: 'text-in',
  out: 'text-out',
  waste: 'text-waste',
  adj: 'text-adj',
  brand: 'text-brand-ink',
  muted: 'text-faint',
  strong: 'text-ink font-bold',
};

const TONE_BADGE: Record<CellTone, string> = {
  in: 'bg-in-soft text-in',
  out: 'bg-out-soft text-out',
  waste: 'bg-waste-soft text-waste',
  adj: 'bg-adj-soft text-adj',
  brand: 'bg-brand-soft text-brand-ink',
  muted: 'bg-ink/[0.05] text-muted',
  strong: 'bg-ink/[0.06] text-ink',
};

export function CellContent({ cell }: { cell: ReportCell }) {
  if (cell.badge) {
    return <span className={cn('inline-flex items-center h-6 px-2 rounded-full text-[12px] font-bold whitespace-nowrap', TONE_BADGE[cell.tone ?? 'muted'])}>{cell.text}</span>;
  }
  return <span className={cn(cell.tone ? TONE_TEXT[cell.tone] : undefined)}>{cell.text}</span>;
}

const PAGE_SIZE = 50;

function TableView({ table }: { table: ReportTable }) {
  const [page, setPage] = useState(1);
  const { slice, page: current, pageCount } = usePageSlice(table.rows, page, PAGE_SIZE);
  return (
    <section className="bg-surface border border-line rounded-lg shadow-card min-w-0">
      <header className="flex flex-wrap items-baseline justify-between gap-2 px-5 pt-4 pb-3">
        <h3 className="text-[15px] font-extrabold text-ink">{table.title}</h3>
        {table.description ? <p className="text-[12.5px] text-muted">{table.description}</p> : null}
      </header>
      {table.rows.length === 0 ? (
        <EmptyState icon={FileSearch} title="لا توجد نتائج" description={table.emptyText} compact />
      ) : (
        <>
          <div className="overflow-x-auto border-t border-line">
            <table className="w-full text-[13.5px]">
              <thead>
                <tr className="bg-subtle">
                  {table.columns.map((c) => (
                    <th
                      key={c.label}
                      scope="col"
                      className={cn('px-4 py-2.5 text-[12px] font-bold text-muted whitespace-nowrap border-b border-line', c.numeric ? 'text-left' : 'text-right', c.secondary && 'hidden lg:table-cell')}
                    >
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {slice.map((row, i) => (
                  <tr key={i} className="border-b border-line last:border-b-0 hover:bg-subtle/70">
                    {row.map((cell, j) => (
                      <td
                        key={j}
                        className={cn(
                          'px-4 py-2.5 align-middle',
                          table.columns[j]?.numeric ? 'text-left num whitespace-nowrap' : 'text-right',
                          table.columns[j]?.secondary && 'hidden lg:table-cell',
                          j === 0 && 'min-w-[120px]',
                        )}
                      >
                        <CellContent cell={cell} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              {table.footer?.length && current === pageCount ? (
                <tfoot>
                  {table.footer.map((row, i) => (
                    <tr key={i} className={cn('bg-subtle/80', i === 0 && 'border-t-2 border-ink/80')}>
                      {row.map((cell, j) => (
                        <td
                          key={j}
                          className={cn(
                            'px-4 py-2.5 font-bold',
                            table.columns[j]?.numeric ? 'text-left num whitespace-nowrap' : 'text-right',
                            table.columns[j]?.secondary && 'hidden lg:table-cell',
                          )}
                        >
                          <CellContent cell={cell} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tfoot>
              ) : null}
            </table>
          </div>
          {pageCount > 1 ? (
            <div className="px-5 pb-4">
              <Pagination page={current} pageCount={pageCount} total={table.rows.length} pageSize={PAGE_SIZE} onPage={setPage} />
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

const HIGHLIGHT_TONE: Partial<Record<CellTone, string>> = {
  in: 'bg-in-soft text-in',
  out: 'bg-out-soft text-out',
  waste: 'bg-waste-soft text-waste',
  adj: 'bg-adj-soft text-adj',
};

/** On-screen rendering of a report model. */
export function ReportView({ model }: { model: ReportModel }) {
  return (
    <div className="flex flex-col gap-5">
      <section aria-label="ملخص التقرير" className="grid gap-3 grid-cols-2 xl:grid-cols-4">
        {model.highlights.map((h) => (
          <div key={h.label} className={cn('rounded-lg p-4 min-w-0', h.tone && HIGHLIGHT_TONE[h.tone] ? HIGHLIGHT_TONE[h.tone] : 'bg-surface border border-line shadow-card')}>
            <p className={cn('text-[12.5px] font-bold', h.tone && HIGHLIGHT_TONE[h.tone] ? 'opacity-90' : 'text-muted')}>{h.label}</p>
            <p className={cn('text-[19px] font-extrabold leading-snug mt-1 num break-words', !(h.tone && HIGHLIGHT_TONE[h.tone]) && 'text-ink')}>{h.value}</p>
            {h.hint ? <p className="text-[12px] text-muted mt-0.5">{h.hint}</p> : null}
          </div>
        ))}
      </section>
      {model.tables.map((t) => (
        <TableView key={t.id} table={t} />
      ))}
    </div>
  );
}
