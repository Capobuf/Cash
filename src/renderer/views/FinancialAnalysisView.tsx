import { useId, useMemo } from 'react';
import { RefreshCw } from 'lucide-react';
import { cn } from 'cn';
import { calculateFinancialOverview } from '../../domain/financial-overview';
import type { CashDocument } from '../../domain/model';
import type { AppState } from '../state';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from '@/components/ui/empty';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { FinancialOverviewDashboard } from '@/components/FinancialOverviewDashboard';

export function FinancialAnalysisView({
  doc,
  appState,
  hasToken,
  year,
}: {
  doc: CashDocument;
  appState: AppState;
  hasToken: boolean;
  year: number | undefined;
}) {
  const statusId = useId();
  const snapshot = doc.financialSnapshot;
  const now = new Date();
  const currentYear = now.getFullYear();
  const today = `${currentYear}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const overview = useMemo(
    () =>
      year !== undefined
        ? calculateFinancialOverview(doc, year, today)
        : undefined,
    [doc, year, today],
  );
  const analysis = overview?.analysis;
  const fic = doc.settings.fic;
  const unavailable = !fic.enabled
    ? 'Fatture in Cloud disattivato. I dati già acquisiti restano consultabili offline.'
    : !hasToken
      ? 'Questa postazione richiede configurazione: aggiungi il token in Impostazioni → Integrazioni.'
      : !fic.company
        ? 'Configura l’azienda Fatture in Cloud nelle Impostazioni.'
        : undefined;
  const canSync =
    !unavailable &&
    !appState.session?.readOnly &&
    appState.status !== 'Conflitto esterno';
  const mismatch =
    snapshot && fic.company && snapshot.company.id !== fic.company.id;
  const company =
    fic.company?.name ?? snapshot?.company.name ?? 'Nessuna azienda collegata';
  // Success and failure are also notified as toasts by AppState.
  const status = appState.financialSyncing
    ? { tone: 'bg-chart-4 animate-pulse', label: 'Sincronizzazione in corso' }
    : appState.financialSyncError
      ? {
          tone: 'bg-destructive',
          label:
            'Ultimo aggiornamento non riuscito: restano consultabili i dati precedenti',
        }
      : unavailable
        ? { tone: 'bg-muted-foreground', label: unavailable }
        : snapshot
          ? { tone: 'bg-primary', label: 'Fatture in Cloud collegato' }
          : {
              tone: 'bg-muted-foreground',
              label: 'Nessuna sincronizzazione eseguita',
            };

  const title = (
    <Tooltip>
      <TooltipTrigger
        aria-describedby={statusId}
        className="flex min-w-0 items-center gap-2.5 rounded-sm text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
      >
        <span
          role="img"
          aria-label={status.label}
          className={cn('size-2.5 shrink-0 rounded-full', status.tone)}
        />
        <span className="truncate text-lg font-semibold tracking-tight">
          {company}
        </span>
      </TooltipTrigger>
      <TooltipContent id={statusId} role="tooltip" className="block">
        <p>{status.label}</p>
        <p>
          {snapshot
            ? `Ultima sincronizzazione riuscita: ${new Date(snapshot.acquiredAt).toLocaleString('it-IT')}`
            : 'Nessun dato sincronizzato.'}
        </p>
        <p>I dati si aggiornano solo con Sincronizza FIC.</p>
      </TooltipContent>
    </Tooltip>
  );
  const actions = (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            disabled={!canSync || appState.financialSyncing}
            onClick={() => void appState.syncFinancialData()}
          />
        }
      >
        <RefreshCw
          aria-hidden="true"
          className={appState.financialSyncing ? 'animate-spin' : undefined}
        />
        {appState.financialSyncing ? 'Sincronizzazione…' : 'Sincronizza FIC'}
      </TooltipTrigger>
      <TooltipContent>
        Scarica fatture e pagamenti da Fatture in Cloud
      </TooltipContent>
    </Tooltip>
  );
  return (
    <div className="min-w-0 space-y-4">
      {overview ? null : (
        <header className="flex flex-wrap items-center justify-between gap-3">
          {title}
          {actions}
        </header>
      )}
      {mismatch ? (
        <Alert>
          <AlertTitle>Azienda diversa dai dati sincronizzati</AlertTitle>
          <AlertDescription>
            Stai consultando {snapshot.company.name}. Il collegamento attuale è
            con {fic.company?.name}. Una sincronizzazione riuscita sostituirà
            integralmente questi dati con quelli dell’azienda configurata.
          </AlertDescription>
        </Alert>
      ) : null}
      {overview ? (
        <FinancialOverviewDashboard
          overview={overview}
          snapshot={snapshot}
          today={today}
          title={title}
          actions={actions}
          correctionDisabled={
            appState.session?.readOnly ||
            appState.status === 'Conflitto esterno'
          }
          onFiscalCorrection={(total) =>
            appState.mutate((document) => {
              const entries = (document.fiscalPaymentOverrides ?? []).filter(
                (entry) => entry.year !== overview.year,
              );
              if (total !== undefined)
                entries.push({ year: overview.year, total });
              if (entries.length) document.fiscalPaymentOverrides = entries;
              else delete document.fiscalPaymentOverrides;
            })
          }
        />
      ) : (
        <Alert>
          <AlertDescription>
            Nessun anno disponibile. Aggiungi un profilo annuale, un movimento
            bancario o sincronizza Fatture in Cloud.
          </AlertDescription>
        </Alert>
      )}
      {!snapshot && appState.financialSyncing ? (
        <div aria-busy="true" className="space-y-3 rounded-lg border p-6">
          <p role="status" className="text-sm text-muted-foreground">
            Prima sincronizzazione con Fatture in Cloud…
          </p>
          <div aria-hidden="true" className="space-y-3">
            <Skeleton className="h-6 w-48" />
            {[0, 1, 2].map((index) => (
              <Skeleton key={index} className="h-8 w-full" />
            ))}
          </div>
        </div>
      ) : !snapshot ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>Nessun dato Fatture in Cloud sincronizzato</EmptyTitle>
            <EmptyDescription>
              {canSync
                ? 'Usa Sincronizza FIC per acquisire fatture e pagamenti registrati.'
                : (unavailable ??
                  'Configura Fatture in Cloud per acquisire i dati.')}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}
      {snapshot && !analysis ? (
        <Alert>
          <AlertDescription>
            I dati sincronizzati non contengono documenti o pagamenti con un
            anno disponibile e non sono presenti profili annuali.
          </AlertDescription>
        </Alert>
      ) : null}
      <p className="text-xs text-muted-foreground">
        Cash utilizza dati amministrativi provenienti da Fatture in Cloud per
        analisi e pianificazione. I documenti si gestiscono in Fatture in Cloud;
        Cash non è un software contabile e non sostituisce il commercialista.
      </p>
    </div>
  );
}
