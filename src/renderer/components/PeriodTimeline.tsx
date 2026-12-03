import { useRef } from 'react';
import { cn } from 'cn';
import type { MonthRange } from '../../domain/financial-overview';
import { monthNames } from '@/components/FinancialDetails';

/** Chart click on a month, with the timeline's rules: Shift extends, clicking the only month clears. */
export const clickMonth = (
  range: MonthRange | undefined,
  month: number,
  extend: boolean,
): MonthRange | undefined =>
  extend && range
    ? { from: Math.min(range.from, month), to: Math.max(range.to, month) }
    : range?.from === month && range.to === month
      ? undefined
      : { from: month, to: month };

/** Twelve-month timeline: click a month, drag or Shift+click to select a range; the year chip clears it. */
export function PeriodTimeline({
  year,
  range,
  onChange,
}: {
  year: number;
  range?: MonthRange;
  onChange: (range: MonthRange | undefined) => void;
}) {
  const anchor = useRef<number>(undefined);
  const span = (a: number, b: number) => ({
    from: Math.min(a, b),
    to: Math.max(a, b),
  });
  const pick = (month: number, extend: boolean) => {
    if (extend && range) {
      onChange(span(anchor.current ?? range.from, month));
      return false;
    }
    anchor.current = month;
    // Picking the only selected month again returns to the whole year.
    if (range?.from === month && range.to === month) {
      onChange(undefined);
      return false;
    }
    onChange({ from: month, to: month });
    return true;
  };
  const dragging = useRef(false);
  return (
    <div
      role="group"
      aria-label={`Periodo ${year}`}
      className="flex min-w-0 items-center gap-1.5 select-none"
    >
      <button
        type="button"
        aria-pressed={!range}
        onClick={() => onChange(undefined)}
        className={cn(
          'h-8 shrink-0 rounded-md px-3 text-sm font-semibold tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
          !range
            ? 'bg-primary text-primary-foreground'
            : 'text-muted-foreground hover:bg-muted hover:text-foreground',
        )}
      >
        {year}
      </button>
      <div
        className="grid min-w-0 flex-1 grid-cols-12 rounded-md bg-muted/50 p-0.5"
        onPointerMove={(event) => {
          // buttons === 0: released outside the bar, so the drag is over.
          if (!dragging.current || event.buttons !== 1) {
            dragging.current = false;
            return;
          }
          const month = Number(
            (event.target as HTMLElement)
              .closest('[data-month]')
              ?.getAttribute('data-month'),
          );
          if (month && anchor.current !== undefined)
            onChange(span(anchor.current, month));
        }}
        onPointerUp={() => (dragging.current = false)}
      >
        {monthNames.map((name, index) => {
          const month = index + 1;
          const selected =
            range !== undefined && month >= range.from && month <= range.to;
          const edge = selected && (month === range.from || month === range.to);
          return (
            <button
              key={name}
              type="button"
              data-month={month}
              aria-pressed={selected}
              aria-label={`${name} ${year}`}
              title={`${name} ${year} · Maiusc+clic o trascina per un intervallo`}
              onPointerDown={(event) => {
                if (event.button !== 0) return;
                dragging.current = pick(month, event.shiftKey);
              }}
              // Keyboard activation only: pointer selection happens on pointerdown.
              onClick={(event) => {
                if (event.detail === 0) pick(month, event.shiftKey);
              }}
              className={cn(
                'h-7 min-w-0 text-xs font-medium transition-colors focus-visible:relative focus-visible:outline-2 focus-visible:outline-ring',
                selected
                  ? 'bg-primary/20 text-foreground'
                  : 'rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground',
                edge && 'bg-primary text-primary-foreground',
                selected && month === range.from && 'rounded-l-sm',
                selected && month === range.to && 'rounded-r-sm',
              )}
            >
              {name.slice(0, 3)}
            </button>
          );
        })}
      </div>
    </div>
  );
}
