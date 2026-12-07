import { formatMoney } from '../../../lib/calculations/quantity';
import { longDate, stampNow, startOfDateKey, weekdayName } from '../../../lib/dates';
import { PAYMENT_LABELS, type ClosingDraft, type ClosingTotals, type RowResult } from '../../../features/daily-closing/closing';
import { BrandedDocumentSheet } from '../BrandedDocumentSheet';

interface DailyClosingDocumentProps {
  /** A working draft, or the header of a finalized snapshot. */
  draft: Pick<ClosingDraft, 'date' | 'managerName' | 'blankRows'>;
  totals: ClosingTotals;
  generatedAt: string;
  /** Set for a finalized (closed) day: printed as the approval time. */
  finalizedAt?: number;
  /** Latest owner-approved correction of a closed day. */
  lastModified?: { at: number; reason: string };
}

/*
 * Daily sales closing — official A4 portrait document.
 * Composition (top → bottom): closing info strip, invoice table, financial
 * summary band (sales − collected = outstanding), then payment breakdown and
 * signatures side by side. Signatures follow the content directly instead of
 * being pushed to the page bottom, so there is no dead band in the middle.
 *
 * Pagination is by estimated row height: long names wrap (never cut), and the
 * last page always keeps the summary, breakdown and signatures together.
 * Business data and calculations come unchanged from `calculateClosing`.
 */

const INK = '#0F172A';
const TEXT = '#344054';
const MUTED = '#667085';
const FAINT = '#98a2b3';
const HAIR = '#E4E7EC';
const NUM = { fontVariantNumeric: 'tabular-nums' as const };

/** Vertical budgets (px) for table rows, measured against the rendered sheet. */
const BUDGET = {
  /** Only page: info strip + table + summary + breakdown/signatures. */
  single: 300,
  /** First of several pages: info strip + table. */
  first: 700,
  /** Middle pages: table only. */
  middle: 770,
  /** Last of several pages: table + summary + breakdown/signatures. */
  last: 360,
};
const ROW_BASE = 30;
const ROW_EXTRA_LINE = 14;

/** Widths tuned so headings and money never wrap awkwardly on A4 (content width ≈ 698 px). */
const COLS: Array<{ label: string; lines?: [string, string]; width: string; numeric?: boolean; chars?: number }> = [
  { label: '#', width: '3.5%' },
  { label: 'رقم الفاتورة', width: '9.5%' },
  { label: 'اسم العميل', width: '14.5%', chars: 14 },
  { label: 'رقم الجوال', width: '11%' },
  { label: 'الخدمة / الوصف', width: '17%', chars: 17 },
  { label: 'مبلغ الفاتورة شامل الضريبة', lines: ['مبلغ الفاتورة', 'شامل الضريبة'], width: '12%', numeric: true },
  { label: 'طريقة الدفع', width: '9.5%' },
  { label: 'المبلغ المدفوع', width: '11%', numeric: true },
  { label: 'المبلغ المتبقي', width: '12%', numeric: true },
];

type Line = RowResult | null;

function lineHeight(line: Line): number {
  if (!line) return ROW_BASE;
  // Conservative chars-per-line so the estimate never undershoots real wrapping.
  const lines = (text: string, chars: number) => Math.min(8, Math.max(1, Math.ceil(text.trim().length / chars)));
  const n = Math.max(lines(line.row.customer, COLS[2].chars!), lines(line.row.description, COLS[4].chars!));
  return ROW_BASE + (n - 1) * ROW_EXTRA_LINE;
}

/** Greedy fill by height; the final page must also fit the closing sections. */
function paginate(lines: Line[]): Line[][] {
  const total = lines.reduce((s, l) => s + lineHeight(l), 0);
  if (total <= BUDGET.single) return [lines];
  const pages: Line[][] = [];
  let i = 0;
  while (i < lines.length) {
    const budget = pages.length === 0 ? BUDGET.first : BUDGET.middle;
    const page: Line[] = [];
    let used = 0;
    while (i < lines.length && used + lineHeight(lines[i]) <= budget) {
      used += lineHeight(lines[i]);
      page.push(lines[i]);
      i += 1;
    }
    pages.push(page);
    const rest = lines.slice(i).reduce((s, l) => s + lineHeight(l), 0);
    if (rest <= BUDGET.last) break;
  }
  const last = lines.slice(i);
  // Never leave the totals alone on a page: carry a few rows over with them.
  const prev = pages[pages.length - 1];
  let carried = last.reduce((s, l) => s + lineHeight(l), 0);
  while (last.length < 3 && prev.length > 1 && carried + lineHeight(prev[prev.length - 1]) <= BUDGET.last) {
    const moved = prev.pop()!;
    carried += lineHeight(moved);
    last.unshift(moved);
  }
  pages.push(last);
  return pages;
}

function InvoiceRow({ n, line }: { n: number; line: Line }) {
  const td = 'px-1.5 py-[7px] text-[10.5px] leading-[14px] align-top';
  // Long names wrap in full — nothing is cut from a financial record.
  const wrap = { overflowWrap: 'anywhere' as const };
  if (!line) {
    // Intentional manual-entry line: numbered, with faint column guides for handwriting.
    return (
      <tr style={{ height: ROW_BASE, borderBottom: '1px solid #D0D5DD' }}>
        <td className={td} style={{ color: FAINT, textAlign: 'center' }}>
          {n}
        </td>
        {COLS.slice(1).map((c) => (
          <td key={c.label} style={{ borderInlineStart: '1px dotted #E4E7EC' }} />
        ))}
      </tr>
    );
  }
  return (
    <tr style={{ minHeight: ROW_BASE, borderBottom: `1px solid ${HAIR}`, breakInside: 'avoid' }}>
      <td className={td} style={{ color: FAINT, textAlign: 'center', ...NUM }}>
        {n}
      </td>
      <td className={td} style={{ color: INK, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', ...NUM }} title={line.row.invoiceNo}>
        {line.row.invoiceNo}
      </td>
      <td className={td} style={{ color: TEXT }}>
        <span style={wrap}>{line.row.customer}</span>
      </td>
      <td className={td} dir="ltr" style={{ color: TEXT, textAlign: 'right', overflowWrap: 'anywhere', ...NUM }}>
        {line.row.mobile}
      </td>
      <td className={td} style={{ color: TEXT }}>
        <span style={wrap}>{line.row.description}</span>
      </td>
      <td className={td} style={{ color: INK, fontWeight: 700, textAlign: 'left', ...NUM }}>
        {formatMoney(line.amount)}
      </td>
      <td className={td} style={{ color: TEXT }}>
        {line.row.method ? PAYMENT_LABELS[line.row.method] : ''}
      </td>
      <td className={td} style={{ color: TEXT, textAlign: 'left', ...NUM }}>
        {formatMoney(line.paid)}
      </td>
      <td className={td} style={{ color: INK, fontWeight: line.outstanding > 0 ? 800 : 500, textAlign: 'left', ...NUM }}>
        {formatMoney(line.outstanding)}
      </td>
    </tr>
  );
}

function SectionTitle({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between mb-2">
      <h2 className="text-[12px] font-extrabold" style={{ color: INK }}>
        {children}
      </h2>
      {aside ? (
        <span className="text-[10px] font-semibold" style={{ color: MUTED }}>
          {aside}
        </span>
      ) : null}
    </div>
  );
}

export function DailyClosingDocument({ draft, totals, generatedAt, finalizedAt, lastModified }: DailyClosingDocumentProps) {
  const filled = totals.rows.filter((r) => !r.isEmpty);
  const hasData = filled.length > 0;
  const lines: Line[] = [...filled, ...Array.from({ length: draft.blankRows }, () => null)];
  const pages = paginate(lines);
  const offsets = pages.map((_, i) => pages.slice(0, i).reduce((n, p) => n + p.length, 0));
  const dateMs = startOfDateKey(draft.date);
  const amount = (v: number) => (hasData ? formatMoney(v) : '');
  // Spare height on the last page is shared between the section gaps (max +26px each).
  const lastBudget = pages.length === 1 ? BUDGET.single : BUDGET.last;
  const spare = Math.max(0, lastBudget - pages[pages.length - 1].reduce((sum, l) => sum + lineHeight(l), 0));
  const lastGap = 20 + Math.min(26, Math.round(spare / 5));

  return (
    <>
      {pages.map((pageLines, pageIndex) => {
        const isLast = pageIndex === pages.length - 1;
        const isFirst = pageIndex === 0;
        return (
          <BrandedDocumentSheet
            key={pageIndex}
            title="الإغلاق اليومي للمبيعات"
            subtitle="المبالغ بالريال السعودي وشاملة الضريبة"
            issueLabel="تاريخ الطباعة"
            issueDate={generatedAt}
            generatedAt={generatedAt}
            pageNumber={pageIndex + 1}
            totalPages={pages.length}
            bodyGap={isLast ? lastGap : 20}
          >
            {/* Closing information */}
            {isFirst ? (
              <section className={finalizedAt ? 'grid grid-cols-4 rounded-[10px]' : 'grid grid-cols-3 rounded-[10px]'} style={{ background: '#F8F9FB', border: `1px solid ${HAIR}` }}>
                {[
                  { label: 'تاريخ الإغلاق', value: longDate(dateMs) },
                  { label: 'اليوم', value: weekdayName(dateMs) },
                  { label: 'مدير الفرع', value: draft.managerName.trim() },
                  ...(finalizedAt ? [{ label: 'الحالة / وقت الاعتماد', value: `مغلق · ${stampNow(finalizedAt)}` }] : []),
                ].map((m, i) => (
                  <div key={m.label} className="px-4 py-2.5" style={{ borderInlineStart: i ? `1px solid ${HAIR}` : undefined }}>
                    <div className="text-[9.5px] font-bold" style={{ color: MUTED }}>
                      {m.label}
                    </div>
                    {m.value ? (
                      <div className="text-[13px] font-extrabold mt-0.5" style={{ color: INK }}>
                        {m.value}
                      </div>
                    ) : (
                      <div className="mt-3.5" style={{ borderBottom: `1px dotted ${FAINT}`, width: '85%' }} />
                    )}
                  </div>
                ))}
              </section>
            ) : null}
            {isFirst && lastModified ? (
              <p className="text-[10px] font-semibold -mt-2" style={{ color: TEXT }}>
                آخر تعديل: <span style={NUM}>{stampNow(lastModified.at)}</span> — السبب: {lastModified.reason}
              </p>
            ) : null}

            {/* Invoice table — header repeats on every page */}
            <section>
              <SectionTitle aside={isFirst && hasData ? `${totals.invoiceCount} فاتورة` : undefined}>
                تفاصيل الفواتير
                {!isFirst ? <span style={{ color: FAINT, fontWeight: 600 }}> — تابع</span> : null}
              </SectionTitle>
              <table className="w-full table-fixed border-collapse">
                <colgroup>
                  {COLS.map((c) => (
                    <col key={c.label} style={{ width: c.width }} />
                  ))}
                </colgroup>
                <thead>
                  <tr style={{ background: INK }}>
                    {COLS.map((c, i) => (
                      <th
                        key={c.label}
                        className="px-1.5 py-2 text-[9.5px] font-bold leading-[13px] align-middle whitespace-nowrap"
                        style={{
                          color: '#ffffff',
                          textAlign: c.label === '#' ? 'center' : c.numeric ? 'left' : 'right',
                          borderTopRightRadius: i === 0 ? 7 : 0,
                          borderBottomRightRadius: i === 0 ? 7 : 0,
                          borderTopLeftRadius: i === COLS.length - 1 ? 7 : 0,
                          borderBottomLeftRadius: i === COLS.length - 1 ? 7 : 0,
                        }}
                      >
                        {c.lines ? (
                          <>
                            {c.lines[0]}
                            <br />
                            <span style={{ fontWeight: 600, opacity: 0.75 }}>{c.lines[1]}</span>
                          </>
                        ) : (
                          c.label
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {pageLines.length === 0 && isFirst ? (
                    <tr style={{ borderBottom: `1px solid ${HAIR}` }}>
                      <td colSpan={COLS.length} className="py-6 text-center text-[11px] font-semibold" style={{ color: MUTED }}>
                        لا توجد فواتير مسجلة لهذا اليوم
                      </td>
                    </tr>
                  ) : (
                    pageLines.map((line, i) => <InvoiceRow key={i} n={offsets[pageIndex] + i + 1} line={line} />)
                  )}
                </tbody>
                {isLast && hasData ? (
                  <tfoot>
                    <tr style={{ height: 32, background: '#F8F9FB', borderTop: `1.5px solid ${INK}` }}>
                      <td />
                      <td colSpan={4} className="px-1.5 text-[10.5px] font-extrabold" style={{ color: INK }}>
                        الإجمالي — {totals.invoiceCount} {totals.invoiceCount === 1 ? 'فاتورة' : 'فواتير'}
                      </td>
                      <td className="px-1.5 text-[10.5px] font-extrabold" style={{ color: INK, textAlign: 'left', ...NUM }}>
                        {formatMoney(totals.totalSales)}
                      </td>
                      <td />
                      <td className="px-1.5 text-[10.5px] font-extrabold" style={{ color: INK, textAlign: 'left', ...NUM }}>
                        {formatMoney(totals.totalCollected)}
                      </td>
                      <td className="px-1.5 text-[10.5px] font-extrabold" style={{ color: INK, textAlign: 'left', ...NUM }}>
                        {formatMoney(totals.outstanding)}
                      </td>
                    </tr>
                  </tfoot>
                ) : null}
              </table>
              {!isLast ? (
                <p className="text-[10px] font-semibold mt-2 text-left" style={{ color: FAINT }}>
                  يتبع في الصفحة {pageIndex + 2} ←
                </p>
              ) : null}
            </section>

            {isLast ? (
              <>
                {/* Financial summary: the relationship is written out */}
                <section style={{ breakInside: 'avoid' }}>
                  <SectionTitle>الملخص المالي</SectionTitle>
                  <div className="grid items-stretch rounded-[12px] overflow-hidden" style={{ gridTemplateColumns: '1fr 28px 1fr 28px 1fr', border: `1px solid ${HAIR}` }}>
                    <SummaryFigure label="إجمالي المبيعات" value={amount(totals.totalSales)} strong />
                    <Operator symbol="−" />
                    <SummaryFigure label="إجمالي المحصّل" value={amount(totals.totalCollected)} />
                    <Operator symbol="=" />
                    <SummaryFigure label="إجمالي المتبقي (ذمم)" value={amount(totals.outstanding)} accent />
                  </div>
                </section>

                {/* Breakdown + signatures */}
                <section className="grid gap-8 items-start" style={{ gridTemplateColumns: '1.25fr 1fr', breakInside: 'avoid' }}>
                  <div>
                    <SectionTitle>تفصيل طرق الدفع</SectionTitle>
                    <table className="w-full border-collapse text-[10.5px]">
                      <thead>
                        <tr style={{ borderBottom: `1.5px solid ${INK}` }}>
                          {['طريقة الدفع', 'عدد الفواتير', 'المبلغ المحصّل'].map((h, i) => (
                            <th key={h} className="pb-1.5 font-bold" style={{ color: '#475467', textAlign: i === 0 ? 'right' : 'left' }}>
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {totals.breakdown.map((b) => (
                          <tr key={b.method} style={{ height: 25, borderBottom: `1px solid ${HAIR}` }}>
                            <td className="font-bold" style={{ color: INK }}>
                              {PAYMENT_LABELS[b.method]}
                            </td>
                            <td style={{ color: hasData && b.count ? TEXT : FAINT, textAlign: 'left', ...NUM }}>{hasData ? b.count : ''}</td>
                            <td style={{ color: hasData && b.paid ? INK : FAINT, fontWeight: 700, textAlign: 'left', ...NUM }}>{amount(b.paid)}</td>
                          </tr>
                        ))}
                        <tr style={{ height: 29, background: '#F8F9FB' }}>
                          <td className="font-extrabold px-1" style={{ color: INK }}>
                            المجموع
                          </td>
                          <td className="font-extrabold" style={{ color: INK, textAlign: 'left', ...NUM }}>
                            {hasData ? totals.invoiceCount : ''}
                          </td>
                          <td className="font-extrabold px-1" style={{ color: INK, textAlign: 'left', ...NUM }}>
                            {amount(totals.totalCollected)}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                    <p className="text-[9px] mt-1.5" style={{ color: FAINT }}>
                      المجموع = إجمالي المحصّل. مبلغ الذمم هو المحصّل من فواتير الذمم، والمتبقي في الملخص المالي.
                    </p>
                  </div>

                  <div>
                    <SectionTitle>الاعتماد</SectionTitle>
                    <div className="flex flex-col gap-3">
                      {[
                        { label: 'مدير الفرع', value: draft.managerName.trim() },
                        { label: 'التوقيع', value: '' },
                        { label: 'التاريخ', value: '' },
                      ].map((s) => (
                        <div key={s.label} className="flex items-end gap-3">
                          <span className="w-[62px] shrink-0 text-[10.5px] font-bold pb-1" style={{ color: MUTED }}>
                            {s.label}
                          </span>
                          <span className="flex-1 h-[42px] flex items-end pb-1 text-[11.5px] font-bold" style={{ color: INK, borderBottom: `1px solid ${s.value ? HAIR : '#98a2b3'}` }}>
                            {s.value}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </section>
              </>
            ) : null}
          </BrandedDocumentSheet>
        );
      })}
    </>
  );
}

function SummaryFigure({ label, value, strong, accent }: { label: string; value: string; strong?: boolean; accent?: boolean }) {
  return (
    <div className="px-4 py-3.5 relative" style={{ background: accent ? '#FFFDE6' : '#ffffff' }}>
      {accent ? <span className="absolute top-0 inset-x-0 h-[3px]" style={{ background: '#FBE90A' }} /> : null}
      <div className="text-[10.5px] font-bold" style={{ color: MUTED }}>
        {label}
      </div>
      {value ? (
        <div className="mt-1.5 flex items-baseline gap-1.5" style={NUM}>
          <span className={strong ? 'text-[23px] font-extrabold leading-none' : 'text-[19px] font-extrabold leading-none'} style={{ color: INK }}>
            {value}
          </span>
          <span className="text-[10px] font-bold" style={{ color: MUTED }}>
            ر.س
          </span>
        </div>
      ) : (
        <div className="mt-6" style={{ borderBottom: `1px dotted ${FAINT}` }} />
      )}
    </div>
  );
}

function Operator({ symbol }: { symbol: string }) {
  return (
    <div className="grid place-items-center text-[16px] font-bold" style={{ color: FAINT, background: '#F8F9FB', borderInline: `1px solid ${HAIR}` }} aria-hidden>
      {symbol}
    </div>
  );
}
