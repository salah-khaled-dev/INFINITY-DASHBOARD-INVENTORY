import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Download, Loader2, Printer, CheckCircle2, AlertCircle } from 'lucide-react';

interface DocumentPreviewPanelProps {
  fileName: string;
  documentLabel: string;
  children: ReactNode;
  /** Extra buttons shown next to print / PDF (e.g. Excel export). */
  extraActions?: ReactNode;
  /** 1123 when the document uses landscape pages. */
  sheetWidth?: number;
}

/**
 * PDF libraries (~600 KB) load only when an export is requested.
 * A stale dev-server chunk or a dropped connection fails the first import;
 * one retry covers the transient case, then the user gets a clear next step.
 */
async function loadPdfExporter() {
  try {
    return await import('../../utils/pdfExport');
  } catch {
    await new Promise((r) => setTimeout(r, 400));
    try {
      return await import('../../utils/pdfExport');
    } catch {
      throw new Error('تعذر تحميل أداة PDF. حدّث الصفحة (F5) ثم أعد المحاولة.');
    }
  }
}

/**
 * A4 preview with print and PDF actions. On narrow screens the sheets are scaled
 * down to fit; printing and PDF export always use the real A4 size.
 */
export function DocumentPreviewPanel({ fileName, documentLabel, children, extraActions, sheetWidth = 794 }: DocumentPreviewPanelProps) {
  const SHEET_WIDTH = sheetWidth;
  const sheetContainerRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [scale, setScale] = useState(1);
  const [contentHeight, setContentHeight] = useState(0);
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useLayoutEffect(() => {
    const stage = stageRef.current;
    const sheets = sheetContainerRef.current;
    if (!stage || !sheets) return;
    const update = () => {
      const available = stage.clientWidth - 32;
      setScale(Math.min(1, Math.max(0.3, available / SHEET_WIDTH)));
      setContentHeight(sheets.scrollHeight);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(stage);
    ro.observe(sheets);
    return () => ro.disconnect();
  }, [SHEET_WIDTH]);

  const handleDownloadPdf = async () => {
    if (!sheetContainerRef.current || isExporting) return;
    setIsExporting(true);
    setStatusMessage(null);
    try {
      const { exportContainerToPdf } = await loadPdfExporter();
      await exportContainerToPdf(sheetContainerRef.current, fileName);
      setStatusMessage({ type: 'success', text: `تم تصدير ملف PDF (${fileName}.pdf)` });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? `تعذر تصدير PDF: ${err.message}` : 'تعذر تصدير ملف PDF، أعد المحاولة.',
      });
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="space-y-4 print-reset">
      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-surface px-4 py-3">
        <div>
          <div className="text-[15px] font-extrabold text-ink">معاينة: {documentLabel}</div>
          <div className="text-[13px] text-muted mt-0.5">
            مقاس <span className="ltr-inline">A4</span> بالشعار الرسمي والخط العربي
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {extraActions}
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 h-10 rounded-md border border-line-strong bg-surface px-4 text-sm font-bold text-ink hover:bg-subtle transition-colors cursor-pointer"
          >
            <Printer className="size-4" />
            <span>طباعة</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={isExporting}
            className="inline-flex items-center gap-2 h-10 rounded-md bg-ink px-4 text-sm font-bold text-brand hover:bg-ink-2 disabled:opacity-60 transition-colors cursor-pointer"
          >
            {isExporting ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
            <span>{isExporting ? 'جاري إنشاء PDF…' : 'تصدير PDF'}</span>
          </button>
        </div>
      </div>

      {statusMessage ? (
        <div
          role="status"
          className={`no-print flex items-center gap-2 rounded-md px-4 py-2.5 text-[13px] font-bold border ${
            statusMessage.type === 'success' ? 'bg-in-soft border-in/30 text-in' : 'bg-waste-soft border-waste/30 text-waste'
          }`}
        >
          {statusMessage.type === 'success' ? <CheckCircle2 className="size-4 shrink-0" /> : <AlertCircle className="size-4 shrink-0" />}
          <span>{statusMessage.text}</span>
        </div>
      ) : null}

      <div
        ref={stageRef}
        className="rounded-lg border border-line bg-[#e6e9ef] p-4 overflow-hidden print:border-0 print:bg-white print:p-0 print:overflow-visible print-reset"
        style={{ height: contentHeight ? contentHeight * scale + 32 : undefined }}
      >
        <div
          ref={sheetContainerRef}
          className="print-only-container flex flex-col gap-6"
          style={{ width: SHEET_WIDTH, transform: `scale(${scale})`, transformOrigin: 'top right', marginInlineStart: scale < 1 ? 0 : 'auto', marginInlineEnd: scale < 1 ? 0 : 'auto' }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
