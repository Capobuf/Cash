import type { LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';

/**
 * Compact icon button with a tooltip. When disabled for a reason, the reason
 * replaces the label in the tooltip and the button stays focusable so
 * keyboard users can read it too.
 */
export function IconAction({
  label,
  icon: Icon,
  onClick,
  disabled,
  disabledReason,
  destructive,
}: {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  disabled?: boolean;
  disabledReason?: string;
  destructive?: boolean;
}) {
  const blocked = Boolean(disabled || disabledReason);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            disabled={blocked}
            focusableWhenDisabled={Boolean(disabledReason)}
            className={
              (destructive ? 'hover:text-destructive ' : '') +
              'aria-disabled:cursor-not-allowed aria-disabled:opacity-50'
            }
            onClick={onClick}
          />
        }
      >
        <Icon />
      </TooltipTrigger>
      <TooltipContent>{disabledReason ?? label}</TooltipContent>
    </Tooltip>
  );
}
