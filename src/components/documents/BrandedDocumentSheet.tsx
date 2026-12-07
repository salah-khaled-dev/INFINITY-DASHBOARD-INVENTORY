import type { ReactNode } from 'react';
import { BRAND_IDENTITY } from '../../brand/brandConfig';
import { BrandLogo } from '../brand/BrandLogo';

export type SheetOrientation = 'portrait' | 'landscape';

interface BrandedDocumentSheetProps {
  title: string;
  /** One line under the title, e.g. the report period. */
  subtitle?: string;
  documentNumber?: string;
  /** Already formatted issue date (Arabic). */
  issueDate: string;
  /** Label for issueDate, e.g. "تاريخ الطباعة". */
  issueLabel?: string;
  generatedAt: string;
  pageNumber?: number;
  totalPages?: number;
  orientation?: SheetOrientation;
  /** Vertical gap between body sections (px); documents widen it when the page has room. */
  bodyGap?: number;
  children: ReactNode;
}

/**
 * Official INFINITY BRIGHT A4 page (portrait or landscape).
 * Minimal corporate style: compact brand block, navy type on white paper,
 * hairline rules and a single short yellow accent under the header.
 * Colours are hex on purpose so PDF rasterisation matches print exactly.
 */
export function BrandedDocumentSheet({
  title,
  subtitle,
  documentNumber,
  issueDate,
  issueLabel = 'تاريخ الإصدار',
  generatedAt,
  pageNumber = 1,
  totalPages = 1,
  orientation = 'portrait',
  bodyGap = 20,
  children,
}: BrandedDocumentSheetProps) {
  const landscape = orientation === 'landscape';
  return (
    <article
      className={`ib-a4-sheet ${landscape ? 'ib-a4-landscape' : ''} bg-white text-[#0F172A] shadow-[0_1px_3px_rgb(16_24_40/0.08),0_8px_24px_-12px_rgb(16_24_40/0.18)] overflow-hidden`}
      dir="rtl"
      data-orientation={orientation}
    >
      <div className={landscape ? 'px-12 pt-9' : 'px-12 pt-11'}>
        <header className="flex items-start justify-between gap-8">
          <div className="flex items-center gap-3">
            <BrandLogo size={26} variant="framed" className="rounded-[9px]" />
            <div className="leading-tight">
              <div className="ltr-inline text-[12.5px] font-extrabold tracking-[0.16em] text-[#0F172A]" dir="ltr">
                {BRAND_IDENTITY.brandName}
              </div>
              <div className="text-[11.5px] font-semibold text-[#475467] mt-0.5">{BRAND_IDENTITY.legalName}</div>
            </div>
          </div>
          <div className="text-left">
            <h1 className="text-[19px] font-extrabold text-[#0F172A] leading-tight">{title}</h1>
            {subtitle ? <p className="text-[11.5px] font-semibold text-[#475467] mt-1">{subtitle}</p> : null}
          </div>
        </header>

        <div className="mt-5 flex items-center gap-0">
          <span className="h-[3px] w-10 rounded-full bg-[#FBE90A]" />
          <span className="h-px flex-1 bg-[#E4E7EC]" />
        </div>

        <dl className="mt-2.5 flex flex-wrap gap-x-8 gap-y-1 text-[10.5px] text-[#667085]">
          <div className="flex gap-1.5">
            <dt>{issueLabel}:</dt>
            <dd className="font-bold text-[#344054]">{issueDate}</dd>
          </div>
          {documentNumber ? (
            <div className="flex gap-1.5">
              <dt>رقم المستند:</dt>
              <dd className="font-bold text-[#344054] ltr-inline">{documentNumber}</dd>
            </div>
          ) : null}
        </dl>
      </div>

      <main className={`${landscape ? 'px-12 py-5' : 'px-12 py-6'} flex-1 flex flex-col`} style={{ gap: bodyGap }}>
        {children}
      </main>

      <footer className={`${landscape ? 'px-12 pb-6' : 'px-12 pb-8'} mt-auto`}>
        <div className="h-px bg-[#E4E7EC] mb-3" />
        <div className="flex items-center justify-between gap-4 text-[10px] text-[#667085]">
          <span>
            <span className="ltr-inline font-bold text-[#344054]" dir="ltr">
              {BRAND_IDENTITY.brandName}
            </span>{' '}
            — {BRAND_IDENTITY.legalName}
          </span>
          <span>
            أُنشئ في <span className="ltr-inline font-semibold text-[#344054]">{generatedAt}</span>
          </span>
          {totalPages > 1 ? (
            <span className="font-bold text-[#344054]">
              صفحة {pageNumber} من {totalPages}
            </span>
          ) : (
            <span />
          )}
        </div>
      </footer>
    </article>
  );
}
