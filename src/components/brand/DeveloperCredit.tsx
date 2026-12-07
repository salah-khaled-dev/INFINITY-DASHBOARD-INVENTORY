import { cn } from '../../design-system/primitives';

export const DEVELOPER_URL = 'https://www.salahkhaled.com';
export const DEVELOPER_NAME = 'انفينتي برايت';

/** Developer attribution required by the owner: a quiet one-line signature; the whole line is the link. */
export function DeveloperCredit({ tone = 'light', className }: { tone?: 'light' | 'dark'; className?: string }) {
  return (
    <a
      href={DEVELOPER_URL}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        'group inline-flex items-center gap-1 whitespace-nowrap rounded-[6px] px-1 py-0.5 text-[11.5px] leading-normal transition-colors',
        'focus-visible:outline-none focus-visible:ring-2',
        tone === 'light' ? 'text-faint hover:text-ink-3 focus-visible:ring-ink/25' : 'text-white/55 hover:text-white focus-visible:ring-white/40',
        className,
      )}
    >
      <span className="font-medium">تصميم وتطوير</span>
      <span
        className={cn(
          'font-bold underline decoration-1 underline-offset-[5px] transition-colors',
          tone === 'light' ? 'text-muted decoration-brand group-hover:text-ink' : 'text-white/80 decoration-brand/70 group-hover:text-white',
        )}
      >
        {DEVELOPER_NAME}
      </span>
    </a>
  );
}
