import { Children, useId, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from 'cn';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';

const tones = {
  default: 'bg-secondary text-secondary-foreground',
  primary: 'bg-primary/15 text-primary',
  destructive: 'bg-destructive/15 text-destructive',
};

/** KPI card shared by every overview: label, icon, value, optional footer. */
export function StatCard({
  title,
  icon: Icon,
  help,
  value,
  emptyValue = '—',
  tone = 'default',
  action,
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
  className?: string;
  children?: ReactNode;
}) {
  const helpId = useId();
  const missing = value === undefined || value === null;
  const footer = Children.toArray(children);
  return (
    <Card
      className={cn(
        'h-full min-w-0 gap-3 transition-colors duration-200 hover:ring-primary/40',
        className,
      )}
    >
      <CardHeader className="gap-3">
        <div className="flex min-h-8 items-center gap-3">
          <span
            className={cn(
              'grid size-8 shrink-0 place-items-center rounded-lg',
              tones[tone],
            )}
          >
            <Icon className="size-4" aria-hidden="true" />
          </span>
          <CardDescription className="min-w-0 text-sm leading-5 font-medium text-foreground">
            {help ? (
              <Tooltip>
                <TooltipTrigger
                  aria-describedby={helpId}
                  className="cursor-help rounded-sm text-left underline decoration-muted-foreground/50 decoration-dotted underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
                >
                  {title}
                </TooltipTrigger>
                <TooltipContent id={helpId} role="tooltip">
                  {help}
                </TooltipContent>
              </Tooltip>
            ) : (
              title
            )}
          </CardDescription>
        </div>
        <CardTitle
          className={cn(
            'leading-tight font-semibold tracking-tight wrap-anywhere tabular-nums',
            missing
              ? 'text-base text-muted-foreground'
              : 'text-2xl 2xl:text-3xl',
          )}
        >
          {missing ? emptyValue : value}
        </CardTitle>
      </CardHeader>
      {footer.length || action ? (
        <CardContent className="mt-auto space-y-2 text-xs text-muted-foreground">
          {footer}
          {action ? <div className="flex justify-end">{action}</div> : null}
        </CardContent>
      ) : null}
    </Card>
  );
}
