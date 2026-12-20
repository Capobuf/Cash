import { INTRO_END_EVENT } from '@/components/AsciiHero';
import { AppHeader, type SettingsTrail } from '@/components/AppHeader';
import { AppSidebar, BrandLogo } from '@/components/AppSidebar';
import { SettingsSidebar } from '@/components/settings/SettingsSidebar';
import { settingsLocationKey } from '../settings-navigation';
import { X } from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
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
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { toast } from '@/components/ui/toast';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';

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
            {appState.database?.phase === 'migrating'
              ? 'Aggiornamento dell’archivio alla versione corrente di Cash: non chiudere l’applicazione…'
              : 'Apertura dell’ultimo archivio di Cash…'}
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
              Ripristina dati
            </Button>
            {appState.error ? (
              <Button
                variant="ghost"
                onClick={() =>
                  void window.cash.database.copyDiagnostics().then((result) =>
                    toast.add(
                      result.ok
                        ? {
                            type: 'success',
                            title: 'Informazioni diagnostiche copiate',
                          }
                        : { type: 'error', title: result.error.message },
                    ),
                  )
                }
              >
                Copia informazioni diagnostiche
              </Button>
            ) : null}
          </div>
        </CardFooter>
      </Card>
    </main>
  );
}

// The shadcn cookie is never read back (and file:// keeps none): persist like table preferences.
const SIDEBAR_STORAGE_KEY = 'cash:sidebar-open';

function readSidebarOpen() {
  try {
    return localStorage.getItem(SIDEBAR_STORAGE_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function AppShell({
  appState,
  view,
  onView,
  settings,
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
  /** While Impostazioni is open: its place, and the way back to Cash. */
  settings?: SettingsTrail & { onExit: () => void };
  onOpenUpdates: () => void;
  onOpenBackup: () => void;
  years: number[];
  selectedYear: number | undefined;
  onYearChange: (year: number) => void;
  children: ReactNode;
}) {
  const contentRef = useRef<HTMLDivElement>(null);
  // Read before the first paint: no flash of the wrong sidebar width.
  const [sidebarOpen, setSidebarOpen] = useState(readSidebarOpen);
  const inSettings = view === 'settings' && settings ? settings : undefined;
  const section = inSettings
    ? `settings:${settingsLocationKey(inSettings.location)}`
    : view;
  useEffect(() => {
    const element = contentRef.current;
    if (!element) return;
    // Restart only on section changes, without remounting the workspace.
    element.classList.remove('section-enter');
    if (section === 'dashboard') return;
    void element.offsetWidth;
    element.classList.add('section-enter');
  }, [section]);
  return (
    <SidebarProvider
      open={sidebarOpen}
      onOpenChange={(open) => {
        setSidebarOpen(open);
        try {
          localStorage.setItem(SIDEBAR_STORAGE_KEY, String(open));
        } catch {
          // Only a UI preference: the toggle still works for this session.
        }
      }}
      style={
        {
          '--sidebar-width': '14rem',
          '--sidebar-width-icon': '2.75rem',
        } as CSSProperties
      }
    >
      {inSettings ? (
        <SettingsSidebar
          location={inSettings.location}
          onNavigate={inSettings.onNavigate}
          onExit={inSettings.onExit}
        />
      ) : (
        <AppSidebar view={view} onView={onView} />
      )}
      <SidebarInset className="min-w-0 ring-sidebar-border md:peer-data-[variant=inset]:shadow-none md:peer-data-[variant=inset]:ring-1">
        <AppHeader
          appState={appState}
          view={view}
          settings={inSettings}
          onOpenSettings={() =>
            inSettings
              ? inSettings.onNavigate({ page: 'overview' })
              : onView('settings')
          }
          onOpenBackup={onOpenBackup}
          years={years}
          selectedYear={selectedYear}
          onYearChange={onYearChange}
        />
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
                ? `“${target.label}” verrà eliminato dall’archivio.${target.kind === 'vehicle' ? ' La sua categoria di spesa e i movimenti restano.' : ''}`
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
