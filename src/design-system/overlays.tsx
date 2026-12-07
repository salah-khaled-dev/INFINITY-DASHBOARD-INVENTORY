import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { Button, cn, IconButton } from './primitives';

/* ------------------------------ Focus helpers ----------------------------- */

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

function useModalBehaviour(open: boolean, onClose: () => void, containerRef: React.RefObject<HTMLElement | null>) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const container = containerRef.current;
    const first = container?.querySelector<HTMLElement>('[data-autofocus]') ?? container?.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab' || !container) return;
      const items = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
      if (items.length === 0) return;
      const firstEl = items[0];
      const lastEl = items[items.length - 1];
      if (e.shiftKey && document.activeElement === firstEl) {
        e.preventDefault();
        lastEl.focus();
      } else if (!e.shiftKey && document.activeElement === lastEl) {
        e.preventDefault();
        firstEl.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      previouslyFocused?.focus?.();
    };
  }, [open, containerRef]);
}

/* --------------------------------- Dialog --------------------------------- */

export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
}) {
  const ref = useRef<HTMLDivElement>(null);
  useModalBehaviour(open, onClose, ref);
  if (!open) return null;
  const widths = { sm: 'max-w-[420px]', md: 'max-w-[540px]', lg: 'max-w-[760px]' };
  return createPortal(
    <div className="no-print fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-6" dir="rtl">
      <div className="absolute inset-0 bg-ink/45 animate-[ib-fade_150ms_ease-out]" onClick={onClose} aria-hidden />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : undefined}
        className={cn(
          'relative w-full bg-surface shadow-pop flex flex-col max-h-[92dvh]',
          'rounded-t-lg sm:rounded-lg animate-[ib-pop_180ms_ease-out]',
          widths[size],
        )}
      >
        <header className="flex items-start justify-between gap-4 px-5 pt-5 pb-3">
          <div>
            <h2 className="text-[18px] font-extrabold text-ink leading-snug">{title}</h2>
            {description ? <p className="text-[14px] text-muted mt-1 leading-relaxed">{description}</p> : null}
          </div>
          <IconButton icon={X} label="إغلاق" onClick={onClose} className="-mt-1 -me-2" />
        </header>
        {children ? <div className="px-5 pb-4 overflow-y-auto">{children}</div> : null}
        {footer ? (
          <footer className="flex flex-wrap-reverse sm:flex-nowrap items-center justify-start gap-2 px-5 py-4 border-t border-line pb-[max(1rem,env(safe-area-inset-bottom))]">
            {footer}
          </footer>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

/* ------------------------------ Confirmation ------------------------------ */

export interface ConfirmOptions {
  title: string;
  description?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'danger' | 'default';
}

const ConfirmContext = createContext<((options: ConfirmOptions) => Promise<boolean>) | null>(null);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<(ConfirmOptions & { resolve: (v: boolean) => void }) | null>(null);

  const confirm = useCallback(
    (options: ConfirmOptions) => new Promise<boolean>((resolve) => setState({ ...options, resolve })),
    [],
  );

  const close = (value: boolean) => {
    state?.resolve(value);
    setState(null);
  };

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <Dialog
        open={Boolean(state)}
        onClose={() => close(false)}
        title={state?.title ?? ''}
        description={state?.description}
        size="sm"
        footer={
          <>
            <Button variant={state?.tone === 'danger' ? 'danger' : 'dark'} onClick={() => close(true)} data-autofocus>
              {state?.confirmLabel}
            </Button>
            <Button variant="ghost" onClick={() => close(false)}>
              {state?.cancelLabel ?? 'إلغاء'}
            </Button>
          </>
        }
      />
    </ConfirmContext.Provider>
  );
}

export function useConfirm() {
  const ctx = useContext(ConfirmContext);
  if (!ctx) throw new Error('useConfirm must be used inside ConfirmProvider');
  return ctx;
}

/* --------------------------------- Drawer --------------------------------- */

export function Drawer({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  side = 'start',
  width = 'max-w-[480px]',
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  /** start = right edge in RTL */
  side?: 'start' | 'end';
  width?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useModalBehaviour(open, onClose, ref);
  if (!open) return null;
  return createPortal(
    <div className="no-print fixed inset-0 z-50" dir="rtl">
      <div className="absolute inset-0 bg-ink/45 animate-[ib-fade_150ms_ease-out]" onClick={onClose} aria-hidden />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : undefined}
        className={cn(
          'absolute top-0 bottom-0 w-full bg-surface shadow-pop flex flex-col',
          width,
          side === 'start'
            ? 'right-0 animate-[ib-slide-in-start_200ms_ease-out]'
            : 'left-0 animate-[ib-slide-in_200ms_ease-out]',
        )}
      >
        <header className="flex items-start justify-between gap-4 px-5 pb-4 border-b border-line pt-[max(1.25rem,env(safe-area-inset-top))]">
          <div className="min-w-0">
            <h2 className="text-[18px] font-extrabold text-ink leading-snug">{title}</h2>
            {description ? <p className="text-[14px] text-muted mt-1">{description}</p> : null}
          </div>
          <IconButton icon={X} label="إغلاق" onClick={onClose} className="-mt-1 -me-2" />
        </header>
        <div className="flex-1 overflow-y-auto px-5 py-5">{children}</div>
        {footer ? (
          <footer className="flex items-center gap-2 px-5 pt-4 border-t border-line pb-[max(1rem,env(safe-area-inset-bottom))]">
            {footer}
          </footer>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

/* ---------------------------------- Toast --------------------------------- */

type ToastTone = 'success' | 'error' | 'info' | 'warning';

interface ToastItem {
  id: number;
  tone: ToastTone;
  title: string;
  description?: string;
  action?: { label: string; onClick: () => void };
}

const ToastContext = createContext<((toast: Omit<ToastItem, 'id'>) => void) | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => setToasts((list) => list.filter((t) => t.id !== id)), []);

  const push = useCallback(
    (toast: Omit<ToastItem, 'id'>) => {
      const id = nextId.current++;
      setToasts((list) => [...list.slice(-1), { ...toast, id }]);
      window.setTimeout(() => dismiss(id), toast.tone === 'error' ? 8000 : 5500);
    },
    [dismiss],
  );

  const icons = { success: CheckCircle2, error: XCircle, info: Info, warning: AlertTriangle };
  const colors = { success: 'text-in', error: 'text-waste', info: 'text-out', warning: 'text-adj' };

  return (
    <ToastContext.Provider value={push}>
      {children}
      {createPortal(
        <div
          className="no-print fixed z-[60] inset-x-3 bottom-[calc(5rem+env(safe-area-inset-bottom))] lg:bottom-6 lg:inset-x-auto lg:left-6 flex flex-col gap-2 lg:w-[380px] pointer-events-none"
          dir="rtl"
          aria-live="polite"
          role="status"
        >
          {toasts.map((t) => {
            const Icon = icons[t.tone];
            return (
              <div
                key={t.id}
                className="pointer-events-auto flex items-start gap-3 rounded-lg bg-surface text-ink ring-1 ring-line px-4 py-3 shadow-pop animate-[ib-pop_200ms_ease-out]"
              >
                <Icon className={cn('size-5 shrink-0 mt-0.5', colors[t.tone])} aria-hidden />
                <div className="flex-1 min-w-0">
                  <p className="text-[14px] font-bold leading-snug">{t.title}</p>
                  {t.description ? <p className="text-[13px] text-muted mt-0.5 leading-relaxed">{t.description}</p> : null}
                </div>
                {t.action ? (
                  <button
                    type="button"
                    className="text-[13px] font-extrabold text-ink underline decoration-brand decoration-2 underline-offset-4 cursor-pointer shrink-0"
                    onClick={() => {
                      t.action?.onClick();
                      dismiss(t.id);
                    }}
                  >
                    {t.action.label}
                  </button>
                ) : null}
                <button type="button" onClick={() => dismiss(t.id)} className="text-faint hover:text-ink cursor-pointer shrink-0" aria-label="إغلاق التنبيه">
                  <X className="size-4" />
                </button>
              </div>
            );
          })}
        </div>,
        document.body,
      )}
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside ToastProvider');
  return ctx;
}

/* ------------------------------ Dropdown menu ----------------------------- */

export interface MenuItem {
  label: string;
  icon?: React.ComponentType<{ className?: string }>;
  onSelect: () => void;
  tone?: 'default' | 'danger';
  disabled?: boolean;
}

export function DropdownMenu({ trigger, items, label }: { trigger: ReactNode; items: MenuItem[]; label: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative inline-block">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center justify-center size-9 rounded-md text-ink-3 hover:bg-ink/5 cursor-pointer"
      >
        {trigger}
      </button>
      {open ? (
        <div
          role="menu"
          className="absolute left-0 top-full mt-1 z-30 min-w-[190px] rounded-md border border-line bg-surface shadow-pop py-1 animate-[ib-pop_120ms_ease-out]"
        >
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                disabled={item.disabled}
                onClick={() => {
                  setOpen(false);
                  item.onSelect();
                }}
                className={cn(
                  'w-full flex items-center gap-2.5 px-3 h-9 text-[14px] font-semibold text-right cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed',
                  item.tone === 'danger' ? 'text-waste hover:bg-waste-soft' : 'text-ink-2 hover:bg-subtle',
                )}
              >
                {Icon ? <Icon className="size-4 shrink-0" /> : null}
                {item.label}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
