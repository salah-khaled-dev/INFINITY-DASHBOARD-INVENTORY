import { useMemo, useState } from 'react';
import { AlertTriangle, ArrowLeftRight, Boxes, FileSpreadsheet, FileText, RotateCcw, Search, Sigma, PackageX, type LucideIcon } from 'lucide-react';
import { DocumentPreviewPanel } from '../../../components/documents/DocumentPreviewPanel';
import { ReportDocument } from '../../../components/documents/templates/ReportDocument';
import { useToast } from '../../../design-system/overlays';
import { Button, cn, Field, Input, PageHeader, Select } from '../../../design-system/primitives';
import { addDays, stampNow, startOfDateKey, startOfDay, toDateKey, todayKey } from '../../../lib/dates';
import { downloadBlob } from '../data/backup';
import { useInventory } from '../InventoryProvider';
import { MOVEMENT_LABELS, type MovementType } from '../types';
import {
  buildLowStockReport,
  buildMovementsReport,
  buildStockReport,
  buildSummaryReport,
  buildWasteReport,
  type ReportFilters,
} from './builders';
import type { ReportKind } from './model';
import { reportXlsxBlob } from './exportXlsx';
import { ReportView } from './ReportView';

type Preset = 'today' | 'last7' | 'last30' | 'month' | 'custom';

const REPORTS: Array<{ kind: ReportKind; label: string; hint: string; icon: LucideIcon; period: boolean }> = [
  { kind: 'summary', label: 'ملخص الفترة', hint: 'أول المدة، الوارد، الخارج، الهالك، آخر المدة', icon: Sigma, period: true },
  { kind: 'movements', label: 'حركة المخزون', hint: 'كل حركة بالرصيد قبلها وبعدها', icon: ArrowLeftRight, period: true },
  { kind: 'stock', label: 'أرصدة الأصناف', hint: 'الرصيد الحالي واللفات والحد الأدنى', icon: Boxes, period: false },
  { kind: 'waste', label: 'الهالك', hint: 'حسب الصنف والسبب والتفاصيل', icon: PackageX, period: true },
  { kind: 'low', label: 'النواقص', hint: 'الأصناف مقابل الحد الأدنى', icon: AlertTriangle, period: false },
];

const PRESETS: Array<{ value: Preset; label: string }> = [
  { value: 'today', label: 'اليوم' },
  { value: 'last7', label: 'آخر 7 أيام' },
  { value: 'last30', label: 'آخر 30 يومًا' },
  { value: 'month', label: 'هذا الشهر' },
  { value: 'custom', label: 'فترة مخصصة' },
];

const TYPES: MovementType[] = ['incoming', 'outgoing', 'waste', 'adjustment', 'opening'];

function presetRange(preset: Preset, from: string, to: string): { from: number; to: number } {
  const today = startOfDay(Date.now());
  switch (preset) {
    case 'today':
      return { from: today, to: addDays(today, 1) };
    case 'last7':
      return { from: addDays(today, -6), to: addDays(today, 1) };
    case 'last30':
      return { from: addDays(today, -29), to: addDays(today, 1) };
    case 'month': {
      const d = new Date(today);
      return { from: new Date(d.getFullYear(), d.getMonth(), 1).getTime(), to: addDays(today, 1) };
    }
    case 'custom': {
      const a = startOfDateKey(from <= to ? from : to);
      const b = startOfDateKey(from <= to ? to : from);
      return { from: a, to: addDays(b, 1) };
    }
  }
}

export function ReportsPage() {
  const { data, unitsById, categoriesById } = useInventory();
  const toast = useToast();
  const [kind, setKind] = useState<ReportKind>('summary');
  const [preset, setPreset] = useState<Preset>('today');
  const [from, setFrom] = useState(toDateKey(addDays(Date.now(), -6)));
  const [to, setTo] = useState(todayKey());
  const [categoryId, setCategoryId] = useState('');
  const [productId, setProductId] = useState('');
  const [type, setType] = useState<MovementType | ''>('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<ReportFilters['sort']>('newest');
  const [showPreview, setShowPreview] = useState(false);

  const meta = REPORTS.find((r) => r.kind === kind)!;
  const range = presetRange(preset, from, to);
  const products = data.products.filter((p) => !categoryId || p.categoryId === categoryId);

  const model = useMemo(() => {
    const ctx = { data, unitsById, categoriesById };
    const filters: ReportFilters = {
      ...range,
      categoryId: categoryId || null,
      productId: productId || null,
      type: type || null,
      search,
      sort,
    };
    switch (kind) {
      case 'summary':
        return buildSummaryReport(ctx, filters);
      case 'movements':
        return buildMovementsReport(ctx, filters);
      case 'stock':
        return buildStockReport(ctx, filters);
      case 'waste':
        return buildWasteReport(ctx, filters);
      case 'low':
        return buildLowStockReport(ctx, filters);
    }
    // range object identity changes each render; depend on its numbers
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, unitsById, categoriesById, kind, range.from, range.to, categoryId, productId, type, search, sort]);

  const hasFilters = Boolean(categoryId || productId || type || search);
  const resetFilters = () => {
    setCategoryId('');
    setProductId('');
    setType('');
    setSearch('');
  };

  const exportExcel = () => {
    try {
      downloadBlob(`infinity-bright-${model.fileStem}.xlsx`, reportXlsxBlob(model));
      toast({ tone: 'success', title: 'تم تصدير ملف Excel', description: `${model.title} — ${model.tables.length} ورقة` });
    } catch (err) {
      toast({ tone: 'error', title: 'تعذر تصدير Excel', description: err instanceof Error ? err.message : undefined });
    }
  };

  return (
    <div>
      <PageHeader
        title="التقارير"
        description="تقارير محسوبة من الحركات المسجلة فعلًا. كل وحدة قياس تُجمع وحدها."
        actions={
          <>
            <Button icon={FileSpreadsheet} onClick={exportExcel}>
              تصدير Excel
            </Button>
            <Button variant="dark" icon={FileText} onClick={() => setShowPreview((v) => !v)} aria-expanded={showPreview}>
              {showPreview ? 'إخفاء المعاينة' : 'طباعة / PDF'}
            </Button>
          </>
        }
      />

      {/* Report type */}
      <nav aria-label="نوع التقرير" className="no-print grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-2 mb-4">
        {REPORTS.map((r) => {
          const Icon = r.icon;
          const activeTab = r.kind === kind;
          return (
            <button
              key={r.kind}
              type="button"
              onClick={() => {
                setKind(r.kind);
                setShowPreview(false);
              }}
              aria-pressed={activeTab}
              className={cn(
                'group text-right rounded-lg px-3.5 py-3 transition-[background-color,box-shadow,color] cursor-pointer',
                activeTab ? 'bg-surface shadow-raised ring-1 ring-line-strong' : 'hover:bg-surface/70 ring-1 ring-transparent hover:ring-line',
              )}
            >
              <span className="flex items-center gap-2">
                <span className={cn('grid place-items-center size-7 rounded-[8px]', activeTab ? 'bg-ink text-brand' : 'bg-ink/[0.05] text-muted group-hover:text-ink-3')}>
                  <Icon className="size-4" strokeWidth={1.9} aria-hidden />
                </span>
                <span className={cn('text-[14px] font-extrabold', activeTab ? 'text-ink' : 'text-ink-3')}>{r.label}</span>
              </span>
              <span className="block text-[12px] text-muted mt-1.5 leading-snug">{r.hint}</span>
            </button>
          );
        })}
      </nav>

      {/* Filters */}
      <section aria-label="الفلاتر" className="no-print bg-surface border border-line rounded-lg shadow-card p-4 flex flex-col gap-4 mb-6">
        {meta.period ? (
          <div className="flex flex-wrap items-end gap-3">
            <div role="radiogroup" aria-label="الفترة" className="flex flex-wrap gap-1.5">
              {PRESETS.map((p) => (
                <button
                  key={p.value}
                  type="button"
                  role="radio"
                  aria-checked={preset === p.value}
                  onClick={() => setPreset(p.value)}
                  className={cn(
                    'h-9 px-3.5 rounded-full text-[13px] font-bold transition-colors cursor-pointer',
                    preset === p.value ? 'bg-ink text-white' : 'bg-ink/[0.045] text-ink-3 hover:bg-ink/[0.08]',
                  )}
                >
                  {p.label}
                </button>
              ))}
            </div>
            {preset === 'custom' ? (
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-2 text-[13px] font-bold text-ink-3">
                  من
                  <Input type="date" value={from} max={todayKey()} onChange={(e) => setFrom(e.target.value || todayKey())} className="h-9 w-auto num" aria-label="من تاريخ" />
                </label>
                <label className="flex items-center gap-2 text-[13px] font-bold text-ink-3">
                  إلى
                  <Input type="date" value={to} max={todayKey()} onChange={(e) => setTo(e.target.value || todayKey())} className="h-9 w-auto num" aria-label="إلى تاريخ" />
                </label>
              </div>
            ) : null}
          </div>
        ) : (
          <p className="text-[13px] text-muted">هذا التقرير يعرض الأرصدة الحالية، ولا يعتمد على فترة.</p>
        )}

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="الفئة">
            {({ id }) => (
              <Select
                id={id}
                value={categoryId}
                onChange={(e) => {
                  setCategoryId(e.target.value);
                  setProductId('');
                }}
                className="h-10"
              >
                <option value="">كل الفئات</option>
                {[...data.categories]
                  .sort((a, b) => a.order - b.order)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </Select>
            )}
          </Field>
          <Field label="الصنف">
            {({ id }) => (
              <Select id={id} value={productId} onChange={(e) => setProductId(e.target.value)} className="h-10">
                <option value="">كل الأصناف</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {kind === 'movements' ? (
            <Field label="نوع الحركة">
              {({ id }) => (
                <Select id={id} value={type} onChange={(e) => setType(e.target.value as MovementType | '')} className="h-10">
                  <option value="">كل الأنواع</option>
                  {TYPES.map((t) => (
                    <option key={t} value={t}>
                      {MOVEMENT_LABELS[t]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          ) : null}
          <Field label="بحث">
            {({ id }) => (
              <div className="relative">
                <Search className="absolute right-3 top-1/2 -translate-y-1/2 size-4 text-faint pointer-events-none" />
                <Input id={id} value={search} onChange={(e) => setSearch(e.target.value)} placeholder={kind === 'stock' || kind === 'low' ? 'اسم الصنف' : 'الصنف أو الملاحظات'} className="h-10 pr-9" />
              </div>
            )}
          </Field>
          {kind === 'movements' ? (
            <Field label="الترتيب">
              {({ id }) => (
                <Select id={id} value={sort} onChange={(e) => setSort(e.target.value as ReportFilters['sort'])} className="h-10">
                  <option value="newest">الأحدث أولًا</option>
                  <option value="oldest">الأقدم أولًا</option>
                  <option value="product">حسب الصنف</option>
                  <option value="quantity">الكمية الأكبر أولًا</option>
                </Select>
              )}
            </Field>
          ) : null}
        </div>
        {hasFilters ? (
          <div className="flex items-center justify-between gap-3 text-[13px] -mt-1">
            <span className="text-muted">{model.filters.filter((f) => f.label !== 'الفترة').map((f) => `${f.label}: ${f.value}`).join(' — ')}</span>
            <button type="button" onClick={resetFilters} className="inline-flex items-center gap-1.5 font-bold text-ink-3 hover:text-ink cursor-pointer">
              <RotateCcw className="size-3.5" /> مسح الفلاتر
            </button>
          </div>
        ) : null}
      </section>

      {showPreview ? (
        <div className="mb-8">
          <DocumentPreviewPanel
            fileName={`infinity-bright-${model.fileStem}`}
            documentLabel={`${model.title} — ${model.orientation === 'landscape' ? 'A4 عرضي' : 'A4 طولي'}`}
            sheetWidth={model.orientation === 'landscape' ? 1123 : 794}
            extraActions={
              <Button icon={FileSpreadsheet} onClick={exportExcel}>
                Excel
              </Button>
            }
          >
            <ReportDocument model={model} generatedAt={stampNow()} />
          </DocumentPreviewPanel>
        </div>
      ) : null}

      <div className="no-print">
        <div className="mb-4">
          <p className="text-[13px] font-bold text-muted">{model.title}</p>
          <h2 className="text-[20px] font-extrabold text-ink leading-snug">{model.periodLabel}</h2>
        </div>
        <ReportView key={`${kind}-${range.from}-${range.to}-${categoryId}-${productId}-${type}-${search}-${sort}`} model={model} />
      </div>
    </div>
  );
}
