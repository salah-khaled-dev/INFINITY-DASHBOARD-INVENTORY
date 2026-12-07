import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowRight, CalendarCheck2, CheckCircle2, Eraser, FileText, History, Lock, Pencil, Plus, Save, ShieldCheck, Trash2, Unlink } from 'lucide-react';
import { DocumentPreviewPanel } from '../../components/documents/DocumentPreviewPanel';
import { DailyClosingDocument } from '../../components/documents/templates/DailyClosingDocument';
import { Dialog, useConfirm, useToast } from '../../design-system/overlays';
import { Badge, Button, cn, EmptyState, Field, IconButton, Input, PageHeader, Panel, Select } from '../../design-system/primitives';
import { formatMoney } from '../../lib/calculations/quantity';
import { fullDate, stampNow, startOfDateKey, timeOfDay, todayKey, weekdayName } from '../../lib/dates';
import { newId } from '../../lib/id';
import {
  calculateClosing,
  CLOSING_LAYOUT_VERSION,
  amendmentIssues,
  CLOSING_STATUS_LABELS,
  draftStatus,
  emptyRow,
  finalizationIssues,
  isRowEmpty,
  isSameContent,
  PAYMENT_LABELS,
  PAYMENT_METHODS,
  totalsFromRecord,
  type ClosingDraft,
  type ClosingRecord,
  type ClosingRow,
  type ClosingStatus,
  type ClosingTotals,
  type PaymentMethod,
} from './closing';
import { ClosingStoreError } from './closingRepository';
import { supabaseClosingRepository } from './supabaseClosingRepository';
import { amendClosing, finalizeClosing, firstOpenDate } from './closingService';

const repo = supabaseClosingRepository;

const FINAL_WARNING = 'بعد اعتماد الإغلاق، سيتم حفظ بيانات اليوم كسجل نهائي، ولن يمكن إضافة أو تعديل فواتير هذا اليوم من خلال العمليات العادية.';

function freshDraft(date: string): ClosingDraft {
  const now = Date.now();
  return {
    id: 'current',
    date,
    managerName: '',
    blankRows: 0,
    rows: [emptyRow(newId()), emptyRow(newId()), emptyRow(newId())],
    updatedAt: now,
    createdAt: now,
    layoutVersion: CLOSING_LAYOUT_VERSION,
  };
}

type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error' | 'conflict';
type View = { kind: 'draft' } | { kind: 'closed'; date: string };

const sortClosings = (list: ClosingRecord[]) => [...list].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

export function DailyClosingPage({ initialDate }: { initialDate?: string | null }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [draft, setDraft] = useState<ClosingDraft | null>(null);
  const [closings, setClosings] = useState<ClosingRecord[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [view, setView] = useState<View>({ kind: 'draft' });
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [finalizeOpen, setFinalizeOpen] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const [attempted, setAttempted] = useState(false);
  // Correction of a closed day (owner-approved policy: allowed with a documented reason).
  const [amend, setAmend] = useState<{ date: string; rows: ClosingRow[]; managerName: string; reason: string } | null>(null);
  const [amendConfirm, setAmendConfirm] = useState(false);
  const [amendBusy, setAmendBusy] = useState(false);

  /* ----------------------------- Persistence ----------------------------- */
  // Revision of the draft as last stored; every save must start from it.
  const revision = useRef(0);
  // Latest edits not yet confirmed as stored.
  const pending = useRef<ClosingDraft | null>(null);
  const dirty = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const blocked = useRef(false);
  const lastOk = useRef(true);

  const persist = useCallback((d: ClosingDraft): Promise<boolean> => {
    const run = chain.current.then(async () => {
      if (blocked.current) return false;
      setSaveState('saving');
      try {
        revision.current = await repo.saveDraft(d, revision.current);
        lastOk.current = true;
        if (pending.current === d) {
          pending.current = null;
          setSaveState('saved');
          setSaveError(null);
        }
        return true;
      } catch (err) {
        lastOk.current = false;
        if (err instanceof ClosingStoreError && err.code === 'DRAFT_CONFLICT') {
          blocked.current = true;
          setSaveState('conflict');
        } else setSaveState('error');
        setSaveError(err instanceof Error ? err.message : 'تعذر حفظ المسودة في قاعدة البيانات.');
        return false;
      }
    });
    chain.current = run.catch(() => undefined);
    return run;
  }, []);

  const cancelTimer = () => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
  };

  /** Saves pending edits now. Resolves true when everything typed so far is stored. */
  const flush = useCallback(async (): Promise<boolean> => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    const p = pending.current;
    if (p) return persist(p);
    await chain.current;
    return lastOk.current && !blocked.current;
  }, [persist]);

  useEffect(() => {
    let alive = true;
    Promise.all([repo.loadDraft(), repo.listClosings()])
      .then(([stored, list]) => {
        if (!alive) return;
        const closed = new Set(list.map((c) => c.date));
        revision.current = stored?.revision ?? 0;
        setClosings(sortClosings(list));
        setDraft(stored ?? freshDraft(firstOpenDate(todayKey(), closed)));
        if (initialDate && closed.has(initialDate)) setView({ kind: 'closed', date: initialDate });
        else if (!stored && closed.has(todayKey())) setView({ kind: 'closed', date: todayKey() });
      })
      .catch((err) => {
        if (!alive) return;
        setDraft(freshDraft(todayKey()));
        setLoadError(err instanceof Error ? err.message : 'تعذر تحميل بيانات الإغلاق من قاعدة البيانات.');
        setSaveState('error');
        blocked.current = true;
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Debounced autosave of user edits only (a fresh, untouched draft is not written).
  useEffect(() => {
    if (!draft || !dirty.current) return;
    dirty.current = false;
    pending.current = draft;
    if (!blocked.current) setSaveState('dirty');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = undefined;
      if (pending.current) void persist(pending.current);
    }, 500);
  }, [draft, persist]);

  // Leaving the page or the app: store what was typed in the last half second.
  useEffect(() => {
    const onHide = () => void flush();
    const onVisibility = () => document.visibilityState === 'hidden' && onHide();
    window.addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', onHide);
      document.removeEventListener('visibilitychange', onVisibility);
      void flush();
    };
  }, [flush]);

  /* ------------------------------- Derived ------------------------------- */
  const closedDates = useMemo(() => new Set(closings.map((c) => c.date)), [closings]);
  const totals = useMemo(() => calculateClosing(draft?.rows ?? []), [draft?.rows]);
  const issues = useMemo(() => (draft ? finalizationIssues(draft, closedDates) : []), [draft, closedDates]);

  if (!draft) return <div className="ib-skeleton h-96" aria-busy="true" />;

  const closedRecord = view.kind === 'closed' ? closings.find((c) => c.date === view.date) : undefined;

  const update = (fn: (d: ClosingDraft) => ClosingDraft) => {
    dirty.current = true;
    setDraft((d) => (d ? { ...fn(d), updatedAt: Date.now() } : d));
  };
  const patch = (p: Partial<ClosingDraft>) => update((d) => ({ ...d, ...p }));
  const updateRow = (id: string, p: Partial<ClosingRow>) =>
    update((d) => ({
      ...d,
      rows: d.rows.map((r) => {
        if (r.id !== id) return r;
        const next = { ...r, ...p };
        // Smart default: choosing a paid method fills "paid" with the full amount; credit starts at 0.
        if (p.method && !r.paid.trim()) {
          if (p.method === 'credit') next.paid = '0';
          else if (next.amount.trim()) next.paid = next.amount;
        }
        return next;
      }),
    }));

  const addRow = () => update((d) => ({ ...d, rows: [...d.rows, emptyRow(newId())] }));

  const removeRow = (row: ClosingRow) => {
    const index = draft.rows.findIndex((r) => r.id === row.id);
    update((d) => ({ ...d, rows: d.rows.filter((r) => r.id !== row.id) }));
    if (!isRowEmpty(row)) {
      toast({
        tone: 'info',
        title: 'تم حذف الصف',
        description: row.invoiceNo ? `فاتورة ${row.invoiceNo}` : undefined,
        action: {
          label: 'تراجع',
          onClick: () =>
            update((d) => {
              if (d.rows.some((r) => r.id === row.id)) return d;
              const rows = [...d.rows];
              rows.splice(Math.min(index, rows.length), 0, row);
              return { ...d, rows };
            }),
        },
      });
    }
  };

  const clearDraft = async () => {
    const ok = await confirm({
      title: 'مسح المسودة؟',
      description: 'سيتم مسح كل الصفوف غير المعتمدة واسم المدير من هذا النموذج. الإغلاقات المعتمدة لا تتأثر.',
      confirmLabel: 'مسح المسودة',
      tone: 'danger',
    });
    if (!ok) return;
    dirty.current = true;
    setDraft(freshDraft(firstOpenDate(todayKey(), closedDates)));
    setAttempted(false);
  };

  const saveNow = async () => {
    const ok = await flush();
    toast(
      ok
        ? { tone: 'success', title: 'تم حفظ المسودة في قاعدة البيانات', description: 'المسودة ليست إغلاقًا نهائيًا حتى يتم اعتمادها.' }
        : { tone: 'error', title: 'لم يتم حفظ المسودة', description: saveErrorText(saveError) },
    );
  };

  const askFinalize = () => {
    setAttempted(true);
    if (loadError) {
      toast({ tone: 'error', title: 'لا يمكن الاعتماد', description: 'تعذر الاتصال بقاعدة البيانات. أعد تحميل الصفحة ثم حاول مرة أخرى.' });
      return;
    }
    if (issues.length) {
      toast({ tone: 'error', title: 'الإغلاق غير جاهز للاعتماد', description: issues[0] });
      return;
    }
    setFinalizeOpen(true);
  };

  const doFinalize = async () => {
    if (finalizing) return;
    setFinalizing(true);
    // Latest edits must be stored first, so the approved snapshot is exactly what is on screen.
    const saved = await flush();
    if (!saved) {
      setFinalizing(false);
      toast({ tone: 'error', title: 'لم يتم الاعتماد', description: saveErrorText(saveError) });
      return;
    }
    const result = await finalizeClosing(repo, draft, revision.current);
    setFinalizing(false);
    if (!result.ok) {
      toast({ tone: 'error', title: 'لم يتم اعتماد الإغلاق', description: result.error });
      if (result.code === 'ALREADY_CLOSED') {
        const list = await repo.listClosings().catch(() => null);
        if (list) setClosings(sortClosings(list));
      }
      if (result.code === 'DRAFT_CONFLICT') {
        blocked.current = true;
        setSaveState('conflict');
        setSaveError(result.error);
      }
      setFinalizeOpen(false);
      return;
    }
    // Stored and verified: the day is closed. The next draft starts clean and is not written until edited.
    cancelTimer();
    pending.current = null;
    revision.current = 0;
    const nextClosings = sortClosings([result.record, ...closings.filter((c) => c.date !== result.record.date)]);
    setClosings(nextClosings);
    setDraft(freshDraft(firstOpenDate(todayKey(), new Set(nextClosings.map((c) => c.date)))));
    setSaveState('idle');
    setAttempted(false);
    setShowPreview(false);
    setFinalizeOpen(false);
    setView({ kind: 'closed', date: result.record.date });
    toast({
      tone: 'success',
      title: `تم اعتماد إغلاق ${fullDate(startOfDateKey(result.record.date))}`,
      description: 'اليوم مغلق الآن وبياناته محفوظة كسجل نهائي.',
    });
  };

  const openClosed = (date: string) => {
    setShowPreview(false);
    setView({ kind: 'closed', date });
    window.scrollTo({ top: 0 });
  };
  const backToDraft = () => {
    setShowPreview(false);
    setView({ kind: 'draft' });
    window.scrollTo({ top: 0 });
  };

  const history = <ClosingHistory closings={closings} activeDate={closedRecord?.date ?? null} onOpen={openClosed} />;

  /* ------------------------- Correction of a closed day ------------------------- */
  const startAmend = (record: ClosingRecord) => {
    setShowPreview(false);
    setAmend({ date: record.date, rows: record.invoices.map((i) => ({ ...i.row })), managerName: record.managerName, reason: '' });
  };
  const amendUpdateRow = (id: string, p: Partial<ClosingRow>) =>
    setAmend((a) => (a ? { ...a, rows: a.rows.map((r) => (r.id === id ? { ...r, ...p } : r)) } : a));
  const amendRemoveRow = (row: ClosingRow) => setAmend((a) => (a ? { ...a, rows: a.rows.filter((r) => r.id !== row.id) } : a));
  const amendAddRow = () => setAmend((a) => (a ? { ...a, rows: [...a.rows, emptyRow(newId())] } : a));

  const askAmend = (record: ClosingRecord) => {
    if (!amend) return;
    if (isSameContent(record, amend)) {
      toast({ tone: 'info', title: 'لا يوجد أي تغيير لحفظه' });
      return;
    }
    const problems = amendmentIssues(record, amend.rows, amend.reason);
    if (problems.length) {
      toast({ tone: 'error', title: 'لا يمكن حفظ التعديل', description: problems[0] });
      return;
    }
    setAmendConfirm(true);
  };

  const doAmend = async (record: ClosingRecord) => {
    if (!amend || amendBusy) return;
    setAmendBusy(true);
    const result = await amendClosing(repo, record, amend, amend.reason);
    setAmendBusy(false);
    setAmendConfirm(false);
    if (!result.ok) {
      toast({ tone: 'error', title: 'لم يتم حفظ التعديل — الإغلاق لم يتغير', description: result.error });
      return;
    }
    setClosings((list) => sortClosings(list.map((c) => (c.date === result.record.date ? result.record : c))));
    setAmend(null);
    toast({ tone: 'success', title: 'تم حفظ تعديل الإغلاق', description: `السبب: ${result.record.lastModificationReason}` });
  };

  /* ----------------------------- Closed view ----------------------------- */
  if (view.kind === 'closed' && closedRecord && amend && amend.date === closedRecord.date) {
    const amendTotals = calculateClosing(amend.rows);
    const problems = amendmentIssues(closedRecord, amend.rows, amend.reason);
    return (
      <div>
        <PageHeader title="تعديل إغلاق معتمد" description={`${fullDate(startOfDateKey(closedRecord.date))} — يبقى اليوم مغلقًا، ويُحفظ التعديل مع سببه ووقته والنسخة السابقة.`} />
        <div className="no-print flex flex-col gap-6" data-testid="amend-view">
          <Panel>
            <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
              <Field label="اسم مدير الفرع">
                {({ id }) => <Input id={id} value={amend.managerName} onChange={(e) => setAmend({ ...amend, managerName: e.target.value })} maxLength={60} />}
              </Field>
              <Field label="سبب التعديل" required hint="إلزامي — يظهر في سجل التعديلات وفي التقرير">
                {({ id, describedBy }) => (
                  <Input id={id} aria-describedby={describedBy} value={amend.reason} onChange={(e) => setAmend({ ...amend, reason: e.target.value })} maxLength={200} placeholder="مثال: تصحيح مبلغ فاتورة 5002 بعد مراجعة الإيصال" />
                )}
              </Field>
            </div>
          </Panel>
          <Panel title="فواتير اليوم (تعديل)" description={`${amendTotals.invoiceCount} فاتورة`} bodyClassName="px-0 pb-3">
            <InvoiceRowsEditor totals={amendTotals} updateRow={amendUpdateRow} removeRow={amendRemoveRow} addRow={amendAddRow} testId="amend-invoices" />
          </Panel>
          <TotalsAndBreakdown totals={amendTotals} />
          {problems.length ? (
            <ul className="text-[13px] text-waste flex flex-col gap-1" data-testid="amend-issues">
              {problems.slice(0, 5).map((p) => (
                <li key={p}>• {p}</li>
              ))}
            </ul>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button variant="dark" icon={Save} onClick={() => askAmend(closedRecord)}>
              حفظ التعديل
            </Button>
            <Button variant="ghost" onClick={() => setAmend(null)}>
              إلغاء التعديل
            </Button>
          </div>
        </div>
        <Dialog
          open={amendConfirm}
          onClose={() => !amendBusy && setAmendConfirm(false)}
          title="تأكيد تعديل الإغلاق المعتمد"
          footer={
            <>
              <Button variant="danger" onClick={() => void doAmend(closedRecord)} loading={amendBusy}>
                حفظ التعديل نهائيًا
              </Button>
              <Button variant="ghost" onClick={() => setAmendConfirm(false)} disabled={amendBusy}>
                رجوع
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3 text-[14px]" data-testid="amend-summary">
            <dl className="grid grid-cols-3 gap-px bg-line border border-line rounded-md overflow-hidden text-center">
              {[
                ['', 'قبل', 'بعد'],
                ['الفواتير', String(closedRecord.totals.invoiceCount), String(amendTotals.invoiceCount)],
                ['المبيعات', formatMoney(closedRecord.totals.totalSales), formatMoney(amendTotals.totalSales)],
                ['المحصّل', formatMoney(closedRecord.totals.totalCollected), formatMoney(amendTotals.totalCollected)],
                ['المتبقي', formatMoney(closedRecord.totals.outstanding), formatMoney(amendTotals.outstanding)],
              ].flatMap((cells, r) =>
                cells.map((c, i) => (
                  <div key={`${r}-${i}`} className={cn('bg-subtle px-2 py-2 num', (r === 0 || i === 0) && 'font-bold text-muted text-[12px]', r > 0 && i === 2 && 'font-extrabold')}>
                    {c}
                  </div>
                )),
              )}
            </dl>
            <p>
              <span className="font-bold text-muted">السبب: </span>
              {amend.reason.trim()}
            </p>
            <p className="text-[13px] text-ink-3">يبقى اليوم مغلقًا. تُحفظ النسخة الحالية في سجل التعديلات مع وقت التعديل وسببه، ولا يُحذف أي شيء.</p>
          </div>
        </Dialog>
      </div>
    );
  }

  if (view.kind === 'closed' && closedRecord) {
    return (
      <div>
        <PageHeader
          title="الإغلاق اليومي"
          description="سجل إغلاق معتمد ونهائي — للعرض والطباعة فقط."
          actions={
            <>
              <Button variant="ghost" icon={ArrowRight} onClick={backToDraft}>
                {draft.rows.some((r) => !isRowEmpty(r)) && !closedDates.has(draft.date) ? `متابعة مسودة ${draft.date}` : 'بدء إغلاق يوم جديد'}
              </Button>
              <Button variant="dark" icon={FileText} onClick={() => setShowPreview((v) => !v)}>
                {showPreview ? 'إخفاء المعاينة' : 'معاينة A4 والطباعة'}
              </Button>
            </>
          }
        />
        <ClosedClosingView record={closedRecord} showPreview={showPreview} onEdit={() => startAmend(closedRecord)} />
        <div className="no-print mt-6">{history}</div>
      </div>
    );
  }

  /* ------------------------------ Draft view ----------------------------- */
  const dateClosed = closedDates.has(draft.date);
  const status: ClosingStatus = dateClosed ? 'closed' : draftStatus(issues);
  const dateMs = startOfDateKey(draft.date);
  const editingLocked = dateClosed;

  return (
    <div>
      <PageHeader
        title="الإغلاق اليومي"
        description="أدخل فواتير اليوم، احفظها كمسودة، ثم اعتمد الإغلاق لإقفال اليوم كسجل نهائي."
        actions={
          <>
            <Button variant="ghost" icon={Eraser} onClick={clearDraft}>
              مسح المسودة
            </Button>
            <Button variant="secondary" icon={Save} onClick={saveNow} disabled={saveState === 'conflict' || Boolean(loadError)}>
              حفظ المسودة
            </Button>
            <Button variant="dark" icon={FileText} onClick={() => setShowPreview((v) => !v)}>
              {showPreview ? 'إخفاء المعاينة' : 'معاينة A4 والطباعة'}
            </Button>
          </>
        }
      />

      {loadError ? (
        <Notice tone="error" title="تعذر تحميل بيانات الإغلاق من قاعدة البيانات">
          {loadError} يمكنك تعبئة النموذج وطباعته، لكن لن يُحفظ ولن يمكن اعتماده.
        </Notice>
      ) : null}
      {saveState === 'conflict' ? (
        <Notice tone="error" title="توقف الحفظ التلقائي لحماية بياناتك" action={<Button size="sm" variant="dark" onClick={() => window.location.reload()}>إعادة التحميل</Button>}>
          {saveError}
        </Notice>
      ) : null}

      <StatusBar
        status={status}
        date={draft.date}
        saveState={saveState}
        saveError={saveError}
        issues={issues}
        showIssues={attempted || (!dateClosed && totals.invoiceCount > 0)}
        onFinalize={askFinalize}
        onOpenClosed={() => openClosed(draft.date)}
        canFinalize={!dateClosed && !loadError && saveState !== 'conflict'}
      />

      {showPreview ? (
        <div className="mb-8">
          <DocumentPreviewPanel fileName={`daily-closing-${draft.date}-draft`} documentLabel="الإغلاق اليومي للمبيعات (مسودة)">
            <DailyClosingDocument draft={draft} totals={totals} generatedAt={stampNow()} />
          </DocumentPreviewPanel>
        </div>
      ) : null}

      <div className="no-print flex flex-col gap-6">
        <Panel>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="التاريخ" required error={dateClosed ? 'هذا التاريخ مغلق ومعتمد.' : null}>
              {({ id, describedBy, invalid }) => (
                <Input id={id} type="date" aria-describedby={describedBy} invalid={invalid} value={draft.date} onChange={(e) => patch({ date: e.target.value || todayKey() })} className="num" />
              )}
            </Field>
            <Field label="اليوم">
              {({ id }) => <Input id={id} value={weekdayName(dateMs)} readOnly tabIndex={-1} className="bg-subtle font-bold" />}
            </Field>
            <Field label="اسم مدير الفرع" hint="اختياري، يظهر تحت التوقيع">
              {({ id, describedBy }) => <Input id={id} aria-describedby={describedBy} value={draft.managerName} onChange={(e) => patch({ managerName: e.target.value })} maxLength={60} disabled={editingLocked} />}
            </Field>
            <Field label="أسطر فارغة للتعبئة اليدوية" hint="اختياري — تظهر في الطباعة فقط بعد الفواتير المسجلة">
              {({ id, describedBy }) => (
                <Select id={id} aria-describedby={describedBy} value={String(draft.blankRows)} onChange={(e) => patch({ blankRows: Number(e.target.value) })} disabled={editingLocked}>
                  {[0, 3, 6, 10, 14, 20, 28].map((n) => (
                    <option key={n} value={n}>
                      {n === 0 ? 'بدون أسطر فارغة' : `${n} سطر`}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </div>
        </Panel>

        <fieldset disabled={editingLocked} className="contents" aria-label="فواتير اليوم">
          <Panel
            title="فواتير اليوم"
            description={editingLocked ? 'التاريخ المختار مغلق: لا يمكن إضافة أو تعديل فواتير له.' : `${totals.invoiceCount} فاتورة معبأة — مسودة غير معتمدة`}
            actions={
              <Button icon={Plus} onClick={addRow} variant="primary" size="sm" disabled={editingLocked}>
                إضافة صف
              </Button>
            }
            bodyClassName="px-0 pb-3"
            className={editingLocked ? 'opacity-60' : undefined}
          >
            <InvoiceRowsEditor totals={totals} updateRow={updateRow} removeRow={removeRow} addRow={addRow} disabled={editingLocked} testId="draft-invoices" />
          </Panel>
        </fieldset>

        <TotalsAndBreakdown totals={totals} />

        <div className="flex items-start gap-2.5 rounded-md border border-line bg-surface px-4 py-3 text-[13px] text-ink-3">
          <Unlink className="size-4 shrink-0 mt-0.5 text-muted" />
          <p>هذا النموذج مستقل تمامًا عن المخزون: لا يقرأ منه ولا يخصم منه. المسودة تُحفظ تلقائيًا في قاعدة البيانات، والإغلاق المعتمد يُحفظ كسجل نهائي منفصل.</p>
        </div>

        {history}
      </div>

      <FinalizeDialog open={finalizeOpen} onClose={() => !finalizing && setFinalizeOpen(false)} date={draft.date} totals={totals} onConfirm={doFinalize} busy={finalizing} />
    </div>
  );
}

function saveErrorText(error: string | null): string {
  return error ?? 'تعذر الحفظ في قاعدة البيانات. تحقق من الاتصال بالإنترنت ثم أعد المحاولة.';
}

/* --------------------------------- Pieces -------------------------------- */

function Notice({ tone, title, children, action }: { tone: 'error' | 'info'; title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cn('no-print flex flex-wrap items-start gap-3 rounded-md border px-4 py-3 mb-5', tone === 'error' ? 'border-waste/30 bg-waste-soft' : 'border-line bg-surface')}>
      <AlertTriangle className={cn('size-5 shrink-0 mt-0.5', tone === 'error' ? 'text-waste' : 'text-adj')} />
      <div className="flex-1 min-w-[220px] text-[14px]">
        <p className="font-extrabold text-ink">{title}</p>
        <p className="text-ink-3 mt-0.5 leading-relaxed">{children}</p>
      </div>
      {action}
    </div>
  );
}

const STATUS_TONE: Record<ClosingStatus, 'neutral' | 'brand' | 'ok'> = { draft: 'neutral', ready: 'brand', closed: 'ok' };

function StatusBar({
  status,
  date,
  saveState,
  saveError,
  issues,
  showIssues,
  onFinalize,
  onOpenClosed,
  canFinalize,
}: {
  status: ClosingStatus;
  date: string;
  saveState: SaveState;
  saveError: string | null;
  issues: string[];
  showIssues: boolean;
  onFinalize: () => void;
  onOpenClosed: () => void;
  canFinalize: boolean;
}) {
  const saveText =
    saveState === 'dirty'
      ? 'تعديلات لم تُحفظ بعد…'
      : saveState === 'saving'
        ? 'جاري حفظ المسودة…'
        : saveState === 'saved'
          ? 'المسودة محفوظة في قاعدة البيانات'
          : saveState === 'error'
            ? `تعذر حفظ المسودة${saveError ? `: ${saveError}` : ''}`
            : saveState === 'conflict'
              ? 'الحفظ متوقف'
              : 'لم تُعدّل المسودة بعد';
  return (
    <section className="no-print bg-surface border border-line rounded-lg shadow-card mb-6" aria-label="حالة الإغلاق">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 px-5 py-4">
        <div className="flex items-center gap-2.5">
          <span className="text-[13px] font-bold text-muted" data-testid="closing-status-label">حالة اليوم:</span>
          <Badge tone={STATUS_TONE[status]} className="h-7 px-3 text-[13px]">
            {status === 'closed' ? <Lock className="size-3.5" /> : status === 'ready' ? <CheckCircle2 className="size-3.5" /> : null}
            {CLOSING_STATUS_LABELS[status]}
          </Badge>
        </div>
        <span className="text-[14px] font-bold text-ink num">{fullDate(startOfDateKey(date))}</span>
        <span className={cn('text-[13px]', saveState === 'error' || saveState === 'conflict' ? 'text-waste font-bold' : 'text-muted')} role="status">
          {saveText}
        </span>
        <div className="ms-auto">
          {status === 'closed' ? (
            <Button variant="secondary" icon={History} onClick={onOpenClosed}>
              عرض الإغلاق المعتمد
            </Button>
          ) : (
            <Button variant="dark" size="lg" icon={ShieldCheck} onClick={onFinalize} disabled={!canFinalize}>
              اعتماد الإغلاق وإقفال اليوم
            </Button>
          )}
        </div>
      </div>
      {status === 'closed' ? (
        <p className="px-5 pb-4 text-[13px] font-semibold text-waste">هذا التاريخ مغلق ومعتمد. لا يمكن إضافة أو تعديل فواتير له. غيّر التاريخ لمتابعة مسودة يوم آخر، أو اعرض الإغلاق المعتمد.</p>
      ) : showIssues && issues.length ? (
        <div className="px-5 pb-4">
          <p className="text-[13px] font-bold text-ink-2 mb-1.5">مطلوب قبل الاعتماد:</p>
          <ul className="flex flex-col gap-1 text-[13px] text-waste" data-testid="closing-issues">
            {issues.slice(0, 6).map((issue) => (
              <li key={issue} className="flex items-start gap-1.5">
                <span aria-hidden>•</span>
                {issue}
              </li>
            ))}
            {issues.length > 6 ? <li className="text-muted">و {issues.length - 6} ملاحظات أخرى.</li> : null}
          </ul>
        </div>
      ) : status === 'ready' ? (
        <p className="px-5 pb-4 text-[13px] font-semibold text-in">كل البيانات مكتملة. راجعها ثم اعتمد الإغلاق.</p>
      ) : null}
    </section>
  );
}

function TotalsAndBreakdown({ totals }: { totals: Pick<ClosingTotals, 'totalSales' | 'totalCollected' | 'outstanding' | 'breakdown' | 'hasErrors'> }) {
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-start">
      <Panel title="الإجماليات">
        <dl className="flex flex-col divide-y divide-line" data-testid="closing-totals">
          <div className="flex items-center justify-between py-3">
            <dt className="text-[14px] font-bold text-ink-3">إجمالي المبيعات</dt>
            <dd className="text-[20px] font-extrabold num">{formatMoney(totals.totalSales)} <span className="text-[13px] text-muted">ر.س</span></dd>
          </div>
          <div className="flex items-center justify-between py-3">
            <dt className="text-[14px] font-bold text-ink-3">إجمالي المحصّل</dt>
            <dd className="text-[20px] font-extrabold num">{formatMoney(totals.totalCollected)} <span className="text-[13px] text-muted">ر.س</span></dd>
          </div>
          <div className="flex items-center justify-between py-3 px-3 -mx-3 rounded-md bg-brand-soft">
            <dt className="text-[14px] font-extrabold text-ink">المتبقي (الذمم)</dt>
            <dd className="text-[24px] font-extrabold num">{formatMoney(totals.outstanding)} <span className="text-[13px] text-muted">ر.س</span></dd>
          </div>
        </dl>
        {totals.hasErrors ? <p className="text-[13px] font-semibold text-waste mt-3">يوجد خطأ في أحد الصفوف؛ صححه قبل الطباعة أو الاعتماد.</p> : null}
      </Panel>

      <Panel title="تفصيل طرق الدفع">
        <ul className="flex flex-col gap-3">
          {totals.breakdown.map((b) => {
            const share = totals.totalCollected > 0 ? (b.paid / totals.totalCollected) * 100 : 0;
            return (
              <li key={b.method} className="grid grid-cols-[100px_minmax(0,1fr)_auto] items-center gap-3">
                <span className="text-[14px] font-bold">{PAYMENT_LABELS[b.method]}</span>
                <span className="h-2 rounded-full bg-ink/[0.06] overflow-hidden">
                  <span className={cn('block h-full rounded-full', b.method === 'credit' ? 'bg-adj' : 'bg-ink')} style={{ width: `${share}%` }} />
                </span>
                <span className="text-[14px] font-extrabold num whitespace-nowrap text-left">
                  {formatMoney(b.paid)} <span className="text-[12px] font-semibold text-muted">({b.count})</span>
                </span>
              </li>
            );
          })}
        </ul>
        <p className="text-[12px] text-muted mt-3">المبلغ المحصّل لكل طريقة، وبين القوسين عدد الفواتير.</p>
      </Panel>
    </div>
  );
}

function FinalizeDialog({
  open,
  onClose,
  date,
  totals,
  onConfirm,
  busy,
}: {
  open: boolean;
  onClose: () => void;
  date: string;
  totals: ClosingTotals;
  onConfirm: () => void;
  busy: boolean;
}) {
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    if (open) setChecked(false);
  }, [open]);
  const used = totals.breakdown.filter((b) => b.count > 0);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="اعتماد الإغلاق وإقفال اليوم"
      description="راجع ملخص اليوم قبل الاعتماد النهائي."
      footer={
        <>
          <Button variant="danger" icon={Lock} onClick={onConfirm} disabled={!checked} loading={busy}>
            اعتماد وإقفال اليوم نهائيًا
          </Button>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            إلغاء
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4" data-testid="finalize-summary">
        <dl className="grid grid-cols-2 gap-px bg-line border border-line rounded-md overflow-hidden text-[14px]">
          <SummaryCell label="تاريخ الإغلاق" value={fullDate(startOfDateKey(date))} wide />
          <SummaryCell label="عدد الفواتير" value={String(totals.invoiceCount)} />
          <SummaryCell label="إجمالي المبيعات" value={`${formatMoney(totals.totalSales)} ر.س`} />
          <SummaryCell label="إجمالي المحصّل" value={`${formatMoney(totals.totalCollected)} ر.س`} />
          <SummaryCell label="إجمالي المتبقي" value={`${formatMoney(totals.outstanding)} ر.س`} />
        </dl>
        <div>
          <p className="text-[13px] font-bold text-ink-2 mb-1.5">تفصيل طرق الدفع</p>
          <ul className="divide-y divide-line border border-line rounded-md text-[13px]">
            {used.map((b) => (
              <li key={b.method} className="flex items-center justify-between px-3 py-2">
                <span className="font-bold">{PAYMENT_LABELS[b.method]}</span>
                <span className="num">
                  {b.count} فاتورة — محصّل {formatMoney(b.paid)} من {formatMoney(b.invoiced)}
                </span>
              </li>
            ))}
          </ul>
        </div>
        <p className="flex items-start gap-2 rounded-md bg-waste-soft border border-waste/25 px-3 py-2.5 text-[13px] font-semibold text-ink-2 leading-relaxed">
          <AlertTriangle className="size-4 shrink-0 mt-0.5 text-waste" />
          {FINAL_WARNING}
        </p>
        <label className="flex items-start gap-2.5 cursor-pointer text-[14px] font-bold">
          <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} className="size-4 mt-0.5 accent-[#c0262d]" />
          راجعت البيانات وأؤكد الاعتماد النهائي لإغلاق هذا اليوم
        </label>
      </div>
    </Dialog>
  );
}

function SummaryCell({ label, value, wide }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={cn('bg-subtle p-3', wide && 'col-span-2')}>
      <dt className="text-[12px] font-bold text-muted">{label}</dt>
      <dd className="font-extrabold num mt-0.5">{value}</dd>
    </div>
  );
}

/** Read-only view of a finalized day, rendered only from its stored snapshot. */
function ClosedClosingView({ record, showPreview, onEdit }: { record: ClosingRecord; showPreview: boolean; onEdit: () => void }) {
  const totals = useMemo(() => totalsFromRecord(record), [record]);
  const dateMs = startOfDateKey(record.date);
  return (
    <div className="flex flex-col gap-6" data-testid="closed-view">
      <section className="no-print bg-surface border border-line rounded-lg shadow-card border-t-4 border-t-in" aria-label="إغلاق معتمد">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="text-[13px] font-bold text-muted" data-testid="closing-status-label">حالة اليوم:</span>
            <Badge tone="ok" className="h-7 px-3 text-[13px]">
              <Lock className="size-3.5" /> مغلق
            </Badge>
          </div>
          <div>
            <p className="text-[12px] font-bold text-muted">تاريخ الإغلاق</p>
            <p className="text-[15px] font-extrabold num">{fullDate(dateMs)}</p>
          </div>
          <div>
            <p className="text-[12px] font-bold text-muted">وقت الاعتماد</p>
            <p className="text-[15px] font-extrabold num">
              {fullDate(record.finalizedAt)}، {timeOfDay(record.finalizedAt)}
            </p>
          </div>
          {record.managerName ? (
            <div>
              <p className="text-[12px] font-bold text-muted">مدير الفرع</p>
              <p className="text-[15px] font-extrabold">{record.managerName}</p>
            </div>
          ) : null}
          <div className="ms-auto">
            <Button variant="secondary" icon={Pencil} onClick={onEdit}>
              تعديل الإغلاق
            </Button>
          </div>
        </div>
        {record.lastModifiedAt ? (
          <div className="flex flex-wrap items-center gap-x-6 gap-y-1 px-5 py-3 border-t border-line bg-adj-soft/50 text-[14px]" data-testid="last-modified">
            <span>
              <span className="font-bold text-muted">آخر تعديل: </span>
              <span className="font-extrabold num">
                {fullDate(record.lastModifiedAt)}، {timeOfDay(record.lastModifiedAt)}
              </span>
            </span>
            <span>
              <span className="font-bold text-muted">السبب: </span>
              <span className="font-bold">{record.lastModificationReason}</span>
            </span>
            <span className="text-muted text-[13px] num">عدد التعديلات: {record.amendments?.length ?? 0}</span>
          </div>
        ) : null}
        <dl className="grid grid-cols-2 md:grid-cols-4 gap-px bg-line border-t border-line">
          {[
            { label: 'عدد الفواتير', value: String(record.totals.invoiceCount) },
            { label: 'إجمالي المبيعات', value: `${formatMoney(record.totals.totalSales)} ر.س` },
            { label: 'إجمالي المحصّل', value: `${formatMoney(record.totals.totalCollected)} ر.س` },
            { label: 'إجمالي المتبقي', value: `${formatMoney(record.totals.outstanding)} ر.س` },
          ].map((f) => (
            <div key={f.label} className="bg-surface px-5 py-3">
              <dt className="text-[12px] font-bold text-muted">{f.label}</dt>
              <dd className="text-[18px] font-extrabold num">{f.value}</dd>
            </div>
          ))}
        </dl>
        <p className="flex items-start gap-2 px-5 py-3 border-t border-line text-[13px] text-ink-3">
          <Lock className="size-4 shrink-0 mt-0.5 text-muted" />
          سجل معتمد: لا تُضاف فواتير لهذا اليوم من الإغلاق العادي. أي تصحيح يتم من «تعديل الإغلاق» بسبب موثق، وتُحفظ النسخة السابقة. المبالغ المعروضة والمطبوعة مأخوذة من السجل المحفوظ.
        </p>
      </section>

      {record.amendments?.length ? (
        <Panel title="سجل التعديلات" description="كل تعديل بوقته وسببه، مع أرقام النسخة التي استُبدلت" className="no-print" bodyClassName="px-0 pb-2">
          <ul className="divide-y divide-line" data-testid="amendment-log">
            {[...record.amendments].reverse().map((a, i, list) => {
              const after = i === 0 ? record.totals : list[i - 1].previous.totals;
              return (
                <li key={a.at} className="px-5 py-3 text-[14px] flex flex-col gap-1">
                  <p className="font-extrabold num">
                    {fullDate(a.at)}، {timeOfDay(a.at)}
                  </p>
                  <p>
                    <span className="font-bold text-muted">السبب: </span>
                    {a.reason}
                  </p>
                  <p className="text-[13px] text-ink-3 num">
                    المبيعات {formatMoney(a.previous.totals.totalSales)} ← {formatMoney(after.totalSales)} · المحصّل {formatMoney(a.previous.totals.totalCollected)} ← {formatMoney(after.totalCollected)} · الفواتير {a.previous.totals.invoiceCount} ← {after.invoiceCount}
                  </p>
                </li>
              );
            })}
          </ul>
        </Panel>
      ) : null}

      {showPreview ? (
        <DocumentPreviewPanel fileName={`daily-closing-${record.date}`} documentLabel="الإغلاق اليومي للمبيعات (معتمد)">
          <DailyClosingDocument draft={record} totals={totals} generatedAt={stampNow()} finalizedAt={record.finalizedAt} lastModified={record.lastModifiedAt ? { at: record.lastModifiedAt, reason: record.lastModificationReason ?? '' } : undefined} />
        </DocumentPreviewPanel>
      ) : null}

      <Panel title="فواتير اليوم المعتمدة" description={`${record.totals.invoiceCount} فاتورة — للقراءة فقط`} bodyClassName="px-0 pb-3" className="no-print">
        <div className="overflow-x-auto">
          <table className="w-full text-[14px] min-w-[860px]" data-testid="closed-invoices">
            <thead>
              <tr className="text-[12px] text-muted border-y border-line bg-subtle/60">
                {['#', 'رقم الفاتورة', 'اسم العميل', 'رقم الجوال', 'الخدمة / الوصف', 'المبلغ', 'طريقة الدفع', 'المدفوع', 'المتبقي'].map((h) => (
                  <th key={h} className="text-right font-bold px-3 py-2.5 whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {record.invoices.map((inv, i) => (
                <tr key={inv.row.id}>
                  <td className="px-3 py-2.5 text-muted num">{i + 1}</td>
                  <td className="px-3 py-2.5 font-bold num" dir="ltr" style={{ textAlign: 'right' }}>
                    {inv.row.invoiceNo}
                  </td>
                  <td className="px-3 py-2.5">{inv.row.customer}</td>
                  <td className="px-3 py-2.5 num" dir="ltr" style={{ textAlign: 'right' }}>
                    {inv.row.mobile}
                  </td>
                  <td className="px-3 py-2.5">{inv.row.description}</td>
                  <td className="px-3 py-2.5 font-bold num whitespace-nowrap">{formatMoney(inv.amount)}</td>
                  <td className="px-3 py-2.5">{PAYMENT_LABELS[inv.row.method]}</td>
                  <td className="px-3 py-2.5 num whitespace-nowrap">{formatMoney(inv.paid)}</td>
                  <td className={cn('px-3 py-2.5 font-extrabold num whitespace-nowrap', inv.outstanding > 0 ? 'text-waste' : 'text-ink')}>{formatMoney(inv.outstanding)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <div className="no-print">
        <TotalsAndBreakdown totals={totals} />
      </div>
    </div>
  );
}

function ClosingHistory({ closings, activeDate, onOpen }: { closings: ClosingRecord[]; activeDate: string | null; onOpen: (date: string) => void }) {
  const [pick, setPick] = useState('');
  const [notFound, setNotFound] = useState<string | null>(null);
  const go = (date: string) => {
    setPick(date);
    if (!date) return setNotFound(null);
    if (closings.some((c) => c.date === date)) {
      setNotFound(null);
      onOpen(date);
    } else setNotFound(`لا يوجد إغلاق معتمد بتاريخ ${date}.`);
  };
  return (
    <Panel
      title="الإغلاقات المعتمدة"
      description={closings.length ? `${closings.length} يوم مغلق محفوظ في قاعدة البيانات` : 'السجل التاريخي للأيام المغلقة'}
      actions={
        <label className="flex items-center gap-2 text-[13px] font-bold text-ink-3">
          <CalendarCheck2 className="size-4" />
          عرض تاريخ
          <Input type="date" value={pick} onChange={(e) => go(e.target.value)} className="h-9 num w-[160px]" aria-label="اختر تاريخ الإغلاق" />
        </label>
      }
      bodyClassName="px-0 pb-3"
      className="no-print"
    >
      {notFound ? <p className="px-5 pb-2 text-[13px] font-semibold text-waste">{notFound}</p> : null}
      {closings.length === 0 ? (
        <EmptyState icon={History} title="لا توجد أيام مغلقة بعد" description="بعد اعتماد إغلاق أي يوم سيظهر هنا ويمكن عرضه وطباعته في أي وقت." compact />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-[14px] min-w-[760px]" data-testid="closing-history">
            <thead>
              <tr className="text-[12px] text-muted border-y border-line bg-subtle/60">
                {['التاريخ', 'الفواتير', 'المبيعات', 'المحصّل', 'المتبقي', 'وقت الاعتماد', ''].map((h) => (
                  <th key={h} className="text-right font-bold px-3 py-2.5 whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {closings.map((c) => (
                <tr key={c.id} className={cn(c.date === activeDate && 'bg-brand-soft/60')}>
                  <td className="px-3 py-2.5 font-bold whitespace-nowrap">{fullDate(startOfDateKey(c.date))}</td>
                  <td className="px-3 py-2.5 num">{c.totals.invoiceCount}</td>
                  <td className="px-3 py-2.5 num font-bold whitespace-nowrap">{formatMoney(c.totals.totalSales)}</td>
                  <td className="px-3 py-2.5 num whitespace-nowrap">{formatMoney(c.totals.totalCollected)}</td>
                  <td className={cn('px-3 py-2.5 num whitespace-nowrap', c.totals.outstanding > 0 && 'text-waste font-bold')}>{formatMoney(c.totals.outstanding)}</td>
                  <td className="px-3 py-2.5 num text-muted whitespace-nowrap">{stampNow(c.finalizedAt)}</td>
                  <td className="px-3 py-2.5 text-left">
                    <Button size="sm" variant="secondary" onClick={() => onOpen(c.date)} aria-label={`عرض إغلاق ${c.date}`}>
                      عرض
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

function MethodSelect({ value, onChange }: { value: PaymentMethod | ''; onChange: (m: PaymentMethod) => void }) {
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value as PaymentMethod)} className="h-10 text-[14px]" aria-label="طريقة الدفع">
      <option value="" disabled>
        اختر…
      </option>
      {PAYMENT_METHODS.map((m) => (
        <option key={m} value={m}>
          {PAYMENT_LABELS[m]}
        </option>
      ))}
    </Select>
  );
}

function CellInput({
  label,
  value,
  onChange,
  error,
  dir,
  inputMode,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  dir?: 'ltr' | 'rtl';
  inputMode?: 'decimal' | 'tel';
}) {
  return (
    <div>
      <Input
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        invalid={Boolean(error)}
        dir={dir}
        inputMode={inputMode}
        className={cn('h-10 text-[14px] px-2', dir === 'ltr' && 'text-right num')}
        title={error}
      />
      {error ? <p className="text-[11px] font-semibold text-waste mt-1 leading-tight">{error}</p> : null}
    </div>
  );
}

function LabeledInput({
  label,
  value,
  onChange,
  error,
  dir,
  inputMode,
  className,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  dir?: 'ltr' | 'rtl';
  inputMode?: 'decimal' | 'tel';
  className?: string;
}) {
  return (
    <Field label={label} error={error} className={className}>
      {({ id, describedBy, invalid }) => (
        <Input id={id} aria-describedby={describedBy} invalid={invalid} value={value} onChange={(e) => onChange(e.target.value)} dir={dir} inputMode={inputMode} className={cn(dir === 'ltr' && 'text-right num')} />
      )}
    </Field>
  );
}

/** Editable invoice rows (desktop table + mobile cards). Used by the draft and by corrections of a closed day. */
function InvoiceRowsEditor({
  totals,
  updateRow,
  removeRow,
  addRow,
  disabled,
  testId,
}: {
  totals: ClosingTotals;
  updateRow: (id: string, p: Partial<ClosingRow>) => void;
  removeRow: (row: ClosingRow) => void;
  addRow: () => void;
  disabled?: boolean;
  testId: string;
}) {
  return (
    <>
      {/* Desktop editable table */}
      <div className="hidden lg:block overflow-x-auto">
        <table className="w-full text-[14px] min-w-[1000px]" data-testid={testId}>
          <thead>
            <tr className="text-[12px] text-muted border-y border-line bg-subtle/60">
              {['#', 'رقم الفاتورة', 'اسم العميل', 'رقم الجوال', 'الخدمة / الوصف', 'المبلغ شامل الضريبة', 'طريقة الدفع', 'المدفوع', 'المتبقي', ''].map((h, i) => (
                <th key={i} className="text-right font-bold px-2 py-2.5 whitespace-nowrap">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {totals.rows.map((r, i) => (
              <tr key={r.row.id} className="align-top">
                <td className="px-2 py-2 text-muted num pt-4">{i + 1}</td>
                <td className="px-1 py-2 w-[110px]">
                  <CellInput label="رقم الفاتورة" value={r.row.invoiceNo} onChange={(v) => updateRow(r.row.id, { invoiceNo: v })} dir="ltr" />
                </td>
                <td className="px-1 py-2">
                  <CellInput label="اسم العميل" value={r.row.customer} onChange={(v) => updateRow(r.row.id, { customer: v })} />
                </td>
                <td className="px-1 py-2 w-[130px]">
                  <CellInput label="رقم الجوال" value={r.row.mobile} onChange={(v) => updateRow(r.row.id, { mobile: v })} dir="ltr" inputMode="tel" />
                </td>
                <td className="px-1 py-2">
                  <CellInput label="الخدمة" value={r.row.description} onChange={(v) => updateRow(r.row.id, { description: v })} />
                </td>
                <td className="px-1 py-2 w-[130px]">
                  <CellInput label="المبلغ" value={r.row.amount} onChange={(v) => updateRow(r.row.id, { amount: v })} dir="ltr" inputMode="decimal" error={r.errors.amount} />
                </td>
                <td className="px-1 py-2 w-[130px]">
                  <MethodSelect value={r.row.method} onChange={(m) => updateRow(r.row.id, { method: m })} />
                </td>
                <td className="px-1 py-2 w-[120px]">
                  <CellInput label="المدفوع" value={r.row.paid} onChange={(v) => updateRow(r.row.id, { paid: v })} dir="ltr" inputMode="decimal" error={r.errors.paid} />
                </td>
                <td className={cn('px-2 py-2 pt-4 font-extrabold num whitespace-nowrap', r.outstanding > 0 ? 'text-waste' : 'text-ink')}>{r.isEmpty ? '—' : formatMoney(r.outstanding)}</td>
                <td className="px-1 py-2">
                  <IconButton icon={Trash2} label={`حذف الصف ${i + 1}`} onClick={() => removeRow(r.row)} className="hover:text-waste" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile / tablet cards */}
      <ul className="lg:hidden flex flex-col gap-3 px-4">
        {totals.rows.map((r, i) => (
          <li key={r.row.id} className="rounded-md border border-line p-3 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-extrabold text-muted num">فاتورة #{i + 1}</span>
              <IconButton icon={Trash2} label={`حذف الصف ${i + 1}`} onClick={() => removeRow(r.row)} className="hover:text-waste" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <LabeledInput label="رقم الفاتورة" value={r.row.invoiceNo} onChange={(v) => updateRow(r.row.id, { invoiceNo: v })} dir="ltr" />
              <LabeledInput label="رقم الجوال" value={r.row.mobile} onChange={(v) => updateRow(r.row.id, { mobile: v })} dir="ltr" inputMode="tel" />
              <LabeledInput label="اسم العميل" value={r.row.customer} onChange={(v) => updateRow(r.row.id, { customer: v })} className="col-span-2" />
              <LabeledInput label="الخدمة / الوصف" value={r.row.description} onChange={(v) => updateRow(r.row.id, { description: v })} className="col-span-2" />
              <LabeledInput label="المبلغ شامل الضريبة" value={r.row.amount} onChange={(v) => updateRow(r.row.id, { amount: v })} dir="ltr" inputMode="decimal" error={r.errors.amount} />
              <div className="flex flex-col gap-1.5">
                <span className="text-[13px] font-bold text-ink-2">طريقة الدفع</span>
                <MethodSelect value={r.row.method} onChange={(m) => updateRow(r.row.id, { method: m })} />
              </div>
              <LabeledInput label="المدفوع" value={r.row.paid} onChange={(v) => updateRow(r.row.id, { paid: v })} dir="ltr" inputMode="decimal" error={r.errors.paid} />
              <div className="flex flex-col gap-1.5">
                <span className="text-[13px] font-bold text-ink-2">المتبقي</span>
                <span className={cn('h-11 flex items-center font-extrabold num text-[16px]', r.outstanding > 0 ? 'text-waste' : 'text-ink')}>{r.isEmpty ? '—' : formatMoney(r.outstanding)}</span>
              </div>
            </div>
          </li>
        ))}
      </ul>
      <div className="px-4 lg:px-5 pt-3">
        <Button icon={Plus} onClick={addRow} variant="secondary" block className="lg:w-auto" disabled={disabled}>
          إضافة صف
        </Button>
      </div>
    </>
  );
}
