import type { ReportCell, ReportModel, ReportTable } from '../../../features/inventory/reports/model';
import { BrandedDocumentSheet } from '../BrandedDocumentSheet';

/*
 * A4 inventory report rendered from a ReportModel — same document language as
 * the daily closing: info strip, summary figures, navy-headed tables, totals
 * rows, and a sign-off block. Pages are filled by height budgets; continued
 * tables repeat their header; the last page shares its spare height between
 * sections instead of leaving one blank band at the bottom.
 */

const HEAD = 32;
const TITLE = 28;
const GAP = 18;
const INFO = 58;
const EMPTY = 56;
/**
 * Heights per orientation (px). Body height was calibrated against rendered
 * sheets; landscape is denser so a typical period summary fits one page.
 */
const DIM = {
  portrait: { body: 860, row: 27, footerRow: 29, figures: 84, signoff: 92 },
  landscape: { body: 570, row: 24, footerRow: 26, figures: 72, signoff: 44 },
};
/** Every row also draws a 1px bottom border. */
const BORDER = 1;
/** A split table always carries at least this many rows onto the next page. */
const MIN_CARRY = 3;

const INK = '#0F172A';
const MUTED = '#667085';
const FAINT = '#98a2b3';
const HAIR = '#E4E7EC';
const NUM = { fontVariantNumeric: 'tabular-nums' as const };

type TableBlock = { kind: 'table'; table: ReportTable; rows: ReportCell[][]; continued: boolean; withFooter: boolean; more: boolean; empty: boolean };
type Block = { kind: 'intro' } | TableBlock | { kind: 'signoff' };
interface Page {
  blocks: Block[];
  used: number;
}

function paginate(model: ReportModel): Page[] {
  const { body: budget, figures: FIGURES, signoff: SIGNOFF } = DIM[model.orientation];
  const ROW = DIM[model.orientation].row + BORDER;
  const FOOTER_ROW = DIM[model.orientation].footerRow + BORDER;
  const pages: Page[] = [];
  let blocks: Block[] = [{ kind: 'intro' }];
  let used = INFO + (model.highlights.length ? FIGURES + GAP : 0) + GAP;
  const newPage = () => {
    pages.push({ blocks, used });
    blocks = [];
    used = 0;
  };

  model.tables.forEach((table, t) => {
    const isFinalTable = t === model.tables.length - 1;
    // The sign-off block travels with the last rows of the final table.
    const tail = (table.footer?.length ?? 0) * FOOTER_ROW + (isFinalTable ? SIGNOFF + GAP : 0);
    if (table.rows.length === 0) {
      if (used + TITLE + HEAD + EMPTY + (isFinalTable ? SIGNOFF + GAP : 0) > budget) newPage();
      blocks.push({ kind: 'table', table, rows: [], continued: false, withFooter: false, more: false, empty: true });
      used += TITLE + HEAD + EMPTY + GAP;
      return;
    }
    let index = 0;
    let continued = false;
    while (index < table.rows.length) {
      if (used + TITLE + HEAD + ROW * 2 > budget) newPage();
      const room = Math.floor((budget - used - TITLE - HEAD) / ROW);
      const remaining = table.rows.length - index;
      let take = Math.min(room, remaining);
      if (take === remaining && used + TITLE + HEAD + take * ROW + tail > budget) {
        // Totals/sign-off don't fit: split, but carry a meaningful group of rows with them.
        take = Math.min(take - Math.ceil(tail / ROW), remaining - MIN_CARRY);
        if (take < MIN_CARRY) {
          const ownFooter = (table.footer?.length ?? 0) * FOOTER_ROW;
          if (used + TITLE + HEAD + remaining * ROW + ownFooter <= budget) {
            // The table and its totals fit together; only the sign-off moves on.
            take = remaining;
          } else if (used === 0) {
            take = Math.max(1, remaining - MIN_CARRY);
          } else {
            newPage();
            continue;
          }
        }
      }
      const finished = index + take >= table.rows.length;
      blocks.push({ kind: 'table', table, rows: table.rows.slice(index, index + take), continued, withFooter: finished, more: !finished, empty: false });
      used += TITLE + HEAD + take * ROW + (finished ? (table.footer?.length ?? 0) * FOOTER_ROW : 0) + GAP;
      index += take;
      continued = true;
      if (!finished) newPage();
    }
  });
  if (used + SIGNOFF > budget) newPage();
  blocks.push({ kind: 'signoff' });
  used += SIGNOFF;
  pages.push({ blocks, used });
  return pages.filter((p) => p.blocks.length > 0);
}

const toneColor: Record<string, string> = {
  in: '#08875e',
  out: '#3358d4',
  waste: '#d12e34',
  adj: '#a85b00',
  brand: '#6b6200',
  muted: FAINT,
  strong: INK,
};

function DocCell({ cell }: { cell: ReportCell }) {
  const color = cell.tone ? toneColor[cell.tone] : '#344054';
  return (
    <span style={{ color, fontWeight: cell.tone === 'strong' || cell.badge ? 700 : 500 }} className="block truncate">
      {cell.text}
    </span>
  );
}

function SectionTitle({ title, aside }: { title: React.ReactNode; aside?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 mb-2" style={{ minHeight: TITLE - 8 }}>
      <h2 className="text-[12px] font-extrabold" style={{ color: INK }}>
        {title}
      </h2>
      {aside ? (
        <span className="text-[9.5px] font-semibold truncate" style={{ color: FAINT }}>
          {aside}
        </span>
      ) : null}
    </div>
  );
}

function DocTable({ block, row: ROW, footerRow: FOOTER_ROW }: { block: TableBlock; row: number; footerRow: number }) {
  const { table } = block;
  const total = table.columns.reduce((s, c) => s + (c.width ?? 1), 0);
  const last = table.columns.length - 1;
  return (
    <section>
      <SectionTitle
        title={
          <>
            {table.title}
            {block.continued ? <span style={{ color: FAINT, fontWeight: 600 }}> — تابع</span> : null}
          </>
        }
        aside={!block.continued ? table.description : undefined}
      />
      <table className="w-full table-fixed border-collapse text-[10.5px]">
        <colgroup>
          {table.columns.map((c) => (
            <col key={c.label} style={{ width: `${((c.width ?? 1) / total) * 100}%` }} />
          ))}
        </colgroup>
        <thead>
          <tr style={{ height: HEAD, background: INK }}>
            {table.columns.map((c, i) => (
              <th
                key={c.label}
                className="px-2 font-bold text-white align-middle whitespace-nowrap overflow-hidden text-ellipsis text-[9.5px]"
                style={{
                  textAlign: c.numeric ? 'left' : 'right',
                  borderTopRightRadius: i === 0 ? 7 : 0,
                  borderBottomRightRadius: i === 0 ? 7 : 0,
                  borderTopLeftRadius: i === last ? 7 : 0,
                  borderBottomLeftRadius: i === last ? 7 : 0,
                }}
              >
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {block.empty ? (
            <tr style={{ height: EMPTY, borderBottom: `1px solid ${HAIR}` }}>
              <td colSpan={table.columns.length} className="text-center text-[11px] font-semibold" style={{ color: MUTED }}>
                {table.emptyText}
              </td>
            </tr>
          ) : (
            block.rows.map((row, i) => (
              <tr key={i} style={{ height: ROW, borderBottom: `1px solid ${HAIR}` }}>
                {row.map((cell, j) => (
                  <td key={j} className="px-2 overflow-hidden" style={{ textAlign: table.columns[j]?.numeric ? 'left' : 'right', ...NUM }}>
                    <DocCell cell={cell} />
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
        {block.withFooter && table.footer?.length ? (
          <tfoot>
            {table.footer.map((row, i) => (
              <tr key={i} style={{ height: FOOTER_ROW, background: '#F8F9FB', borderTop: i === 0 ? `1.5px solid ${INK}` : `1px solid ${HAIR}` }}>
                {row.map((cell, j) => (
                  <td key={j} className="px-2 font-bold overflow-hidden" style={{ textAlign: table.columns[j]?.numeric ? 'left' : 'right', ...NUM }}>
                    <DocCell cell={{ ...cell, tone: cell.tone === 'muted' ? 'muted' : (cell.tone ?? 'strong') }} />
                  </td>
                ))}
              </tr>
            ))}
          </tfoot>
        ) : null}
      </table>
      {block.more ? (
        <p className="text-[9.5px] font-semibold mt-1.5 text-left" style={{ color: FAINT }}>
          يتبع في الصفحة التالية ←
        </p>
      ) : null}
    </section>
  );
}

function Intro({ model, compact }: { model: ReportModel; compact: boolean }) {
  return (
    <>
      {/* Report information strip */}
      <section className="flex rounded-[10px] overflow-hidden" style={{ background: '#F8F9FB', border: `1px solid ${HAIR}` }}>
        {model.filters.map((f, i) => (
          <div key={f.label} className="px-4 py-2.5 min-w-0" style={{ flex: f.label === 'الفترة' ? 2 : 1, borderInlineStart: i ? `1px solid ${HAIR}` : undefined }}>
            <div className="text-[9.5px] font-bold" style={{ color: MUTED }}>
              {f.label}
            </div>
            <div className="text-[12px] font-extrabold mt-0.5 truncate" style={{ color: INK }}>
              {f.value}
            </div>
          </div>
        ))}
      </section>

      {/* Key figures */}
      {model.highlights.length ? (
        <section className="grid gap-3" style={{ gridTemplateColumns: `repeat(${model.highlights.length}, minmax(0,1fr))` }}>
          {model.highlights.map((h) => (
            <div key={h.label} className={`relative rounded-[10px] px-4 overflow-hidden ${compact ? 'pt-2.5 pb-2' : 'pt-3 pb-2.5'}`} style={{ border: `1px solid ${HAIR}`, background: '#ffffff' }}>
              <span className="absolute top-0 inset-x-0 h-[3px]" style={{ background: h.tone ? toneColor[h.tone] : '#FBE90A' }} />
              <div className="text-[10px] font-bold" style={{ color: MUTED }}>
                {h.label}
              </div>
              <div className="text-[17px] font-extrabold mt-1 leading-tight truncate" style={{ color: h.tone ? toneColor[h.tone] : INK, ...NUM }}>
                {h.value}
              </div>
              {h.hint ? (
                <div className="text-[9.5px] mt-0.5 truncate" style={{ color: FAINT }}>
                  {h.hint}
                </div>
              ) : null}
            </div>
          ))}
        </section>
      ) : null}
    </>
  );
}

function SignOff({ compact }: { compact: boolean }) {
  const fields = ['أعدّه', 'راجعه واعتمده', 'التاريخ'];
  if (compact) {
    // Landscape: one line — label and writing rule side by side.
    return (
      <section className="grid grid-cols-3 gap-8 pt-1" style={{ breakInside: 'avoid' }}>
        {fields.map((label) => (
          <div key={label} className="flex items-end gap-3">
            <span className="text-[10px] font-bold shrink-0 pb-1" style={{ color: MUTED }}>
              {label}
            </span>
            <span className="flex-1 h-[34px]" style={{ borderBottom: `1px solid ${FAINT}` }} />
          </div>
        ))}
      </section>
    );
  }
  return (
    <section style={{ breakInside: 'avoid' }}>
      <SectionTitle title="الاعتماد" />
      <div className="grid grid-cols-3 gap-8">
        {fields.map((label) => (
          <div key={label}>
            <div className="text-[10px] font-bold" style={{ color: MUTED }}>
              {label}
            </div>
            <div className="h-[40px]" style={{ borderBottom: `1px solid ${FAINT}` }} />
          </div>
        ))}
      </div>
    </section>
  );
}

export function ReportDocument({ model, generatedAt }: { model: ReportModel; generatedAt: string }) {
  const pages = paginate(model);
  const dim = DIM[model.orientation];
  const budget = dim.body;
  return (
    <>
      {pages.map((page, p) => {
        const isLast = p === pages.length - 1;
        // Share the last page's spare height between its sections (bounded).
        const spare = Math.max(0, budget - page.used);
        const gap = isLast ? 18 + Math.min(22, Math.round(spare / (page.blocks.length + 2))) : 18;
        return (
          <BrandedDocumentSheet
            key={p}
            title={model.title}
            subtitle={model.periodLabel}
            issueLabel="تاريخ الطباعة"
            issueDate={generatedAt}
            generatedAt={generatedAt}
            pageNumber={p + 1}
            totalPages={pages.length}
            orientation={model.orientation}
            bodyGap={gap}
          >
            {page.blocks.map((block, i) =>
              block.kind === 'intro' ? (
                <Intro key={i} model={model} compact={model.orientation === 'landscape'} />
              ) : block.kind === 'signoff' ? (
                <SignOff key={i} compact={model.orientation === 'landscape'} />
              ) : (
                <DocTable key={i} block={block} row={dim.row} footerRow={dim.footerRow} />
              ),
            )}
          </BrandedDocumentSheet>
        );
      })}
    </>
  );
}
