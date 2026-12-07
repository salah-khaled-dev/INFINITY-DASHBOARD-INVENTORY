import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { HardDrive, LogOut, PanelRightClose, PanelRightOpen, Search } from 'lucide-react';
import { BRAND_IDENTITY } from '../brand/brandConfig';
import { BrandLogo } from '../components/brand/BrandLogo';
import { DeveloperCredit } from '../components/brand/DeveloperCredit';
import { cn } from '../design-system/primitives';
import { useAuth } from '../features/auth/AuthProvider';
import { getMeta } from '../features/inventory/data/repository';
import { NAV_GROUPS, type NavItem } from './navigation';
import { href, type RouteId } from './router';

/*
 * Light navigation that shares the page canvas.
 * - Active item: a raised white "sheet" that slides to the selected row, with
 *   one small yellow mark — the only brand yellow in the sidebar.
 * - Icons are neutral slate; only the three operations carry a pastel chip,
 *   because their colour means something everywhere else in the app.
 * - Labels use normal line-height: Arabic descenders are never clipped.
 */

export const BACKUP_EVENT = 'ib:backup-changed';

const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/25';

const OP_CHIP: Record<NonNullable<NavItem['tone']>, string> = {
  in: 'bg-in-soft text-in',
  out: 'bg-out-soft text-out',
  waste: 'bg-waste-soft text-waste',
};

function Tooltip({ show, children }: { show: boolean; children: ReactNode }) {
  if (!show) return null;
  return (
    <span
      role="tooltip"
      className="pointer-events-none absolute left-0 top-1/2 z-50 -translate-y-1/2 -translate-x-[calc(100%+12px)] whitespace-nowrap rounded-[8px] bg-ink px-2.5 py-1.5 text-[12.5px] font-bold text-white shadow-pop opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100"
    >
      {children}
    </span>
  );
}

function NavRow({ item, active, collapsed, onNavigate }: { item: NavItem; active: boolean; collapsed: boolean; onNavigate?: () => void }) {
  const Icon = item.icon;
  return (
    <a
      href={href(item.id)}
      onClick={onNavigate}
      data-nav={item.id}
      aria-current={active ? 'page' : undefined}
      aria-label={collapsed ? item.label : undefined}
      className={cn(
        'group relative z-[1] flex items-center h-[38px] rounded-[9px] text-[14px] transition-colors duration-150',
        collapsed ? 'justify-center w-10 mx-auto' : 'gap-2.5 ps-2 pe-3',
        active ? 'text-ink font-bold' : 'text-ink-3 font-semibold hover:text-ink hover:bg-ink/[0.035]',
        focusRing,
      )}
    >
      {item.tone ? (
        <span className={cn('grid place-items-center size-[26px] rounded-[7px] shrink-0', OP_CHIP[item.tone])}>
          <Icon className="size-[15px]" strokeWidth={2} aria-hidden />
        </span>
      ) : (
        <span className="grid place-items-center size-[26px] shrink-0">
          <Icon className={cn('size-[18px] transition-colors', active ? 'text-ink' : 'text-faint group-hover:text-ink-3')} strokeWidth={1.75} aria-hidden />
        </span>
      )}
      {!collapsed ? <span className="truncate leading-normal">{item.label}</span> : null}
      {active && !collapsed ? <span className="ms-auto size-[7px] rounded-full bg-brand ring-[1.5px] ring-ink" aria-hidden /> : null}
      <Tooltip show={collapsed}>{item.label}</Tooltip>
    </a>
  );
}

function relativeDays(ms: number): string {
  const startOf = (t: number) => {
    const d = new Date(t);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  };
  const days = Math.round((startOf(Date.now()) - startOf(ms)) / 86_400_000);
  if (days <= 0) return 'اليوم';
  if (days === 1) return 'أمس';
  if (days === 2) return 'قبل يومين';
  if (days <= 10) return `قبل ${days} أيام`;
  return `قبل ${days} يومًا`;
}

function useLastBackup(active: RouteId): number | null | undefined {
  const [value, setValue] = useState<number | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    const read = () =>
      getMeta<number>('lastBackupAt')
        .then((v) => alive && setValue(v ?? null))
        .catch(() => alive && setValue(null));
    void read();
    window.addEventListener(BACKUP_EVENT, read);
    return () => {
      alive = false;
      window.removeEventListener(BACKUP_EVENT, read);
    };
  }, [active]);
  return value;
}

/** Sliding active sheet: measures the active row and moves one element there. */
function useActiveIndicator(active: RouteId, collapsed: boolean) {
  const navRef = useRef<HTMLElement>(null);
  const [box, setBox] = useState<{ top: number; left: number; width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const el = nav.querySelector<HTMLElement>(`[data-nav="${active}"]`);
    if (!el) {
      setBox(null);
      return;
    }
    // Offsets relative to the nav (its offsetParent): immune to transforms and scrolling.
    const measure = () => {
      let top = 0;
      let left = 0;
      let node: HTMLElement | null = el;
      while (node && node !== nav) {
        top += node.offsetTop;
        left += node.offsetLeft;
        node = node.offsetParent as HTMLElement | null;
      }
      setBox({ top, left, width: el.offsetWidth, height: el.offsetHeight });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(nav);
    ro.observe(el);
    // Cairo loads after first paint and changes row heights.
    void document.fonts?.ready.then(measure);
    return () => ro.disconnect();
  }, [active, collapsed]);
  return { navRef, box };
}

export function SidebarContent({
  active,
  collapsed,
  onToggleCollapse,
  onNavigate,
  onOpenCommand,
  headerExtra,
}: {
  active: RouteId;
  collapsed: boolean;
  onToggleCollapse?: () => void;
  onNavigate?: () => void;
  onOpenCommand: () => void;
  headerExtra?: ReactNode;
}) {
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
  const shortcut = isMac ? '⌘K' : 'Ctrl K';
  const { navRef, box } = useActiveIndicator(active, collapsed);
  const { session, signOut } = useAuth();
  const email = session?.user.email ?? '';
  const accountInitial = email.trim().charAt(0) || '؟';
  const last = useLastBackup(active);
  const fresh = typeof last === 'number' && Date.now() - last < 7 * 86_400_000;
  const backupText = last === undefined ? '…' : last === null ? 'لا توجد نسخة احتياطية بعد' : `آخر نسخة احتياطية ${relativeDays(last)}`;

  return (
    <div className="flex flex-col h-full min-h-0 bg-canvas">
      {/* Brand */}
      <div className={cn('shrink-0 flex items-center pt-4 pb-3', collapsed ? 'justify-center px-2' : 'gap-3 ps-4 pe-3')}>
        <BrandLogo size={collapsed ? 22 : 24} variant="framed" className="rounded-[10px] shadow-raised" />
        {!collapsed ? (
          <span className="min-w-0 flex-1 leading-snug">
            <span className="block ltr-inline text-[13px] font-extrabold tracking-[0.12em] text-ink" dir="ltr">
              {BRAND_IDENTITY.brandName}
            </span>
            <span className="block text-[12px] font-semibold text-muted">{BRAND_IDENTITY.legalName}</span>
          </span>
        ) : null}
        {!collapsed && headerExtra ? headerExtra : null}
      </div>

      {/* Quick jump */}
      <div className={cn('shrink-0 pb-2', collapsed ? 'px-2' : 'px-3')}>
        <button
          type="button"
          onClick={onOpenCommand}
          aria-label={`انتقال سريع (${shortcut})`}
          aria-keyshortcuts={isMac ? 'Meta+K' : 'Control+K'}
          className={cn(
            'group relative flex items-center h-9 rounded-[9px] bg-surface ring-1 ring-line text-muted hover:ring-line-strong hover:text-ink transition-[color,box-shadow] cursor-pointer shadow-card',
            collapsed ? 'justify-center w-10 mx-auto' : 'w-full gap-2 ps-2.5 pe-2',
            focusRing,
          )}
        >
          <Search className="size-4 shrink-0 text-faint group-hover:text-ink-3" strokeWidth={1.75} aria-hidden />
          {!collapsed ? (
            <>
              <span className="text-[13px] font-semibold">انتقال سريع</span>
              <kbd className="ms-auto font-sans text-[11px] font-bold text-faint rounded-[5px] px-1.5 py-px bg-subtle ring-1 ring-line" dir="ltr">
                {shortcut}
              </kbd>
            </>
          ) : null}
          <Tooltip show={collapsed}>انتقال سريع ({shortcut})</Tooltip>
        </button>
      </div>

      {/* Navigation */}
      <nav
        ref={navRef}
        aria-label="القائمة الرئيسية"
        className={cn('relative flex-1 min-h-0 py-1 flex flex-col gap-3.5', collapsed ? 'px-2 overflow-visible' : 'px-3 overflow-y-auto')}
      >
        {box ? (
          <span
            aria-hidden
            className="absolute z-0 rounded-[9px] bg-surface ring-1 ring-line shadow-raised transition-[transform,width,height] duration-200 ease-out motion-reduce:transition-none"
            style={{ top: 0, left: 0, width: box.width, height: box.height, transform: `translate(${box.left}px, ${box.top}px)` }}
          />
        ) : null}
        {NAV_GROUPS.map((group) => (
          <section key={group.id} aria-label={group.label}>
            {collapsed ? (
              group.id !== 'overview' ? <div className="mx-auto mb-2 h-px w-6 bg-line" aria-hidden /> : null
            ) : (
              <h2 className="px-2 pb-1 text-[12px] font-bold text-faint">{group.label}</h2>
            )}
            <div className="flex flex-col gap-0.5">
              {group.items.map((item) => (
                <NavRow key={item.id} item={item} active={active === item.id} collapsed={collapsed} onNavigate={onNavigate} />
              ))}
            </div>
          </section>
        ))}
      </nav>

      {/* Local status + collapse */}
      <div className={cn('shrink-0 border-t border-line py-2.5 flex items-center', collapsed ? 'flex-col gap-1 px-2' : 'gap-1 px-3')}>
        <a
          href={href('settings')}
          onClick={onNavigate}
          aria-label={collapsed ? `محفوظ سحابيًا في قاعدة البيانات. ${backupText}` : undefined}
          className={cn('group relative flex items-center rounded-[9px] hover:bg-ink/[0.035] transition-colors min-w-0', collapsed ? 'justify-center size-10' : 'flex-1 gap-2.5 px-2 py-1.5', focusRing)}
        >
          <span className="relative grid place-items-center size-[26px] shrink-0">
            <HardDrive className="size-[17px] text-faint group-hover:text-ink-3" strokeWidth={1.75} aria-hidden />
            <span className={cn('absolute top-0.5 left-0.5 size-[7px] rounded-full ring-2 ring-canvas', last === undefined ? 'bg-faint' : fresh ? 'bg-in' : 'bg-[#f5a524]')} aria-hidden />
          </span>
          {!collapsed ? (
            <span className="min-w-0 leading-snug">
              <span className="block truncate text-[12.5px] font-bold text-ink-3">محفوظ سحابيًا</span>
              <span className="block text-[11.5px] text-muted truncate">{backupText}</span>
            </span>
          ) : null}
          <Tooltip show={collapsed}>
            <span className="block">محفوظ سحابيًا في قاعدة البيانات</span>
            <span className="block text-[11.5px] font-semibold text-white/60">{backupText}</span>
          </Tooltip>
        </a>
        {onToggleCollapse ? (
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label={collapsed ? 'توسيع القائمة' : 'طي القائمة'}
            className={cn('group relative grid place-items-center size-9 rounded-[9px] text-faint hover:text-ink hover:bg-ink/[0.035] cursor-pointer shrink-0', focusRing)}
          >
            {collapsed ? <PanelRightOpen className="size-[18px]" strokeWidth={1.75} /> : <PanelRightClose className="size-[18px]" strokeWidth={1.75} />}
            <Tooltip show={collapsed}>توسيع القائمة</Tooltip>
          </button>
        ) : null}
      </div>

      {/* Account: who is signed in + sign out, then the developer signature */}
      {collapsed ? (
        <div className="shrink-0 flex flex-col items-center gap-1.5 px-2 pb-3">
          <span className="grid place-items-center size-8 rounded-[9px] bg-brand text-ink text-[13px] font-extrabold ring-1 ring-[#e3d200] uppercase" aria-hidden>
            {accountInitial}
          </span>
          <button
            type="button"
            onClick={() => void signOut()}
            aria-label="تسجيل الخروج"
            className={cn('group relative grid place-items-center size-9 rounded-[9px] text-faint hover:text-waste hover:bg-waste-soft transition-colors cursor-pointer', focusRing)}
          >
            <LogOut className="size-[17px] rtl:-scale-x-100" strokeWidth={1.9} aria-hidden />
            <Tooltip show>تسجيل الخروج</Tooltip>
          </button>
        </div>
      ) : (
        <div className="shrink-0 px-3 pb-3">
          <div className="flex items-center gap-2.5 rounded-[12px] bg-surface p-1.5 ps-2 ring-1 ring-line shadow-card">
            <span className="grid place-items-center size-8 shrink-0 rounded-[9px] bg-brand text-ink text-[13px] font-extrabold ring-1 ring-[#e3d200] uppercase" aria-hidden>
              {accountInitial}
            </span>
            <span className="min-w-0 flex-1 leading-tight">
              <span className="block text-[11.5px] font-semibold text-muted">مسجّل الدخول</span>
              <span className="block truncate text-[12.5px] font-bold text-ink text-right" dir="ltr" title={email}>
                {email}
              </span>
            </span>
            <button
              type="button"
              onClick={() => void signOut()}
              aria-label="تسجيل الخروج"
              title="تسجيل الخروج"
              className={cn('grid place-items-center size-8 shrink-0 rounded-[8px] text-faint hover:text-waste hover:bg-waste-soft transition-colors cursor-pointer', focusRing)}
            >
              <LogOut className="size-[16px] rtl:-scale-x-100" strokeWidth={1.9} aria-hidden />
            </button>
          </div>
          <DeveloperCredit className="mt-2 w-full justify-center" />
        </div>
      )}
    </div>
  );
}
