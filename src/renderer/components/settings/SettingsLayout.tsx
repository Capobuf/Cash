import {
  ArrowLeft,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  LoaderCircle,
  TriangleAlert,
} from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';

/**
 * One column for every settings page, on the same left margin: forms and rows
 * keep a readable width, tables and grids may take the wide one.
 */
export function SettingsPageFrame({
  width = 'default',
  children,
}: {
  width?: 'default' | 'wide';
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        'mx-auto flex w-full min-w-0 flex-col gap-8 pb-8',
        width === 'wide' ? 'max-w-6xl' : 'max-w-[56rem]',
      )}
    >
      {children}
    </div>
  );
}

/** h1 of the page: settings move focus here after each navigation. */
export function SettingsPageHeader({
  title,
  description,
  status,
  actions,
  back,
}: {
  title: ReactNode;
  description?: ReactNode;
  status?: ReactNode;
  actions?: ReactNode;
  /** Detail pages: the parent they belong to. */
  back?: { label: string; onClick: () => void };
}) {
  return (
    <header className="flex flex-col gap-3">
      {back ? (
        <Button
          variant="ghost"
          size="sm"
          className="-ml-2 self-start text-muted-foreground"
          onClick={back.onClick}
        >
          <ArrowLeft aria-hidden="true" />
          {back.label}
        </Button>
      ) : null}
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <h1
              tabIndex={-1}
              data-settings-title
              className="text-2xl font-semibold tracking-tight outline-none"
            >
              {title}
            </h1>
            {status}
          </div>
          {description ? (
            <p className="max-w-2xl text-sm text-muted-foreground">
              {description}
            </p>
          ) : null}
        </div>
        {actions ? (
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        ) : null}
      </div>
    </header>
  );
}

export function SettingsSection({
  title,
  description,
  actions,
  children,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      className={cn('flex flex-col gap-4 border-t pt-6', className)}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div className="min-w-0 flex-1 space-y-1">
          <h2 id={titleId} className="text-base font-semibold">
            {title}
          </h2>
          {description ? (
            <p className="max-w-2xl text-sm text-muted-foreground">
              {description}
            </p>
          ) : null}
        </div>
        {actions ? (
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        ) : null}
      </div>
      {children}
    </section>
  );
}

/** Rows divided by hairlines; side by side when wide, stacked when narrow. */
export function SettingsRows({ children }: { children: ReactNode }) {
  return (
    <div className="@container divide-y rounded-lg border bg-card">
      {children}
    </div>
  );
}

/**
 * Label, description and control of one setting. With `htmlFor` the label
 * names an input; otherwise the row reads a value or offers an action.
 */
export function SettingsRow({
  label,
  description,
  htmlFor,
  children,
}: {
  label: ReactNode;
  description?: ReactNode;
  htmlFor?: string;
  children?: ReactNode;
}) {
  const Label = htmlFor ? 'label' : 'div';
  return (
    <div className="flex min-h-14 flex-col gap-3 px-4 py-3 @xl:flex-row @xl:items-center @xl:justify-between @xl:gap-6">
      <div className="min-w-0 space-y-0.5 @xl:max-w-[60%]">
        <Label
          htmlFor={htmlFor}
          className="block text-sm leading-snug font-medium"
        >
          {label}
        </Label>
        {description ? (
          <p className="text-[13px] text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {children ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2 @xl:justify-end">
          {children}
        </div>
      ) : null}
    </div>
  );
}

export type SettingsTone =
  'success' | 'warning' | 'error' | 'neutral' | 'pending';

const tones: Record<
  SettingsTone,
  { className: string; icon: typeof CircleCheck }
> = {
  success: {
    className: 'bg-primary/15 text-accent dark:text-primary',
    icon: CircleCheck,
  },
  warning: {
    className: 'bg-secondary text-secondary-foreground',
    icon: TriangleAlert,
  },
  error: {
    className: 'bg-destructive/10 text-destructive dark:bg-destructive/20',
    icon: CircleAlert,
  },
  neutral: { className: 'bg-muted text-muted-foreground', icon: CircleDashed },
  pending: { className: 'bg-muted text-muted-foreground', icon: LoaderCircle },
};

/** A state in words with its icon: colour only reinforces it. */
export function SettingsStatus({
  tone,
  children,
  className,
}: {
  tone: SettingsTone;
  children: ReactNode;
  className?: string;
}) {
  const { className: toneClass, icon: Icon } = tones[tone];
  return (
    <span
      data-slot="settings-status"
      data-tone={tone}
      className={cn(
        'inline-flex h-6 w-fit shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium whitespace-nowrap',
        toneClass,
        className,
      )}
    >
      <Icon
        aria-hidden="true"
        className={cn(
          'size-3.5 shrink-0',
          tone === 'pending' && 'animate-spin motion-reduce:animate-none',
        )}
      />
      {children}
    </span>
  );
}

/** Secondary details behind a disclosure; urgent problems stay outside it. */
export function SettingsAdvancedSection({
  title,
  description,
  children,
  defaultOpen = false,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const titleId = useId();
  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      render={<section aria-labelledby={titleId} />}
      className="flex flex-col gap-4 border-t pt-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div className="min-w-0 flex-1 space-y-1">
          <h2 id={titleId} className="text-base font-semibold">
            {title}
          </h2>
          {description ? (
            <p className="max-w-2xl text-sm text-muted-foreground">
              {description}
            </p>
          ) : null}
        </div>
        <CollapsibleTrigger
          render={
            <Button
              variant="ghost"
              size="sm"
              data-slot="settings-advanced-trigger"
              className="[&[data-panel-open]_svg]:rotate-180"
            />
          }
        >
          {open ? 'Nascondi' : 'Mostra'}
          <span className="sr-only"> {title}</span>
          <ChevronDown
            aria-hidden="true"
            className="transition-transform motion-reduce:transition-none"
          />
        </CollapsibleTrigger>
      </div>
      <CollapsibleContent className="flex flex-col gap-4">
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}
