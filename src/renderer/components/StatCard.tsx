import { Children, useId, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from 'cn';
import { Amount } from '@/components/Amount';
import { Card } from '@/components/ui/card';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';

const tones = {
  default: 'text-muted-foreground',
  primary: 'text-primary',
  destructive: 'text-destructive',
};

const columns: Record<number, string> = {
  2: 'sm:grid-cols-2',
  3: 'sm:grid-cols-3',
  4: 'sm:grid-cols-2 xl:grid-cols-4',
};

/** Panel holding a row of StatCards, divided by hairlines (DEV-21). */
export function StatGroup({
  title,
  stacked = false,
  className,
  children,
}: {
  title?: string;
  /** One cell per row, stretched to the panel height. */
  stacked?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const count = Children.toArray(children).length;
  return (
    <Card
      role="group"
      aria-label={title}
      className={cn('min-w-0 gap-0 py-0', className)}
    >
      {title ? (
        <p className="px-4 pt-3 pb-2 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
          {title}
        </p>
      ) : null}
      <div
        className={cn(
          // Fills a group stretched by its row, so no cell ends above the border.
          'grid min-w-0 flex-1',
          stacked ? 'auto-rows-fr' : columns[count],
        )}
      >
        {children}
      </div>
    </Card>
  );
}

/** KPI cell shared by every overview: label, icon, value, optional footer. Lives inside a StatGroup. */
export function StatCard({
  title,
  icon: Icon,
  help,
  value,
  emptyValue = '—',
  tone = 'default',
  action,
  onOpen,
  className,
  children,
}: {
  title: string;
  icon: LucideIcon;
  help?: string;
  /** Missing values render `emptyValue` in a smaller, muted size. */
  value?: ReactNode;
  emptyValue?: string;
  tone?: keyof typeof tones;
  action?: ReactNode;
  /** Makes the whole cell open the KPI detail; controls inside stay usable above it. */
  onOpen?: () => void;
  className?: string;
  children?: ReactNode;
}) {
  const helpId = useId();
  const missing = value === undefined || value === null;
  const footer = Children.toArray(children);
  // Text values are figures: they follow the header's «Nascondi importi».
  const shown = typeof value === 'string' ? <Amount>{value}</Amount> : value;
  return (
    // The offset shadow draws the left/top hairline; the panel clips it on outer edges.
    <div
      className={cn(
        'relative flex min-w-0 flex-col gap-1.5 p-4 shadow-[-1px_-1px_0_var(--border)]',
        onOpen &&
          'transition-colors hover:bg-muted/40 has-[[data-stat-open]:focus-visible]:outline-2 has-[[data-stat-open]:focus-visible]:-outline-offset-2 has-[[data-stat-open]:focus-visible]:outline-ring',
        className,
      )}
    >
      <div className="flex min-h-5 items-center gap-2 text-sm font-medium text-muted-foreground">
        <Icon
          className={cn('size-4 shrink-0', tones[tone])}
          aria-hidden="true"
        />
        {help ? (
          <Tooltip>
            <TooltipTrigger
              aria-describedby={helpId}
              className="relative z-10 cursor-help rounded-sm text-left underline decoration-muted-foreground/50 decoration-dotted underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
            >
              {title}
            </TooltipTrigger>
            <TooltipContent id={helpId} role="tooltip">
              {help}
            </TooltipContent>
          </Tooltip>
        ) : (
          <span className="min-w-0">{title}</span>
        )}
      </div>
      <p
        className={cn(
          'leading-tight font-semibold tracking-tight wrap-anywhere tabular-nums',
          missing
            ? 'text-base text-muted-foreground'
            : 'text-2xl text-foreground',
        )}
      >
        {onOpen ? (
          // Stretched button: its ::after covers the cell, so the whole card is one click target.
          <button
            type="button"
            data-stat-open=""
            aria-label={`${title}: apri il dettaglio`}
            onClick={onOpen}
            className="text-left outline-none after:absolute after:inset-0 after:z-[1] after:cursor-pointer"
          >
            {missing ? emptyValue : shown}
          </button>
        ) : missing ? (
          emptyValue
        ) : (
          shown
        )}
      </p>
      {footer.length || action ? (
        <div className="space-y-2 pt-1 text-xs text-muted-foreground">
          {footer}
          {action ? (
            <div className="relative z-10 flex justify-end">{action}</div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
