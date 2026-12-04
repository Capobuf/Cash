import type { IconComponent } from '@/components/integrations/integration-icons';
import { useId, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { SettingsStatus, type SettingsTone } from './SettingsLayout';

/** Service, what it does, its state and the one action that fits it. */
export function IntegrationCard({
  icon: Icon,
  name,
  description,
  status,
  detail,
  action,
  onAction,
}: {
  icon: IconComponent;
  name: string;
  description: string;
  status: { label: string; tone: SettingsTone };
  detail?: ReactNode;
  action: string;
  onAction: () => void;
}) {
  const titleId = useId();
  return (
    <article
      aria-labelledby={titleId}
      className="flex min-w-0 flex-col gap-4 rounded-xl bg-card p-4 text-sm shadow-sm ring-1 ring-border"
    >
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted text-foreground">
          <Icon aria-hidden="true" className="size-5" strokeWidth={1.75} />
        </span>
        <div className="min-w-0 flex-1 space-y-1">
          <h2 id={titleId} className="text-base leading-snug font-semibold">
            {name}
          </h2>
          <p className="text-muted-foreground">{description}</p>
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <SettingsStatus tone={status.tone}>{status.label}</SettingsStatus>
        {detail ? (
          <div className="text-[13px] text-muted-foreground">{detail}</div>
        ) : null}
      </div>
      <div className="mt-auto flex justify-end border-t pt-3">
        <Button
          variant={status.tone === 'error' ? 'default' : 'outline'}
          size="sm"
          aria-label={`${action} ${name}`}
          onClick={onAction}
        >
          {action}
        </Button>
      </div>
    </article>
  );
}
