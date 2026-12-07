import { useEffect, useRef, useState } from 'react';
import { Cloud, DatabaseBackup, Download, Pencil, Plus, ShieldAlert, Trash2, Upload } from 'lucide-react';
import { Dialog, useConfirm, useToast } from '../../design-system/overlays';
import { Button, Field, IconButton, Input, PageHeader, Panel } from '../../design-system/primitives';
import { fullDate, timeOfDay } from '../../lib/dates';
import { backupFileName, createBackup, downloadJson, validateBackup, type BackupFile, type ClosingBackupSection } from '../inventory/data/backup';
import { supabaseClosingRepository as closingRepo } from '../daily-closing/supabaseClosingRepository';
import { getMeta, setMeta } from '../inventory/data/repository';
import { restoreBackupToDatabase } from '../inventory/data/supabaseRepository';
import { useInventory } from '../inventory/InventoryProvider';
import { BACKUP_EVENT } from '../../app/Sidebar';
import type { Category, Unit } from '../inventory/types';

export function SettingsPage({ section }: { section: string | null }) {
  const catalogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (section === 'catalog') catalogRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [section]);

  return (
    <div>
      <PageHeader title="الإعدادات" description="قاعدة البيانات، النسخ الاحتياطي، التصنيفات ووحدات القياس." />
      <div className="flex flex-col gap-6">
        <StoragePanel />
        <div ref={catalogRef} className="grid gap-6 lg:grid-cols-2 items-start scroll-mt-20">
          <CategoriesPanel />
          <UnitsPanel />
        </div>
      </div>
    </div>
  );
}

function StoragePanel() {
  const inv = useInventory();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [lastBackup, setLastBackup] = useState<number | null>(null);
  const [pending, setPending] = useState<BackupFile | null>(null);
  const [understood, setUnderstood] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [closingCount, setClosingCount] = useState<number | null>(null);

  useEffect(() => {
    void getMeta<number>('lastBackupAt').then((v) => setLastBackup(v ?? null));
    void closingRepo
      .listClosings()
      .then((list) => setClosingCount(list.length))
      .catch(() => setClosingCount(null));
  }, []);

  /** Daily-closing data for the backup. Fails loudly: a backup must never silently miss closed days. */
  const readClosingSection = async (): Promise<ClosingBackupSection> => {
    const [closings, draft] = await Promise.all([closingRepo.listClosings(), closingRepo.loadDraft()]);
    return { closings, draft: draft ?? null };
  };

  const isDatabaseEmpty = inv.data.products.length === 0 && inv.data.movements.length === 0 && inv.data.categories.length === 0 && (closingCount ?? 0) === 0;

  const exportBackup = async () => {
    const now = Date.now();
    let closing: ClosingBackupSection;
    try {
      closing = await readClosingSection();
    } catch {
      toast({ tone: 'error', title: 'لم يتم إنشاء النسخة الاحتياطية', description: 'تعذر قراءة بيانات الإغلاق اليومي من قاعدة البيانات.' });
      return;
    }
    downloadJson(backupFileName(now), createBackup(inv.data, now, closing));
    await setMeta('lastBackupAt', now).catch(() => undefined);
    setLastBackup(now);
    setClosingCount(closing.closings.length);
    window.dispatchEvent(new Event(BACKUP_EVENT));
    toast({ tone: 'success', title: 'تم تنزيل النسخة الاحتياطية', description: 'تشمل المخزون والإغلاقات المعتمدة من قاعدة البيانات. احفظ الملف في مكان آمن (مثل Google Drive أو البريد).' });
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      const result = validateBackup(JSON.parse(text));
      if (!result.ok) {
        toast({ tone: 'error', title: 'لا يمكن استعادة هذا الملف', description: result.error });
        return;
      }
      setUnderstood(false);
      setPending(result.backup);
    } catch {
      toast({ tone: 'error', title: 'الملف غير صالح', description: 'تأكد أنه ملف JSON صادر من هذا التطبيق.' });
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  /**
   * Restore into the database: allowed only while it is empty (approved records are never replaced).
   * The database imports everything in one transaction and re-validates every movement and closed day.
   */
  const doRestore = async () => {
    if (!pending) return;
    if (!isDatabaseEmpty) {
      toast({ tone: 'error', title: 'لا يمكن الاستعادة', description: 'الاستعادة متاحة فقط عندما تكون قاعدة البيانات فارغة، حتى لا تُستبدل بيانات معتمدة.' });
      return;
    }
    setRestoring(true);
    try {
      const res = await restoreBackupToDatabase(pending.data, pending.dailyClosing);
      await inv.reload();
      setClosingCount(res.closings);
      toast({ tone: 'success', title: 'تمت استعادة البيانات إلى قاعدة البيانات', description: `${res.products} صنف، ${res.movements} حركة، ${res.closings} يوم مغلق.` });
    } catch (err) {
      toast({ tone: 'error', title: 'فشلت الاستعادة ولم يتغير شيء', description: err instanceof Error ? err.message : 'تعذر استعادة النسخة.' });
    } finally {
      setRestoring(false);
      setPending(null);
    }
  };

  const counts = { products: inv.data.products.length, movements: inv.data.movements.length };
  const daysSinceBackup = lastBackup ? Math.floor((Date.now() - lastBackup) / 86_400_000) : null;

  return (
    <Panel title="البيانات والنسخ الاحتياطي">
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-4">
          <div className="flex items-start gap-3 rounded-md bg-brand-soft border border-[#e9dc2a] p-4">
            <Cloud className="size-5 text-ink shrink-0 mt-0.5" />
            <div className="text-[14px] leading-relaxed text-ink-2">
              <p className="font-extrabold text-ink">البيانات محفوظة في قاعدة البيانات (Supabase).</p>
              <p>
                تظهر نفس البيانات على أي جهاز بعد تسجيل الدخول بحساب المالك. الخطة المجانية لا تشمل نسخًا احتياطية تلقائية، لذلك نزّل نسخة احتياطية بانتظام واحفظها في مكان آمن.
              </p>
            </div>
          </div>
          <dl className="grid grid-cols-3 gap-4 text-[14px]">
            <div>
              <dt className="text-muted font-bold text-[13px]">الأصناف</dt>
              <dd className="text-[20px] font-extrabold num">{counts.products}</dd>
            </div>
            <div>
              <dt className="text-muted font-bold text-[13px]">الحركات</dt>
              <dd className="text-[20px] font-extrabold num">{counts.movements}</dd>
            </div>
            <div>
              <dt className="text-muted font-bold text-[13px]">أيام مغلقة</dt>
              <dd className="text-[20px] font-extrabold num">{closingCount ?? '—'}</dd>
            </div>
          </dl>
        </div>

        <div className="flex flex-col gap-4">
          <div className="rounded-md border border-line p-4">
            <p className="flex items-center gap-2 text-[15px] font-extrabold">
              <DatabaseBackup className="size-5" /> نسخة احتياطية
            </p>
            <p className="text-[13px] text-muted mt-1">
              {lastBackup ? `آخر نسخة: ${fullDate(lastBackup)}، ${timeOfDay(lastBackup)}` : 'لم تُؤخذ نسخة احتياطية على هذا المتصفح بعد.'}
              {daysSinceBackup !== null && daysSinceBackup >= 7 ? <span className="text-adj font-bold"> — مضى {daysSinceBackup} يومًا</span> : null}
            </p>
            <Button variant="primary" icon={Download} onClick={exportBackup} className="mt-3">
              تنزيل نسخة احتياطية
            </Button>
          </div>
          <div className="rounded-md border border-line p-4">
            <p className="flex items-center gap-2 text-[15px] font-extrabold">
              <Upload className="size-5" /> استعادة من نسخة
            </p>
            <p className="text-[13px] text-muted mt-1">
              {isDatabaseEmpty
                ? 'يُفحص الملف بالكامل أولًا، ثم تُعرض محتوياته للتأكيد. تتم الاستعادة في عملية واحدة: إما تنجح كلها أو لا يتغير شيء.'
                : 'الاستعادة متاحة فقط عندما تكون قاعدة البيانات فارغة، حتى لا تُستبدل بيانات معتمدة.'}
            </p>
            <input ref={fileRef} type="file" accept="application/json,.json" className="sr-only" id="restore-file" onChange={(e) => void onFile(e.target.files?.[0])} />
            <Button icon={Upload} onClick={() => fileRef.current?.click()} className="mt-3" disabled={!isDatabaseEmpty || closingCount === null}>
              اختيار ملف النسخة
            </Button>
          </div>
        </div>
      </div>

      <Dialog
        open={Boolean(pending)}
        onClose={() => setPending(null)}
        title="استعادة النسخة إلى قاعدة البيانات؟"
        description="ستُضاف محتويات الملف إلى قاعدة البيانات الفارغة. قاعدة البيانات تعيد التحقق من كل حركة وكل يوم مغلق، وإذا فشل أي جزء لا يتغير شيء."
        footer={
          <>
            <Button variant="danger" onClick={doRestore} disabled={!understood} loading={restoring}>
              استعادة البيانات
            </Button>
            <Button variant="ghost" onClick={() => setPending(null)}>
              إلغاء
            </Button>
          </>
        }
      >
        {pending ? (
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-px bg-line border border-line rounded-md overflow-hidden text-[14px]">
              <div className="bg-subtle p-3">
                <p className="font-bold text-muted text-[12px]">الحالي في قاعدة البيانات</p>
                <p className="num">{inv.data.products.length} صنف، {inv.data.movements.length} حركة، {closingCount ?? 0} يوم مغلق</p>
              </div>
              <div className="bg-subtle p-3">
                <p className="font-bold text-muted text-[12px]">في الملف</p>
                <p className="num font-bold">{pending.counts.products} صنف، {pending.counts.movements} حركة، {pending.counts.closings} يوم مغلق</p>
                {pending.exportedAt ? <p className="text-[12px] text-muted">{fullDate(Date.parse(pending.exportedAt))}</p> : null}
              </div>
            </div>
            <p className="flex items-start gap-2 text-[13px] text-ink-3">
              <ShieldAlert className="size-4 shrink-0 mt-0.5 text-adj" /> الأيام المغلقة المستعادة تبقى مقفلة كما هي، ولا يمكن تعديلها إلا بتعديل موثّق بسبب.
            </p>
            <label className="flex items-center gap-2.5 cursor-pointer text-[14px] font-bold">
              <input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} className="size-4 accent-[#c0262d]" />
              راجعت محتويات الملف وأريد استعادتها
            </label>
          </div>
        ) : null}
      </Dialog>
    </Panel>
  );
}

function CategoriesPanel() {
  const inv = useInventory();
  const toast = useToast();
  const confirm = useConfirm();
  const [editing, setEditing] = useState<Category | 'new' | null>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const open = (c: Category | 'new') => {
    setEditing(c);
    setName(c === 'new' ? '' : c.name);
    setError(null);
  };

  const save = async () => {
    const r = await inv.saveCategory({ id: editing && editing !== 'new' ? editing.id : undefined, name });
    if (!r.ok) return setError(r.error);
    toast({ tone: 'success', title: editing === 'new' ? 'تمت إضافة التصنيف' : 'تم حفظ التصنيف' });
    setEditing(null);
  };

  const remove = async (c: Category) => {
    const ok = await confirm({ title: `حذف تصنيف «${c.name}»؟`, confirmLabel: 'حذف', tone: 'danger' });
    if (!ok) return;
    const r = await inv.removeCategory(c.id);
    toast(r.ok ? { tone: 'success', title: 'تم حذف التصنيف' } : { tone: 'error', title: 'تعذر الحذف', description: r.error });
  };

  return (
    <Panel
      title="التصنيفات"
      actions={
        <Button size="sm" icon={Plus} onClick={() => open('new')}>
          تصنيف جديد
        </Button>
      }
      bodyClassName="px-0 pb-2"
    >
      <ul className="divide-y divide-line">
        {[...inv.data.categories].sort((a, b) => a.order - b.order).map((c) => {
          const count = inv.data.products.filter((p) => p.categoryId === c.id).length;
          return (
            <li key={c.id} className="flex items-center justify-between gap-3 px-5 py-2.5">
              <div>
                <p className="text-[14px] font-bold">{c.name}</p>
                <p className="text-[12px] text-muted num">{count} صنف</p>
              </div>
              <div className="flex">
                <IconButton icon={Pencil} label={`تعديل ${c.name}`} onClick={() => open(c)} />
                <IconButton icon={Trash2} label={`حذف ${c.name}`} onClick={() => void remove(c)} disabled={count > 0} className="hover:text-waste" />
              </div>
            </li>
          );
        })}
      </ul>
      <Dialog
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? 'تصنيف جديد' : 'تعديل التصنيف'}
        size="sm"
        footer={
          <>
            <Button variant="primary" onClick={save}>
              حفظ
            </Button>
            <Button variant="ghost" onClick={() => setEditing(null)}>
              إلغاء
            </Button>
          </>
        }
      >
        <Field label="اسم التصنيف" required error={error}>
          {({ id, describedBy, invalid }) => (
            <Input id={id} aria-describedby={describedBy} invalid={invalid} value={name} onChange={(e) => setName(e.target.value)} data-autofocus onKeyDown={(e) => e.key === 'Enter' && void save()} />
          )}
        </Field>
      </Dialog>
    </Panel>
  );
}

function UnitsPanel() {
  const inv = useInventory();
  const toast = useToast();
  const confirm = useConfirm();
  const [editing, setEditing] = useState<Unit | 'new' | null>(null);
  const [form, setForm] = useState({ name: '', symbol: '', allowsFraction: true });
  const [error, setError] = useState<string | null>(null);

  const open = (u: Unit | 'new') => {
    setEditing(u);
    setForm(u === 'new' ? { name: '', symbol: '', allowsFraction: true } : { name: u.name, symbol: u.symbol, allowsFraction: u.allowsFraction });
    setError(null);
  };

  const save = async () => {
    const r = await inv.saveUnit({ id: editing && editing !== 'new' ? editing.id : undefined, ...form });
    if (!r.ok) return setError(r.error);
    toast({ tone: 'success', title: editing === 'new' ? 'تمت إضافة الوحدة' : 'تم حفظ الوحدة' });
    setEditing(null);
  };

  const remove = async (u: Unit) => {
    const ok = await confirm({ title: `حذف وحدة «${u.name}»؟`, confirmLabel: 'حذف', tone: 'danger' });
    if (!ok) return;
    const r = await inv.removeUnit(u.id);
    toast(r.ok ? { tone: 'success', title: 'تم حذف الوحدة' } : { tone: 'error', title: 'تعذر الحذف', description: r.error });
  };

  return (
    <Panel
      title="وحدات القياس"
      description="اللفة ليست وحدة مخزون: الأفلام تُخزن بالمتر وتُعرض كلفات."
      actions={
        <Button size="sm" icon={Plus} onClick={() => open('new')}>
          وحدة جديدة
        </Button>
      }
      bodyClassName="px-0 pb-2"
    >
      <ul className="divide-y divide-line">
        {inv.data.units.map((u) => {
          const used = inv.data.products.some((p) => p.unitId === u.id);
          return (
            <li key={u.id} className="flex items-center justify-between gap-3 px-5 py-2.5">
              <div>
                <p className="text-[14px] font-bold">
                  {u.name} <span className="text-muted font-semibold">({u.symbol})</span>
                </p>
                <p className="text-[12px] text-muted">{u.allowsFraction ? 'تقبل الكسور' : 'أعداد صحيحة فقط'}</p>
              </div>
              <div className="flex">
                <IconButton icon={Pencil} label={`تعديل ${u.name}`} onClick={() => open(u)} />
                <IconButton icon={Trash2} label={`حذف ${u.name}`} onClick={() => void remove(u)} disabled={u.builtIn || used} className="hover:text-waste" />
              </div>
            </li>
          );
        })}
      </ul>
      <Dialog
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? 'وحدة قياس جديدة' : 'تعديل الوحدة'}
        size="sm"
        footer={
          <>
            <Button variant="primary" onClick={save}>
              حفظ
            </Button>
            <Button variant="ghost" onClick={() => setEditing(null)}>
              إلغاء
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="الاسم" required error={error}>
              {({ id, invalid }) => <Input id={id} invalid={invalid} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="مثال: جالون" data-autofocus />}
            </Field>
            <Field label="الاختصار" hint="يظهر بجانب الأرقام">
              {({ id, describedBy }) => <Input id={id} aria-describedby={describedBy} value={form.symbol} onChange={(e) => setForm({ ...form, symbol: e.target.value })} placeholder="جالون" maxLength={8} />}
            </Field>
          </div>
          <label className="flex items-center gap-2.5 cursor-pointer text-[14px] font-bold">
            <input type="checkbox" checked={form.allowsFraction} onChange={(e) => setForm({ ...form, allowsFraction: e.target.checked })} className="size-4 accent-[#0f172a]" />
            تقبل الكسور (مثل 0.5)
          </label>
        </div>
      </Dialog>
    </Panel>
  );
}
