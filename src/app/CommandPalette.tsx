import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CornerDownLeft, Search } from 'lucide-react';
import { cn } from '../design-system/primitives';
import { NAV_GROUPS, type NavItem } from './navigation';
import { navigate, type RouteId } from './router';

/** Arabic-tolerant normalisation: alef/ya/ta-marbuta forms and diacritics. */
function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[ً-ْ]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .trim();
}

interface Entry extends NavItem {
  group: string;
}

/** Quick jump (Ctrl/⌘ + K): type to filter, arrows to move, Enter to open. */
export function CommandPalette({ open, onClose, active }: { open: boolean; onClose: () => void; active: RouteId }) {
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const entries = useMemo<Entry[]>(() => NAV_GROUPS.flatMap((g) => g.items.map((i) => ({ ...i, group: g.label }))), []);
  const results = useMemo(() => {
    const q = normalize(query);
    if (!q) return entries;
    return entries.filter((e) => normalize(`${e.label} ${e.group} ${e.keywords ?? ''}`).includes(q));
  }, [entries, query]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setIndex(0);
    const prev = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = overflow;
      prev?.focus?.();
    };
  }, [open]);

  useEffect(() => setIndex(0), [query]);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${index}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  if (!open) return null;

  const go = (entry: Entry | undefined) => {
    if (!entry) return;
    onClose();
    navigate(entry.id);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setIndex((i) => (results.length ? (i + 1) % results.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setIndex((i) => (results.length ? (i - 1 + results.length) % results.length : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      go(results[index]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'Tab') {
      e.preventDefault();
    }
  };

  let lastGroup = '';

  return createPortal(
    <div className="no-print fixed inset-0 z-[70] flex items-start justify-center px-4 pt-[12vh]" dir="rtl">
      <div className="absolute inset-0 bg-ink/50 animate-[ib-fade_120ms_ease-out]" onClick={onClose} aria-hidden />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="انتقال سريع"
        onKeyDown={onKeyDown}
        className="relative w-full max-w-[520px] rounded-[14px] bg-surface shadow-pop ring-1 ring-ink/10 overflow-hidden animate-[ib-pop_150ms_ease-out]"
      >
        <div className="flex items-center gap-3 px-4 h-14 border-b border-line">
          <Search className="size-[18px] text-muted shrink-0" strokeWidth={1.75} aria-hidden />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="إلى أين؟ اكتب اسم الصفحة أو العملية…"
            className="flex-1 h-full bg-transparent text-[16px] text-ink placeholder:text-faint outline-none"
            role="combobox"
            aria-expanded="true"
            aria-controls="command-results"
            aria-activedescendant={results[index] ? `cmd-${results[index].id}` : undefined}
            autoComplete="off"
            autoFocus
          />
          <kbd className="font-sans text-[11px] font-bold text-muted rounded-[5px] px-1.5 py-0.5 bg-subtle ring-1 ring-line">Esc</kbd>
        </div>
        <ul ref={listRef} id="command-results" role="listbox" aria-label="النتائج" className="max-h-[min(420px,60vh)] overflow-y-auto p-2">
          {results.length === 0 ? (
            <li className="px-3 py-8 text-center text-[14px] text-muted">لا توجد نتيجة لـ «{query}»</li>
          ) : (
            results.map((entry, i) => {
              const showGroup = entry.group !== lastGroup;
              lastGroup = entry.group;
              const Icon = entry.icon;
              const selected = i === index;
              return (
                <li key={entry.id} role="presentation">
                  {showGroup ? <p className="px-3 pt-2 pb-1 text-[11.5px] font-bold text-faint">{entry.group}</p> : null}
                  <div
                    id={`cmd-${entry.id}`}
                    role="option"
                    aria-selected={selected}
                    data-index={i}
                    onMouseMove={() => setIndex(i)}
                    onClick={() => go(entry)}
                    className={cn('flex items-center gap-3 h-10 px-3 rounded-[8px] cursor-pointer text-[14px] font-semibold', selected ? 'bg-ink text-white' : 'text-ink-2')}
                  >
                    <Icon className={cn('size-[18px] shrink-0', selected ? 'text-brand' : 'text-muted')} strokeWidth={1.75} aria-hidden />
                    <span className="flex-1 truncate">{entry.label}</span>
                    {entry.id === active ? <span className={cn('text-[11.5px] font-bold', selected ? 'text-white/60' : 'text-faint')}>الصفحة الحالية</span> : null}
                    {selected ? <CornerDownLeft className="size-4 text-white/60" aria-hidden /> : null}
                  </div>
                </li>
              );
            })
          )}
        </ul>
        <div className="flex items-center gap-4 px-4 h-9 border-t border-line bg-subtle text-[11.5px] font-semibold text-muted">
          <span>↑ ↓ للتنقل</span>
          <span>Enter للفتح</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
