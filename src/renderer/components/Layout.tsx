import { SelectField } from '@/components/ui/selection-field';
import { INTRO_END_EVENT } from '@/components/AsciiHero';
import {
  Archive,
  ChartNoAxesCombined,
  BookOpen,
  CheckCircle2,
  CircleAlert,
  CloudCog,
  FileText,
  Gauge,
  LoaderCircle,
  MoreHorizontal,
  Save,
  Settings,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { Skeleton } from '@/components/ui/skeleton';
import { UpdateNotice, UpdatesPanel } from '@/components/UpdatesPanel';
import type { AppState } from '../state';
import type { DeleteTarget, View } from '../types';
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from '@/components/ui/alert';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Separator } from '@/components/ui/separator';
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarMenuSub,
  SidebarMenuSubItem,
  SidebarMenuSubButton,
} from '@/components/ui/sidebar';

const entries: Array<{ key: View; label: string; icon: typeof Gauge }> = [
  { key: 'dashboard', label: 'Panoramica', icon: Gauge },
  { key: 'quotes', label: 'Preventivi', icon: FileText },
  { key: 'clients', label: 'Clienti', icon: Users },
  { key: 'catalog', label: 'Catalogo', icon: BookOpen },
  {
    key: 'financial-analysis',
    label: 'Panoramica Finanziaria',
    icon: ChartNoAxesCombined,
  },
  { key: 'settings', label: 'Impostazioni', icon: Settings },
];

const titles: Record<View, string> = {
  dashboard: 'Panoramica',
  quotes: 'Preventivi',
  clients: 'Clienti',
  'financial-analysis': 'Panoramica Finanziaria',
  'bank-summary': 'Riepilogo Spese',
  'bank-movements': 'Movimenti',
  'bank-categories': 'Categorie di spesa',
  catalog: 'Catalogo',
  settings: 'Impostazioni',
};

const descriptions: Partial<Record<View, string>> = {
  clients: 'Clienti Fatture in Cloud e sedi correlate',
};

const sections: Record<View, string> = {
  dashboard: 'Preventivazione',
  quotes: 'Preventivazione',
  clients: 'Preventivazione',
  catalog: 'Preventivazione',
  'financial-analysis': 'Analisi finanziaria',
  'bank-summary': 'Analisi finanziaria',
  'bank-movements': 'Analisi finanziaria',
  'bank-categories': 'Analisi finanziaria',
  settings: 'Configurazione',
};

function BrandLogo({ className }: { className: string }) {
  return (
    <span className={`cash-brand ${className}`} role="img" aria-label="Cash">
      <img
        src="assets/logo-light.svg"
        alt=""
        className="size-full dark:hidden"
      />
      <img
        src="assets/logo-dark.svg"
        alt=""
        className="hidden size-full dark:block"
      />
    </span>
  );
}

// Launch overlay: its logo morphs via a view transition into the logo now on screen
// (dashboard hero, otherwise the BrandLogo).
export function LaunchIntro({ ready }: { ready: boolean }) {
  const [shown, setShown] = useState(true);
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const timer = setTimeout(() => setEntered(true), reduced ? 0 : 900);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (!shown || !ready || !entered) return;
    const end = () => window.dispatchEvent(new Event(INTRO_END_EVENT));
    document
      .startViewTransition(() => flushSync(() => setShown(false)))
      .finished.then(end, end);
  }, [shown, ready, entered]);
  if (!shown) return null;
  return (
    <div className="cash-intro" aria-hidden="true">
      <img src="assets/logo-dark.svg" alt="" className="cash-intro-logo" />
    </div>
  );
}

export function GlobalError({ appState }: { appState: AppState }) {
  if (!appState.error) return null;
  if (
    appState.error.source === 'FattureInCloud' &&
    !['EXPORT_UNCERTAIN', 'IO', 'CONFLICT'].includes(appState.error.code)
  )
    return null;
  const needsUpdate = appState.error.code === 'SCHEMA_NEWER';
  const details = appState.error.details?.length ? (
    <ul className="mt-2 list-disc space-y-1 break-words pl-4">
      {appState.error.details.map((detail) => (
        <li key={detail}>{detail}</li>
      ))}
    </ul>
  ) : null;
  return (
    <Alert variant={needsUpdate ? 'default' : 'destructive'}>
      <AlertTitle>{appState.error.message}</AlertTitle>
      <AlertDescription>
        {appState.error.action ? <div>{appState.error.action}</div> : null}
        {needsUpdate ? (
          <div className="mt-4 space-y-4">
            <UpdatesPanel appState={appState} compact archiveBlocked />
            {details ? (
              <details>
                <summary className="cursor-pointer">Dettagli tecnici</summary>
                {details}
              </details>
            ) : null}
          </div>
        ) : (
          details
        )}
      </AlertDescription>
      <AlertAction>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Chiudi messaggio"
          onClick={() => appState.clearError()}
        >
          <X />
        </Button>
      </AlertAction>
    </Alert>
  );
}

export function ArchiveLoading({ appState }: { appState: AppState }) {
  return (
    <main
      className="grid min-h-screen place-items-center bg-background p-8"
      aria-busy="true"
    >
      <Card className="w-full max-w-2xl">
        <CardHeader>
          <BrandLogo className="mb-2 size-16" />
          <CardTitle>Caricamento archivio</CardTitle>
          <CardDescription role="status">
            Apertura dell’ultimo archivio di Cash…
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <GlobalError appState={appState} />
          <div aria-hidden="true" className="space-y-4">
            <Skeleton className="h-6 w-2/3" />
            <Skeleton className="h-4 w-full" />
            <div className="grid grid-cols-3 gap-4">
              {[0, 1, 2].map((index) => (
                <Skeleton key={index} className="h-24" />
              ))}
            </div>
          </div>
        </CardContent>
      </Card>
    </main>
  );
}

export function Onboarding({ appState }: { appState: AppState }) {
  return (
    <main className="grid min-h-screen place-items-center bg-background p-8">
      <Card className="w-full max-w-2xl">
        <CardHeader>
          <BrandLogo className="mb-2 size-16" />
          <Badge className="mb-3">Client desktop locale</Badge>
          <CardTitle className="text-3xl">
            Preventivi con una base verificabile.
          </CardTitle>
          <CardDescription className="text-base">
            Cash mette insieme obiettivo economico, tempo, trasferte e spese. Il
            prezzo finale resta sempre una tua decisione.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <GlobalError appState={appState} />
        </CardContent>
        <CardFooter className="flex-col items-start gap-4">
          <p className="text-sm text-muted-foreground">
            Crea un archivio SQLite su disco locale, fuori da cartelle
            sincronizzate. Apri archivio permette anche di importare un JSON
            storico.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={appState.archiveOperationPending}
              onClick={() => void appState.open()}
            >
              {appState.session?.headerOnly
                ? 'Apri un altro archivio'
                : 'Apri archivio'}
            </Button>
            <Button
              disabled={appState.archiveOperationPending}
              onClick={() => void appState.create()}
            >
              Crea archivio
            </Button>
            <Button
              variant="outline"
              disabled={appState.archiveOperationPending}
              onClick={() => void appState.restoreFromBackup()}
            >
              Ripristina da backup
            </Button>
          </div>
        </CardFooter>
      </Card>
    </main>
  );
}

export function AppShell({
  appState,
  view,
  onView,
  onOpenUpdates,
  onOpenBackup,
  years,
  selectedYear,
  onYearChange,
  children,
}: {
  appState: AppState;
  view: View;
  onView: (view: View) => void;
  onOpenUpdates: () => void;
  onOpenBackup: () => void;
  years: number[];
  selectedYear: number | undefined;
  onYearChange: (year: number) => void;
  children: ReactNode;
}) {
  const contentRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = contentRef.current;
    if (!element) return;
    // Restart only on section changes, without remounting the workspace.
    element.classList.remove('section-enter');
    if (view === 'dashboard') return;
    void element.offsetWidth;
    element.classList.add('section-enter');
  }, [view]);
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
    <SidebarProvider>
      <Sidebar
        collapsible="none"
        className="cash-sidebar sticky top-0 h-svh shrink-0 self-start"
      >
        <SidebarHeader className="gap-4 p-4">
          <div className="flex items-center justify-center">
            <BrandLogo className="size-14 shrink-0" />
          </div>
          <div className="space-y-2">
            <label
              htmlFor="app-year"
              className="text-xs font-medium text-sidebar-foreground/70"
            >
              Anno
            </label>
            <SelectField
              id="app-year"
              className="w-full"
              value={selectedYear ?? ''}
              disabled={!years.length}
              onValueChange={(value) => onYearChange(Number(value))}
              options={[
                ...years.map((year) => ({ value: String(year), label: year })),
              ]}
            />
          </div>
        </SidebarHeader>
        <SidebarContent className="overscroll-contain">
          {[
            {
              label: 'Preventivazione',
              keys: ['dashboard', 'quotes', 'clients', 'catalog'],
            },
            { label: 'Analisi finanziaria', keys: ['financial-analysis'] },
            { label: 'Configurazione', keys: ['settings'] },
          ].map((group) => (
            <SidebarGroup key={group.label}>
              <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu className="gap-1">
                  {entries
                    .filter((entry) => group.keys.includes(entry.key))
                    .map(({ key, label, icon: Icon }) => (
                      <SidebarMenuItem key={key}>
                        <SidebarMenuButton
                          isActive={view === key}
                          aria-current={view === key ? 'page' : undefined}
                          onClick={() => onView(key)}
                        >
                          <Icon aria-hidden="true" />
                          <span>{label}</span>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    ))}
                  {group.label === 'Analisi finanziaria' ? (
                    <SidebarMenuItem>
                      <SidebarMenuButton
                        className={
                          view.startsWith('bank-')
                            ? 'font-semibold [&_svg]:text-primary'
                            : undefined
                        }
                        onClick={() => onView('bank-summary')}
                      >
                        <ChartNoAxesCombined aria-hidden="true" />
                        <span>Spese</span>
                      </SidebarMenuButton>
                      <SidebarMenuSub className="gap-1">
                        {(
                          [
                            { key: 'bank-summary', label: 'Riepilogo' },
                            { key: 'bank-movements', label: 'Movimenti' },
                            { key: 'bank-categories', label: 'Categorie' },
                          ] as const
                        ).map((entry) => (
                          <SidebarMenuSubItem key={entry.key}>
                            <SidebarMenuSubButton
                              render={<button type="button" />}
                              isActive={view === entry.key}
                              aria-current={
                                view === entry.key ? 'page' : undefined
                              }
                              onClick={() => onView(entry.key)}
                            >
                              {entry.label}
                            </SidebarMenuSubButton>
                          </SidebarMenuSubItem>
                        ))}
                      </SidebarMenuSub>
                    </SidebarMenuItem>
                  ) : null}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          ))}
        </SidebarContent>
      </Sidebar>
      <SidebarInset className="min-w-0">
        <header className="sticky top-0 z-20 flex min-h-16 flex-wrap items-center justify-between gap-3 border-b bg-background/95 px-6 py-3 backdrop-blur 2xl:px-8">
          <div className="min-w-0 space-y-0.5">
            <Breadcrumb>
              <BreadcrumbList className="text-xs">
                <BreadcrumbItem>{sections[view]}</BreadcrumbItem>
                {view.startsWith('bank-') ? (
                  <>
                    <BreadcrumbSeparator />
                    <BreadcrumbItem>
                      <BreadcrumbLink
                        render={
                          <button
                            type="button"
                            onClick={() => onView('bank-summary')}
                          />
                        }
                      >
                        Spese
                      </BreadcrumbLink>
                    </BreadcrumbItem>
                  </>
                ) : null}
              </BreadcrumbList>
            </Breadcrumb>
            <h1 className="text-xl font-semibold tracking-tight">
              {titles[view]}
            </h1>
            {descriptions[view] ? (
              <p className="text-sm text-muted-foreground">
                {descriptions[view]}
              </p>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {appState.backup?.error ||
            appState.backup?.warning ||
            appState.backupError ? (
              <Button variant="outline" size="sm" onClick={onOpenBackup}>
                <CircleAlert />
                Backup da verificare
              </Button>
            ) : null}
            <Badge
              variant={statusCritical ? 'destructive' : 'outline'}
              role="status"
              className="gap-1.5"
            >
              <StatusIcon
                className={
                  appState.status === 'Salvataggio'
                    ? 'animate-spin motion-reduce:animate-none'
                    : undefined
                }
              />
              {appState.status}
            </Badge>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label="Azioni archivio"
                  />
                }
              >
                <Archive />
                Archivio <MoreHorizontal />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Archivio</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    disabled={appState.archiveOperationPending}
                    onClick={() => void appState.open()}
                  >
                    Apri archivio
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={
                      appState.status === 'Salvato' ||
                      appState.archiveOperationPending
                    }
                    onClick={() => void appState.save()}
                  >
                    <Save />
                    Salva ora
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={appState.archiveOperationPending}
                    onClick={() => void appState.recovery()}
                  >
                    Copia di recupero
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={
                      appState.archiveOperationPending ||
                      appState.backup?.running
                    }
                    onClick={() => void appState.restoreFromBackup()}
                  >
                    Ripristina da backup
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={
                      appState.archiveOperationPending ||
                      appState.backup?.running
                    }
                    onClick={() => void appState.restoreBackup()}
                  >
                    Ripristina versione precedente
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>
        <Separator />
        <div className="mx-auto flex w-full max-w-[1720px] flex-col gap-4 p-6 2xl:p-8">
          <GlobalError appState={appState} />
          <UpdateNotice onOpenSettings={onOpenUpdates} />
          <div ref={contentRef} className="min-w-0">
            {children}
          </div>
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}

export function DeleteDialog({
  target,
  onOpenChange,
  onConfirm,
}: {
  target: DeleteTarget | null;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog open={Boolean(target)} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {target?.kind === 'item'
              ? 'Confermare definitivamente?'
              : 'Eliminare questo elemento?'}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {target?.kind === 'item'
              ? `La voce “${target.label ?? 'senza nome'}” verrà eliminata definitivamente dal preventivo.`
              : target?.label
                ? `“${target.label}” verrà eliminato dall’archivio.`
                : 'L’operazione aggiornerà l’archivio corrente.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Annulla</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onConfirm}>
            {target?.kind === 'item' ? 'Elimina definitivamente' : 'Elimina'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
