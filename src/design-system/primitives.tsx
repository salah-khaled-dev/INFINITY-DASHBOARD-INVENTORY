import {
  forwardRef,
  useId,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { Loader2, type LucideIcon } from 'lucide-react';

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

/* --------------------------------- Button --------------------------------- */

type ButtonVariant = 'primary' | 'dark' | 'secondary' | 'ghost' | 'danger' | 'in' | 'out' | 'waste';
type ButtonSize = 'sm' | 'md' | 'lg';

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-brand text-ink hover:bg-[#f0de00] border border-[#e3d200] shadow-[inset_0_-1px_0_rgb(0_0_0/0.08)]',
  dark: 'bg-ink text-white hover:bg-ink-2 border border-ink',
  secondary: 'bg-surface text-ink border border-line-strong hover:bg-subtle hover:border-faint',
  ghost: 'bg-transparent text-ink-3 hover:bg-ink/5 border border-transparent',
  danger: 'bg-waste text-white hover:bg-[#a51f25] border border-waste',
  in: 'bg-in text-white hover:bg-[#03694c] border border-in',
  out: 'bg-out text-white hover:bg-[#1a43bd] border border-out',
  waste: 'bg-waste text-white hover:bg-[#a51f25] border border-waste',
};

const SIZES: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-[13px] gap-1.5 rounded-sm',
  md: 'h-10 px-4 text-sm gap-2 rounded-md',
  lg: 'h-12 px-5 text-[15px] gap-2 rounded-md',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: LucideIcon;
  loading?: boolean;
  block?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', icon: Icon, loading, block, className, children, disabled, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      className={cn(
        'inline-flex items-center justify-center font-bold whitespace-nowrap transition-colors select-none cursor-pointer',
        'disabled:opacity-55 disabled:cursor-not-allowed',
        VARIANTS[variant],
        SIZES[size],
        block && 'w-full',
        className,
      )}
      {...rest}
    >
      {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : Icon ? <Icon className="size-4 shrink-0" aria-hidden /> : null}
      {children}
    </button>
  );
});

export function IconButton({
  icon: Icon,
  label,
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { icon: LucideIcon; label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        'inline-flex items-center justify-center size-9 rounded-md text-ink-3 hover:bg-ink/5 hover:text-ink transition-colors cursor-pointer disabled:opacity-40',
        className,
      )}
      {...rest}
    >
      <Icon className="size-[18px]" aria-hidden />
    </button>
  );
}

/* ---------------------------------- Field --------------------------------- */

export interface FieldProps {
  label: ReactNode;
  hint?: ReactNode;
  error?: string | null;
  required?: boolean;
  className?: string;
  children: (props: { id: string; describedBy: string | undefined; invalid: boolean }) => ReactNode;
}

export function Field({ label, hint, error, required, className, children }: FieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cn('flex flex-col gap-1.5 min-w-0', className)}>
      <label
        htmlFor={id}
        className={cn('text-[13px] font-bold text-ink-2', required && "after:content-['*'] after:text-waste after:ms-0.5")}
      >
        {label}
      </label>
      {children({ id, describedBy, invalid: Boolean(error) })}
      {error ? (
        <p id={errorId} role="alert" className="text-[13px] font-semibold text-waste leading-snug">
          {error}
        </p>
      ) : hint ? (
        <p id={hintId} className="text-[13px] text-muted leading-snug">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

const controlBase =
  'w-full h-11 rounded-md border bg-surface px-3 text-[15px] text-ink placeholder:text-faint transition-colors ' +
  'focus:outline-none focus:border-ink focus:ring-3 focus:ring-ink/10 disabled:bg-subtle disabled:text-muted';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }>(
  function Input({ className, invalid, ...rest }, ref) {
    return (
      <input
        ref={ref}
        aria-invalid={invalid || undefined}
        className={cn(controlBase, invalid ? 'border-waste' : 'border-line-strong', className)}
        {...rest}
      />
    );
  },
);

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean }>(
  function Select({ className, invalid, children, ...rest }, ref) {
    return (
      <select
        ref={ref}
        aria-invalid={invalid || undefined}
        className={cn(controlBase, 'pe-9 appearance-none bg-no-repeat cursor-pointer', invalid ? 'border-waste' : 'border-line-strong', className)}
        style={{
          backgroundImage:
            "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' fill='none' stroke='%2364748b' stroke-width='2' viewBox='0 0 24 24'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")",
          backgroundPosition: 'left 0.75rem center',
          paddingLeft: '2.25rem',
        }}
        {...rest}
      >
        {children}
      </select>
    );
  },
);

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }>(
  function Textarea({ className, invalid, ...rest }, ref) {
    return (
      <textarea
        ref={ref}
        aria-invalid={invalid || undefined}
        className={cn(controlBase, 'h-auto min-h-20 py-2.5 leading-relaxed', invalid ? 'border-waste' : 'border-line-strong', className)}
        {...rest}
      />
    );
  },
);

/* -------------------------------- Segmented ------------------------------- */

export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  disabled?: boolean;
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  size = 'md',
  className,
}: {
  value: T;
  onChange: (value: T) => void;
  options: SegmentedOption<T>[];
  label: string;
  size?: 'sm' | 'md';
  className?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cn('inline-flex p-1 rounded-md bg-ink/[0.05] gap-1 max-w-full overflow-x-auto', className)}>
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={opt.disabled}
            onClick={() => onChange(opt.value)}
            className={cn(
              'rounded-sm font-bold whitespace-nowrap transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed',
              size === 'sm' ? 'h-7 px-2.5 text-[13px]' : 'h-9 px-3.5 text-sm',
              active ? 'bg-surface text-ink shadow-[0_1px_2px_rgb(15_23_42/0.12)]' : 'text-muted hover:text-ink',
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

/* ---------------------------------- Panel --------------------------------- */

export function Panel({
  title,
  description,
  actions,
  children,
  className,
  bodyClassName,
  as: Tag = 'section',
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  as?: 'section' | 'div';
}) {
  return (
    <Tag className={cn('bg-surface border border-line rounded-lg shadow-card min-w-0', className)}>
      {title || actions ? (
        <header className="flex flex-wrap items-start justify-between gap-3 px-5 pt-4 pb-3">
          <div className="min-w-0">
            {title ? <h2 className="text-[16px] font-extrabold text-ink leading-snug">{title}</h2> : null}
            {description ? <p className="text-[13px] text-muted mt-0.5">{description}</p> : null}
          </div>
          {actions ? <div className="flex items-center gap-2 flex-wrap min-w-0 max-w-full">{actions}</div> : null}
        </header>
      ) : null}
      <div className={cn(title || actions ? 'px-5 pb-5' : 'p-5', bodyClassName)}>{children}</div>
    </Tag>
  );
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="no-print flex flex-wrap items-end justify-between gap-x-6 gap-y-3 mb-5">
      <div className="min-w-0">
        <h1 className="text-[24px] sm:text-[26px] font-extrabold text-ink leading-tight">{title}</h1>
        {description ? <p className="text-[14px] text-muted mt-0.5 max-w-[70ch]">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

/* ------------------------------- Empty state ------------------------------ */

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  compact,
}: {
  icon: LucideIcon;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={cn('flex flex-col items-center text-center', compact ? 'py-6 px-4' : 'py-12 px-6')}>
      <div className="size-11 rounded-full bg-ink/[0.05] grid place-items-center text-muted mb-3">
        <Icon className="size-5" aria-hidden />
      </div>
      <p className="text-[15px] font-extrabold text-ink">{title}</p>
      {description ? <p className="text-[14px] text-muted mt-1 max-w-[46ch] leading-relaxed">{description}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('ib-skeleton', className)} aria-hidden />;
}

/* ---------------------------------- Badge --------------------------------- */

export function Badge({
  tone = 'neutral',
  children,
  className,
}: {
  tone?: 'neutral' | 'in' | 'out' | 'waste' | 'adj' | 'brand' | 'ok';
  children: ReactNode;
  className?: string;
}) {
  const tones: Record<string, string> = {
    neutral: 'bg-ink/[0.06] text-ink-3',
    in: 'bg-in-soft text-in',
    out: 'bg-out-soft text-out',
    waste: 'bg-waste-soft text-waste',
    adj: 'bg-adj-soft text-adj',
    brand: 'bg-brand-soft text-brand-ink',
    ok: 'bg-in-soft text-in',
  };
  return (
    <span className={cn('inline-flex items-center gap-1 h-6 px-2 rounded-full text-[12px] font-bold whitespace-nowrap', tones[tone], className)}>
      {children}
    </span>
  );
}

/* ------------------------------- Pagination ------------------------------- */

export function Pagination({
  page,
  pageCount,
  total,
  pageSize,
  onPage,
}: {
  page: number;
  pageCount: number;
  total: number;
  pageSize: number;
  onPage: (page: number) => void;
}) {
  if (total === 0) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 pt-4 text-[13px] text-muted">
      <span className="num">
        عرض {from}–{to} من {total}
      </span>
      {pageCount > 1 ? (
        <div className="flex items-center gap-1.5">
          <Button size="sm" onClick={() => onPage(page - 1)} disabled={page <= 1}>
            السابق
          </Button>
          <span className="px-2 font-bold text-ink num">
            {page} / {pageCount}
          </span>
          <Button size="sm" onClick={() => onPage(page + 1)} disabled={page >= pageCount}>
            التالي
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export function usePageSlice<T>(items: T[], page: number, pageSize: number) {
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const safePage = Math.min(Math.max(1, page), pageCount);
  return {
    page: safePage,
    pageCount,
    slice: items.slice((safePage - 1) * pageSize, safePage * pageSize),
  };
}
