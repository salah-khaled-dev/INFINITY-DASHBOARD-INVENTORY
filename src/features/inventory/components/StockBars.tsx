import { formatMilli, rollBreakdown, type Milli } from '../../../lib/calculations/quantity';
import { cn } from '../../../design-system/primitives';

/**
 * Roll strip: one segment = one real roll of the product's standard length.
 * Full segments are complete rolls, the last one is filled to the remaining
 * meters. Every segment has the same width on every row, so rows compare
 * honestly. A tick marks the minimum stock when one is set.
 */
export function RollStrip({
  total,
  rollLength,
  minStock = 0,
  maxSegments = 10,
  segmentWidth = 26,
  className,
}: {
  total: Milli;
  rollLength: Milli;
  minStock?: Milli;
  maxSegments?: number;
  segmentWidth?: number;
  className?: string;
}) {
  const safe = Math.max(0, total);
  const { fullRolls, remainder } = rollBreakdown(safe, rollLength);
  const needed = Math.max(1, Math.ceil(safe / rollLength), Math.ceil(minStock / rollLength));
  const segments = Math.min(needed, maxSegments);
  const hidden = Math.max(0, Math.ceil(safe / rollLength) - segments);
  const low = minStock > 0 && safe <= minStock;
  const gap = 3;
  const stripWidth = segments * segmentWidth + (segments - 1) * gap;
  const minPos = minStock > 0 ? Math.min(1, minStock / (segments * rollLength)) : null;

  return (
    <div className={cn('flex items-center gap-2', className)} aria-hidden>
      <div className="relative shrink-0" style={{ width: stripWidth, height: 14 }}>
        <div className="flex h-full" style={{ gap }}>
          {Array.from({ length: segments }).map((_, i) => {
            const fill = i < fullRolls ? 1 : i === fullRolls ? remainder / rollLength : 0;
            return (
              <span key={i} className="relative h-full rounded-[3px] bg-ink/[0.08] overflow-hidden" style={{ width: segmentWidth }}>
                {fill > 0 ? (
                  <span
                    className={cn('absolute inset-y-0 right-0', low ? 'bg-adj' : i < fullRolls ? 'bg-ink' : 'bg-ink-3')}
                    style={{ width: `${fill * 100}%` }}
                  />
                ) : null}
              </span>
            );
          })}
        </div>
        {minPos !== null ? (
          <span className="absolute -top-1 -bottom-1 w-[2px] rounded-full bg-adj" style={{ right: `calc(${minPos * 100}% - 1px)` }} title="الحد الأدنى" />
        ) : null}
      </div>
      {hidden > 0 ? <span className="text-[12px] font-bold text-muted num">+{hidden}</span> : null}
    </div>
  );
}

/**
 * Level against minimum stock for products without standard rolls.
 * Scale = 2 × minimum, so the minimum tick always sits in the middle.
 * Without a minimum there is no honest scale, so nothing is drawn.
 */
export function MinLevel({ total, minStock, width = 140 }: { total: Milli; minStock: Milli; width?: number }) {
  if (minStock <= 0) return <span className="text-[12px] text-faint">لا يوجد حد أدنى</span>;
  const ratio = Math.max(0, Math.min(1, total / (minStock * 2)));
  const low = total <= minStock;
  return (
    <div className="relative" style={{ width, height: 12 }} aria-hidden>
      <div className="absolute inset-0 rounded-[3px] bg-ink/[0.08] overflow-hidden">
        <div className={cn('absolute inset-y-0 right-0', low ? 'bg-adj' : 'bg-ink-3')} style={{ width: `${ratio * 100}%` }} />
      </div>
      <span className="absolute -top-1 -bottom-1 w-[2px] rounded-full bg-adj right-1/2" title={`الحد الأدنى ${formatMilli(minStock)}`} />
    </div>
  );
}
