import { useMemo, useState } from 'react';
import { ArrowDownToLine, MoreVertical, Pencil, Plus, Power, Search, Tags, Trash2, PackageX } from 'lucide-react';
import { href } from '../../app/router';
import { DropdownMenu, useConfirm, useToast } from '../../design-system/overlays';
import { Badge, Button, cn, EmptyState, Input, PageHeader, Pagination, Segmented, Select, usePageSlice } from '../../design-system/primitives';
import { formatQuantity, formatStock } from '../../lib/calculations/ledger';
import { formatMilli } from '../../lib/calculations/quantity';
import { productHasMovements } from '../inventory/domain/operations';
import { useInventory } from '../inventory/InventoryProvider';
import type { Product } from '../inventory/types';
import { ProductDrawer } from './ProductDrawer';

type StatusFilter = 'active' | 'inactive' | 'all';
type SortKey = 'name' | 'balance' | 'category';

const PAGE_SIZE = 15;

export function ProductsPage() {
  const inv = useInventory();
  const { data, balances, unitsById, categoriesById } = inv;
  const toast = useToast();
  const confirm = useConfirm();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState<StatusFilter>('active');
  const [sort, setSort] = useState<SortKey>('category');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Product | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = data.products.filter(
      (p) =>
        (status === 'all' || (status === 'active' ? p.active : !p.active)) &&
        (!category || p.categoryId === category) &&
        (!q || p.name.toLowerCase().includes(q) || p.notes.toLowerCase().includes(q)),
    );
    const catOrder = (p: Product) => categoriesById.get(p.categoryId)?.order ?? 99;
    return list.sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name, 'ar');
      if (sort === 'balance') return (balances.get(b.id) ?? 0) - (balances.get(a.id) ?? 0);
      return catOrder(a) - catOrder(b) || a.createdAt - b.createdAt;
    });
  }, [data.products, query, category, status, sort, balances, categoriesById]);

  const { slice, page: current, pageCount } = usePageSlice(filtered, page, PAGE_SIZE);

  const openNew = () => {
    setEditing(null);
    setDrawerOpen(true);
  };
  const openEdit = (p: Product) => {
    setEditing(p);
    setDrawerOpen(true);
  };

  const toggleActive = async (p: Product) => {
    if (p.active) {
      const ok = await confirm({
        title: `إيقاف «${p.name}»؟`,
        description: 'لن يظهر في نماذج الوارد والخارج والهالك. تبقى حركاته ورصيده محفوظة، ويمكنك تفعيله لاحقًا.',
        confirmLabel: 'إيقاف الصنف',
      });
      if (!ok) return;
    }
    const r = await inv.setProductActive(p.id, !p.active);
    toast(r.ok ? { tone: 'success', title: p.active ? `تم إيقاف «${p.name}»` : `تم تفعيل «${p.name}»` } : { tone: 'error', title: 'تعذر التغيير', description: r.error });
  };

  const remove = async (p: Product) => {
    const ok = await confirm({
      title: `حذف «${p.name}» نهائيًا؟`,
      description: 'الصنف ليس له أي حركات، لذلك يمكن حذفه. لا يمكن التراجع عن الحذف.',
      confirmLabel: 'حذف الصنف',
      tone: 'danger',
    });
    if (!ok) return;
    const r = await inv.removeProduct(p.id);
    toast(r.ok ? { tone: 'success', title: `تم حذف «${p.name}»` } : { tone: 'error', title: 'تعذر الحذف', description: r.error });
  };

  const actions = (p: Product) => {
    const hasMoves = productHasMovements(data, p.id);
    return [
      { label: 'تعديل', icon: Pencil, onSelect: () => openEdit(p) },
      { label: 'تسجيل وارد', icon: ArrowDownToLine, onSelect: () => (window.location.hash = href('incoming', { product: p.id }).slice(1)), disabled: !p.active },
      { label: p.active ? 'إيقاف' : 'تفعيل', icon: Power, onSelect: () => void toggleActive(p) },
      ...(hasMoves ? [] : [{ label: 'حذف', icon: Trash2, onSelect: () => void remove(p), tone: 'danger' as const }]),
    ];
  };

  const rollText = (p: Product) =>
    p.rollMode === 'fixed' && p.rollLength ? `ثابت ${formatMilli(p.rollLength)} م` : p.rollMode === 'flexible' ? 'مرن' : '—';

  return (
    <div>
      <PageHeader
        title="الأصناف"
        description="كتالوج المواد: الوحدة، طول اللفة، والحد الأدنى لكل صنف."
        actions={
          <>
            <a href={href('settings', { section: 'catalog' })} className="inline-flex items-center gap-2 h-10 px-4 rounded-md border border-line-strong bg-surface text-sm font-bold hover:bg-subtle">
              <Tags className="size-4" /> التصنيفات والوحدات
            </a>
            <Button variant="primary" icon={Plus} onClick={openNew}>
              إضافة صنف
            </Button>
          </>
        }
      />

      <div className="bg-surface border border-line rounded-lg">
        <div className="flex flex-wrap items-center gap-3 p-4 border-b border-line">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute right-3 top-1/2 -translate-y-1/2 size-4 text-faint pointer-events-none" />
            <Input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder="ابحث باسم الصنف أو الملاحظات"
              className="pr-9 h-10"
              aria-label="بحث"
            />
          </div>
          <Select
            value={category}
            onChange={(e) => {
              setCategory(e.target.value);
              setPage(1);
            }}
            className="h-10 w-auto min-w-[170px]"
            aria-label="التصنيف"
          >
            <option value="">كل التصنيفات</option>
            {data.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          <Segmented<StatusFilter>
            label="الحالة"
            value={status}
            onChange={(v) => {
              setStatus(v);
              setPage(1);
            }}
            options={[
              { value: 'active', label: 'نشط' },
              { value: 'inactive', label: 'موقوف' },
              { value: 'all', label: 'الكل' },
            ]}
          />
          <Select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} className="h-10 w-auto" aria-label="الترتيب">
            <option value="category">ترتيب: التصنيف</option>
            <option value="name">ترتيب: الاسم</option>
            <option value="balance">ترتيب: الرصيد</option>
          </Select>
        </div>

        {filtered.length === 0 ? (
          <EmptyState
            icon={PackageX}
            title={data.products.length === 0 ? 'لا توجد أصناف' : 'لا توجد نتائج مطابقة'}
            description={data.products.length === 0 ? 'أضف أول صنف لتبدأ تسجيل الحركات.' : 'غيّر البحث أو المرشحات.'}
            action={data.products.length === 0 ? <Button variant="primary" icon={Plus} onClick={openNew}>إضافة صنف</Button> : undefined}
          />
        ) : (
          <>
            {/* Desktop table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-[14px]">
                <thead>
                  <tr className="text-[12px] text-muted border-b border-line bg-subtle/60">
                    <th className="text-right font-bold px-4 py-2.5">الصنف</th>
                    <th className="text-right font-bold px-4 py-2.5">التصنيف</th>
                    <th className="text-right font-bold px-4 py-2.5">الوحدة</th>
                    <th className="text-right font-bold px-4 py-2.5">اللفة</th>
                    <th className="text-right font-bold px-4 py-2.5">الحد الأدنى</th>
                    <th className="text-right font-bold px-4 py-2.5">الرصيد الحالي</th>
                    <th className="text-right font-bold px-4 py-2.5">الحالة</th>
                    <th className="px-2 py-2.5 w-12"><span className="sr-only">إجراءات</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {slice.map((p) => {
                    const unit = unitsById.get(p.unitId);
                    return (
                      <tr key={p.id} className={cn('hover:bg-subtle/70', !p.active && 'text-muted')}>
                        <td className="px-4 py-3">
                          <button type="button" onClick={() => openEdit(p)} className="font-extrabold text-ink hover:underline text-right cursor-pointer">
                            {p.name}
                          </button>
                          {p.notes ? <div className="text-[12px] text-muted truncate max-w-[260px]">{p.notes}</div> : null}
                        </td>
                        <td className="px-4 py-3 text-ink-3">{categoriesById.get(p.categoryId)?.name ?? '—'}</td>
                        <td className="px-4 py-3">{unit?.name ?? '—'}</td>
                        <td className="px-4 py-3 num">{rollText(p)}</td>
                        <td className="px-4 py-3 num">{p.minStock > 0 ? formatQuantity(p.minStock, unit) : <span className="text-faint">—</span>}</td>
                        <td className="px-4 py-3 font-bold num whitespace-nowrap">{formatStock(p, unit, balances.get(p.id) ?? 0)}</td>
                        <td className="px-4 py-3">{p.active ? <Badge tone="ok">نشط</Badge> : <Badge>موقوف</Badge>}</td>
                        <td className="px-2 py-3">
                          <DropdownMenu label={`إجراءات ${p.name}`} trigger={<MoreVertical className="size-4" />} items={actions(p)} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile list */}
            <ul className="md:hidden divide-y divide-line">
              {slice.map((p) => {
                const unit = unitsById.get(p.unitId);
                return (
                  <li key={p.id} className="flex items-start justify-between gap-3 px-4 py-3.5">
                    <button type="button" onClick={() => openEdit(p)} className="min-w-0 text-right cursor-pointer flex-1">
                      <span className="flex items-center gap-2">
                        <span className="text-[15px] font-extrabold text-ink">{p.name}</span>
                        {!p.active ? <Badge>موقوف</Badge> : null}
                      </span>
                      <span className="block text-[12px] text-muted mt-0.5">
                        {categoriesById.get(p.categoryId)?.name} — {unit?.name}
                        {p.rollMode !== 'none' ? ` — لفة ${rollText(p)}` : ''}
                      </span>
                      <span className="block text-[14px] font-bold mt-1 num">{formatStock(p, unit, balances.get(p.id) ?? 0)}</span>
                    </button>
                    <DropdownMenu label={`إجراءات ${p.name}`} trigger={<MoreVertical className="size-4" />} items={actions(p)} />
                  </li>
                );
              })}
            </ul>
            <div className="px-4 pb-4">
              <Pagination page={current} pageCount={pageCount} total={filtered.length} pageSize={PAGE_SIZE} onPage={setPage} />
            </div>
          </>
        )}
      </div>

      <ProductDrawer open={drawerOpen} product={editing} onClose={() => setDrawerOpen(false)} />
    </div>
  );
}
