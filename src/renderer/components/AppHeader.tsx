import {
  CheckCircle2,
  CircleAlert,
  CloudCog,
  LoaderCircle,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import { Button } from '@/components/ui/button';
import { SelectField } from '@/components/ui/selection-field';
import { Separator } from '@/components/ui/separator';
import { SidebarTrigger } from '@/components/ui/sidebar';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { navigation } from '../navigation';
import type { AppState } from '../state';
import type { View } from '../types';

export function AppHeader({
  appState,
  view,
  onOpenBackup,
  years,
  selectedYear,
  onYearChange,
}: {
  appState: AppState;
  view: View;
  onOpenBackup: () => void;
  years: number[];
  selectedYear: number | undefined;
  onYearChange: (year: number) => void;
}) {
  const { label, group, usesYear, description } = navigation[view];
  const statusCritical =
    appState.status.includes('Errore') ||
    appState.status.includes('Conflitto') ||
    appState.status === 'Dati da correggere' ||
    appState.status === 'Sola lettura';
  const StatusIcon =
    appState.status === 'Salvato'
      ? CheckCircle2
      : appState.status === 'Salvataggio'
        ? LoaderCircle
        : statusCritical
          ? CircleAlert
          : CloudCog;
  return (
    <header className="sticky top-0 z-20 flex min-h-14 flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-t-xl border-b bg-background/95 px-4 py-2 backdrop-blur 2xl:px-6">
      <div className="flex min-w-0 items-center gap-2">
        <Tooltip>
          <TooltipTrigger
            render={
              <SidebarTrigger
                className="-ml-1"
                aria-label="Riduci o espandi la barra laterale"
              />
            }
          />
          <TooltipContent side="bottom">
            Barra laterale <kbd className="font-sans">Ctrl+B</kbd>
          </TooltipContent>
        </Tooltip>
        <Separator orientation="vertical" className="mr-1 h-4 self-center" />
        <div className="min-w-0">
          <Breadcrumb>
            <BreadcrumbList className="flex-nowrap text-sm">
              {group ? (
                <>
                  <BreadcrumbItem className="shrink-0">{group}</BreadcrumbItem>
                  <BreadcrumbSeparator />
                </>
              ) : null}
              <BreadcrumbItem className="min-w-0">
                {/* Not BreadcrumbPage: the sidebar entry already carries aria-current. */}
                <h1 className="truncate text-base font-semibold tracking-tight text-foreground">
                  {label}
                </h1>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
          {description ? (
            <p className="text-xs text-muted-foreground">{description}</p>
          ) : null}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {usesYear ? (
          <SelectField
            id="app-year"
            aria-label="Anno"
            size="sm"
            className="w-24"
            value={selectedYear ?? ''}
            disabled={!years.length}
            onValueChange={(value) => onYearChange(Number(value))}
            options={years.map((year) => ({
              value: String(year),
              label: year,
            }))}
          />
        ) : null}
        {appState.backup?.error ||
        appState.backup?.warning ||
        appState.backupError ? (
          <Button variant="outline" size="sm" onClick={onOpenBackup}>
            <CircleAlert />
            Backup da verificare
          </Button>
        ) : null}
        {statusCritical ? (
          <Badge variant="destructive" role="status" className="gap-1.5">
            <StatusIcon />
            {appState.status}
          </Badge>
        ) : (
          <span
            role="status"
            className="flex items-center gap-1.5 px-1 text-xs text-muted-foreground [&_svg]:size-3.5"
          >
            <StatusIcon
              aria-hidden="true"
              className={
                appState.status === 'Salvataggio'
                  ? 'animate-spin motion-reduce:animate-none'
                  : undefined
              }
            />
            {appState.status}
          </span>
        )}
      </div>
    </header>
  );
}
