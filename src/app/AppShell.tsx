import { useEffect, useState, type ReactNode } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, History, Layers, LayoutGrid, Menu, Plus, PackageX, X } from 'lucide-react';
import { BrandLogo } from '../components/brand/BrandLogo';
import { cn } from '../design-system/primitives';
import { CommandPalette } from './CommandPalette';
import { href, type RouteId } from './router';
import { SidebarContent } from './Sidebar';

const COLLAPSE_KEY = 'ib.sidebar.collapsed';

/** Saved preference, otherwise collapsed on laptops/tablets narrower than 1280px. */
function readCollapsed(): boolean {
  try {
    const saved = localStorage.getItem(COLLAPSE_KEY);
    if (saved !== null) return saved === '1';
  } catch {
    /* ignore */
  }
  return typeof window !== 'undefined' && window.innerWidth < 1280;
}

const MOBILE_TABS: Array<{ id: RouteId; label: string; icon: typeof LayoutGrid }> = [
  { id: 'dashboard', label: 'الرئيسية', icon: LayoutGrid },
  { id: 'balances', label: 'الأرصدة', icon: Layers },
  { id: 'movements', label: 'السجل', icon: History },
];

export function AppShell({ active, title, children }: { active: RouteId; title: string; children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);

  const toggleCollapsed = () =>
    setCollapsed((v) => {
      try {
        localStorage.setItem(COLLAPSE_KEY, v ? '0' : '1');
      } catch {
        /* preference only */
      }
      return !v;
    });

  useEffect(() => {
    setDrawerOpen(false);
    setQuickOpen(false);
  }, [active]);

  // Ctrl/⌘ + K opens quick jump from anywhere; Escape closes mobile overlays.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setDrawerOpen(false);
        setCommandOpen((v) => !v);
        return;
      }
      if (e.key === 'Escape') {
        setDrawerOpen(false);
        setQuickOpen(false);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const openCommand = () => {
    setDrawerOpen(false);
    setCommandOpen(true);
  };

  return (
    <div className="min-h-dvh flex print-reset" dir="rtl">
      {/* Desktop sidebar */}
      <aside
        aria-label="التنقل"
        className={cn(
          'no-print hidden lg:block shrink-0 sticky top-0 h-dvh z-30 transition-[width] duration-200 ease-out',
          collapsed ? 'w-[64px]' : 'w-[248px]',
        )}
      >
        <SidebarContent active={active} collapsed={collapsed} onToggleCollapse={toggleCollapsed} onOpenCommand={openCommand} />
      </aside>

      <div className="flex-1 min-w-0 flex flex-col print-reset">
        {/* Mobile / tablet top bar */}
        <header className="no-print lg:hidden sticky top-0 z-30 bg-surface/90 backdrop-blur border-b border-line text-ink pt-[env(safe-area-inset-top)]">
          <div className="h-14 flex items-center gap-2 px-3">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="grid place-items-center size-10 rounded-[9px] hover:bg-ink/5 cursor-pointer"
              aria-label="فتح القائمة"
            >
              <Menu className="size-5" strokeWidth={1.75} />
            </button>
            <BrandLogo size={18} variant="framed" className="rounded-[8px]" />
            <h1 className="text-[16px] font-extrabold truncate">{title}</h1>
          </div>
        </header>

        <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:ps-6 lg:pe-8 pt-5 lg:pt-6 pb-28 lg:pb-12 print-reset">{children}</main>
      </div>

      {/* Mobile drawer: same navigation as desktop */}
      {drawerOpen ? (
        <div className="no-print lg:hidden fixed inset-0 z-50">
          <div className="absolute inset-0 bg-ink/40 animate-[ib-fade_150ms_ease-out]" onClick={() => setDrawerOpen(false)} aria-hidden />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="القائمة"
            className="absolute top-0 bottom-0 right-0 w-[86%] max-w-[300px] animate-[ib-slide-in-start_200ms_ease-out] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] bg-canvas shadow-pop"
          >
            <SidebarContent
              active={active}
              collapsed={false}
              onNavigate={() => setDrawerOpen(false)}
              onOpenCommand={openCommand}
              headerExtra={
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  className="grid place-items-center size-9 rounded-[9px] text-muted hover:text-ink hover:bg-ink/5 cursor-pointer shrink-0"
                  aria-label="إغلاق القائمة"
                >
                  <X className="size-5" strokeWidth={1.75} />
                </button>
              }
            />
          </div>
        </div>
      ) : null}

      {/* Mobile quick-operation sheet */}
      {quickOpen ? (
        <div className="no-print lg:hidden fixed inset-0 z-40">
          <div className="absolute inset-0 bg-ink/50 animate-[ib-fade_150ms_ease-out]" onClick={() => setQuickOpen(false)} aria-hidden />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="تسجيل حركة"
            className="absolute inset-x-0 bottom-0 bg-surface rounded-t-lg px-4 pt-4 pb-[calc(6rem+env(safe-area-inset-bottom))] animate-[ib-pop_180ms_ease-out]"
          >
            <p className="text-[15px] font-extrabold text-ink mb-3">تسجيل حركة مخزون</p>
            <div className="grid grid-cols-3 gap-2">
              {[
                { id: 'incoming' as const, label: 'وارد', icon: ArrowDownToLine, cls: 'bg-in-soft text-in' },
                { id: 'outgoing' as const, label: 'خارج', icon: ArrowUpFromLine, cls: 'bg-out-soft text-out' },
                { id: 'waste' as const, label: 'هالك', icon: PackageX, cls: 'bg-waste-soft text-waste' },
              ].map((op) => (
                <a key={op.id} href={href(op.id)} className={cn('flex flex-col items-center justify-center gap-2 h-24 rounded-md font-extrabold text-[15px]', op.cls)}>
                  <op.icon className="size-6" strokeWidth={1.75} aria-hidden />
                  {op.label}
                </a>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {/* Mobile bottom bar */}
      <nav aria-label="التنقل السريع" className="no-print lg:hidden fixed inset-x-0 bottom-0 z-40 bg-surface border-t border-line pb-[env(safe-area-inset-bottom)]">
        <div className="grid grid-cols-5 h-16">
          {MOBILE_TABS.slice(0, 2).map((tab) => (
            <MobileTab key={tab.id} {...tab} active={active === tab.id} />
          ))}
          <div className="grid place-items-center">
            <button
              type="button"
              onClick={() => setQuickOpen((v) => !v)}
              aria-expanded={quickOpen}
              aria-label="تسجيل حركة"
              className="grid place-items-center size-12 -mt-5 rounded-full bg-brand text-ink shadow-pop border-4 border-surface cursor-pointer"
            >
              <Plus className={cn('size-6 transition-transform', quickOpen && 'rotate-45')} />
            </button>
          </div>
          <MobileTab {...MOBILE_TABS[2]} active={active === 'movements'} />
          <button type="button" onClick={() => setDrawerOpen(true)} className="flex flex-col items-center justify-center gap-1 text-[11px] font-bold text-muted cursor-pointer">
            <Menu className="size-5" strokeWidth={1.75} aria-hidden />
            المزيد
          </button>
        </div>
      </nav>

      <CommandPalette open={commandOpen} onClose={() => setCommandOpen(false)} active={active} />
    </div>
  );
}

function MobileTab({ id, label, icon: Icon, active }: { id: RouteId; label: string; icon: typeof LayoutGrid; active: boolean }) {
  return (
    <a href={href(id)} aria-current={active ? 'page' : undefined} className={cn('relative flex flex-col items-center justify-center gap-1 text-[11px] font-bold', active ? 'text-ink' : 'text-muted')}>
      {active ? <span className="absolute top-0 inset-x-5 h-[3px] rounded-b-full bg-brand" aria-hidden /> : null}
      <Icon className="size-5" strokeWidth={1.75} aria-hidden />
      {label}
    </a>
  );
}
