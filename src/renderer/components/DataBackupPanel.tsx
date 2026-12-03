import { DataTable } from '@/components/ui/data-table';
import { useState } from 'react';
import {
  ChevronDown,
  ClipboardCopy,
  Database,
  FileDown,
  FolderOpen,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
} from 'lucide-react';
import {
  isRestorable,
  type BackupConfig,
  type BackupEntry,
  type BackupState,
  type CopyStatus,
} from '../../shared/backup';
import type { ArchiveInspection } from '../../shared/archive';
import type { CashError, Result } from '../../domain/model';
import type { AppState } from '../state';
import { Alert, AlertDescription, AlertTitle } from './ui/alert';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from './ui/card';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from './ui/collapsible';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from './ui/empty';
import { Field, FieldDescription, FieldLabel } from './ui/field';
import { Input } from './ui/input';
import { Progress } from './ui/progress';
import { SelectField } from './ui/selection-field';
import { Skeleton } from './ui/skeleton';
import { Spinner } from './ui/spinner';
import { Switch } from './ui/switch';
import { toast } from './ui/toast';

const phaseLabels = {
  preparing: 'Preparazione',
  snapshot: 'Creazione snapshot',
  verifying: 'Verifica',
  copying: 'Copia',
  completing: 'Completamento',
};
const statusLabels: Record<CopyStatus, string> = {
  ready: 'Disponibile',
  'needs-migration': 'Disponibile, sarà aggiornata al ripristino',
  migratable: 'Disponibile, aggiornamento verificato',
  newer: 'Richiede una versione più recente di Cash',
  unsupported: 'Formato non più supportato',
  unavailable: 'Temporaneamente non disponibile',
  damaged: 'Danneggiata',
  pending: 'Da verificare',
};
const kindLabel = (entry: BackupEntry): string =>
  entry.kind === 'automatic'
    ? 'Automatico'
    : entry.kind === 'manual'
      ? 'Manuale'
      : entry.kind === 'legacy'
        ? 'Copia precedente'
        : entry.reason === 'migration'
          ? 'Sicurezza, prima di un aggiornamento dati'
          : entry.reason === 'restore'
            ? 'Sicurezza, prima di un ripristino'
            : entry.reason === 'quarantine'
              ? 'Archivio messo in quarantena'
              : 'Sicurezza, inizio sessione';
const date = (value?: string | null) =>
  value ? new Date(value).toLocaleString('it-IT') : '—';

/** Impostazioni → Dati e backup: the single place for the user's data. */
export function DataBackupPanel({ appState }: { appState: AppState }) {
  const [pending, setPending] = useState(false);
  const [actionError, setActionError] = useState<CashError | null>(null);
  const backup = appState.backup;
  const config = backup?.config;
  const busy =
    pending || Boolean(backup?.running) || appState.archiveOperationPending;
  const saved = appState.status === 'Salvato';
  const action = async (
    task: () => Promise<
      Result<BackupState | ArchiveInspection | string | void>
    >,
    success?: string,
  ) => {
    if (busy) return;
    setPending(true);
    setActionError(null);
    try {
      const result = await task();
      if (result.ok) {
        if (
          result.value &&
          typeof result.value === 'object' &&
          'running' in result.value
        )
          appState.acceptBackupState(result.value);
        if (success) toast.add({ type: 'success', title: success });
      } else if (result.error.code !== 'CANCELLED') {
        setActionError(result.error);
        // Native state changes already notify operation failures globally.
        if (appState.backup?.error?.message !== result.error.message)
          toast.add({ type: 'error', title: result.error.message });
      }
    } catch (cause) {
      const problem: CashError = {
        code: 'IO',
        source: 'backup',
        message: 'Comunicazione con Cash interrotta.',
        action: 'Aggiorna la cronologia e verifica l’esito prima di riprovare.',
        details: [String(cause)],
      };
      setActionError(problem);
      toast.add({ type: 'error', title: problem.message });
    } finally {
      setPending(false);
    }
  };
  const configure = (
    update: Partial<
      Pick<BackupConfig, 'enabled' | 'intervalHours' | 'retention'>
    >,
  ) => {
    if (config)
      void action(() =>
        window.cash.backup.configure({
          enabled: config.enabled,
          intervalHours: config.intervalHours,
          retention: config.retention,
          ...update,
        }),
      );
  };
  const problems = [
    appState.backupError,
    backup?.error,
    backup?.warning,
    actionError,
  ].filter(
    (problem, index, list) =>
      problem &&
      list.findIndex((other) => other?.message === problem.message) === index,
  );
  if (appState.backupLoading && !backup)
    return (
      <div className="space-y-4" aria-label="Caricamento dati e backup">
        <Skeleton className="h-48 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  return (
    <div className="space-y-4">
      {problems.map((problem) =>
        problem ? (
          <Alert key={problem.message} variant="destructive">
            <AlertTitle>{problem.message}</AlertTitle>
            <AlertDescription>
              <p>
                {problem.action ??
                  'Aggiorna la cronologia oppure verifica e cambia destinazione.'}
              </p>
              {problem.details?.length ? (
                <details>
                  <summary className="cursor-pointer">
                    Dettagli dell’errore
                  </summary>
                  <ul className="mt-2 list-disc break-all pl-4">
                    {problem.details.map((detail, index) => (
                      <li key={index}>{detail}</li>
                    ))}
                  </ul>
                </details>
              ) : null}
              <div className="mt-2 flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => void appState.refreshBackups()}
                >
                  Aggiorna cronologia
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    void action(() => window.cash.backup.selectDirectory())
                  }
                >
                  Cambia destinazione
                </Button>
                {backup?.destinationMissing ? (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      void action(() => window.cash.backup.recreateDirectory())
                    }
                  >
                    Ricrea cartella
                  </Button>
                ) : null}
              </div>
            </AlertDescription>
          </Alert>
        ) : null,
      )}

      <Card>
        <CardHeader>
          <CardTitle>Dati dell’applicazione</CardTitle>
          <CardDescription>
            L’archivio SQLite locale con tutti i dati di Cash.
          </CardDescription>
          <CardAction>
            <Database className="size-5 text-muted-foreground" />
          </CardAction>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <dl className="grid gap-3 sm:grid-cols-2">
            <div className="min-w-0">
              <dt className="text-muted-foreground">File</dt>
              <dd className="break-all">
                {appState.session?.path.split(/[\\/]/).pop() ?? '—'}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Stato</dt>
              <dd>{appState.status}</dd>
            </div>
          </dl>
          <p className="text-muted-foreground">
            Conserva l’archivio attivo su disco locale, fuori da Google Drive,
            OneDrive e condivisioni di rete. Attendi “Salvato” prima di chiudere
            Cash.
          </p>
          <div className="flex flex-wrap gap-2">
            {appState.session && !saved && !appState.session.readOnly ? (
              <Button
                variant="outline"
                disabled={busy || appState.status === 'Salvataggio'}
                onClick={() => void appState.save()}
              >
                <Save />
                Salva ora
              </Button>
            ) : null}
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => void appState.open()}
            >
              Apri altro archivio
            </Button>
            <Button
              variant="outline"
              disabled={busy || !appState.session?.document}
              onClick={() => void appState.recovery()}
            >
              Esporta copia di recupero
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Protezione dei dati</CardTitle>
          <CardDescription>
            Ogni copia viene verificata prima di essere considerata valida.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Badge variant={backup?.error ? 'destructive' : 'outline'}>
            {backup?.running
              ? phaseLabels[backup.phase ?? 'preparing']
              : backup?.error
                ? 'Richiede attenzione'
                : !backup?.latest
                  ? 'Nessun backup valido'
                  : backup.unprotectedChanges
                    ? 'Ultime modifiche non ancora protette'
                    : 'Dati protetti'}
          </Badge>
          {backup?.running ? (
            <div role="status" aria-live="polite" className="space-y-2">
              <div className="flex items-center gap-2">
                <Spinner />
                {phaseLabels[backup.phase ?? 'preparing']}
              </div>
              {backup.phase === 'copying' && backup.totalBytes ? (
                <Progress
                  aria-label="Trasferimento backup"
                  value={(100 * (backup.bytesCopied ?? 0)) / backup.totalBytes}
                />
              ) : null}
            </div>
          ) : null}
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">Ultimo backup valido</dt>
              <dd>{date(backup?.latest?.completedAt)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Prossimo backup</dt>
              <dd>
                {!config?.enabled
                  ? 'Automatico disattivato'
                  : backup?.nextAt
                    ? date(backup.nextAt)
                    : 'In attesa di una nuova modifica salvata'}
              </dd>
            </div>
          </dl>
          {appState.session && !saved ? (
            <p className="text-sm text-muted-foreground">
              Il backup sarà disponibile quando l’archivio risulta Salvato,
              senza conflitti.
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={busy || !saved}
              onClick={() =>
                void action(
                  () => window.cash.backup.run(),
                  'Backup creato e verificato',
                )
              }
            >
              <ShieldCheck />
              Crea backup ora
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => void appState.restoreFromBackup()}
            >
              <RotateCcw />
              Ripristina dati
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Configurazione backup</CardTitle>
          <CardDescription>
            Preferenze di questa postazione. I backup manuali e le copie di
            sicurezza non vengono mai eliminati dalla rotazione.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <Field orientation="horizontal">
            <Switch
              id="backup-enabled"
              checked={config?.enabled ?? true}
              disabled={busy || !config}
              onCheckedChange={(enabled) => configure({ enabled })}
            />
            <FieldLabel htmlFor="backup-enabled">Backup automatico</FieldLabel>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="backup-frequency">Frequenza</FieldLabel>
              <SelectField
                id="backup-frequency"
                disabled={busy || !config?.enabled}
                value={config?.intervalHours ?? 24}
                onValueChange={(value) =>
                  configure({
                    intervalHours: Number(
                      value,
                    ) as BackupConfig['intervalHours'],
                  })
                }
                options={[
                  { value: '6', label: '6 ore' },
                  { value: '12', label: '12 ore' },
                  { value: '24', label: '24 ore' },
                  { value: '168', label: '7 giorni' },
                ]}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="backup-retention">
                Backup automatici conservati
              </FieldLabel>
              <SelectField
                id="backup-retention"
                disabled={busy || !config}
                value={config?.retention ?? 10}
                onValueChange={(value) =>
                  configure({
                    retention: Number(value) as BackupConfig['retention'],
                  })
                }
                options={[5, 10, 20, 30].map((value) => ({
                  value: String(value),
                  label: `${value} copie`,
                }))}
              />
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor="backup-destination">
              Cartella di destinazione
            </FieldLabel>
            <div className="flex flex-wrap gap-2">
              <Input
                id="backup-destination"
                className="min-w-60 flex-1"
                value={config?.destination ?? ''}
                readOnly
              />
              <Button
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void action(() => window.cash.backup.selectDirectory())
                }
              >
                Seleziona cartella
              </Button>
              <Button
                variant="outline"
                disabled={busy || !config}
                onClick={() =>
                  void action(() => window.cash.backup.openFolder())
                }
              >
                <FolderOpen />
                Apri cartella
              </Button>
            </div>
            <FieldDescription>
              Con Google Drive, controlla che la sincronizzazione sia
              completata.
            </FieldDescription>
          </Field>
        </CardContent>
      </Card>

      <Collapsible>
        <Card>
          <CardHeader>
            <CardTitle>Manutenzione e diagnostica</CardTitle>
            <CardDescription>
              Verifiche e informazioni per l’assistenza, senza dati personali.
            </CardDescription>
            <CardAction>
              <CollapsibleTrigger
                render={
                  <Button
                    variant="ghost"
                    size="sm"
                    className="[&[data-panel-open]_svg]:rotate-180"
                  />
                }
              >
                Mostra
                <ChevronDown />
              </CollapsibleTrigger>
            </CardAction>
          </CardHeader>
          <CollapsibleContent>
            <CardContent className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void action(
                    () => window.cash.backup.verifyFile(),
                    'File di backup verificato',
                  )
                }
              >
                Verifica file di backup
              </Button>
              <Button
                variant="outline"
                disabled={pending}
                onClick={() =>
                  void action(
                    () => window.cash.database.copyDiagnostics(),
                    'Informazioni diagnostiche copiate',
                  )
                }
              >
                <ClipboardCopy />
                Copia informazioni diagnostiche
              </Button>
              <Button
                variant="outline"
                disabled={pending}
                onClick={() =>
                  void action(
                    () => window.cash.database.exportDiagnostics(),
                    'Rapporto diagnostico esportato',
                  )
                }
              >
                <FileDown />
                Esporta rapporto diagnostico
              </Button>
            </CardContent>
          </CollapsibleContent>
        </Card>
      </Collapsible>

      <Card>
        <CardHeader>
          <CardTitle>Cronologia e ripristino</CardTitle>
          <CardDescription>
            Backup e copie di sicurezza dell’archivio aperto.
          </CardDescription>
          <CardAction>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void appState.refreshBackups()}
            >
              <RefreshCw />
              Aggiorna cronologia
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent>
          {backup?.entries.length ? (
            <DataTable
              preferencesKey="data-backup-history"
              data={backup.entries}
              getRowKey={(entry) => entry.id}
              emptyMessage="Nessun risultato."
              columns={[
                {
                  id: 'date',
                  header: 'Data e ora',
                  value: (entry) => entry.completedAt,
                  cell: (entry) => date(entry.completedAt),
                },
                {
                  id: 'kind',
                  header: 'Tipo',
                  value: kindLabel,
                  cell: kindLabel,
                },
                {
                  id: 'status',
                  header: 'Disponibilità',
                  value: (entry) => statusLabels[entry.status],
                  cell: (entry) => (
                    <Badge
                      variant={
                        isRestorable(entry)
                          ? 'outline'
                          : entry.status === 'damaged'
                            ? 'destructive'
                            : 'secondary'
                      }
                    >
                      {statusLabels[entry.status]}
                    </Badge>
                  ),
                },
                {
                  id: 'actions',
                  header: 'Azioni',
                  value: () => undefined,
                  sortable: false,
                  configurable: false,
                  cell: (entry) => (
                    <div className="flex flex-wrap gap-1">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy || !isRestorable(entry)}
                        onClick={() =>
                          void appState.restoreFromBackup(entry.id)
                        }
                      >
                        Ripristina
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          void action(
                            () => window.cash.backup.verify(entry.id),
                            'Copia verificata',
                          )
                        }
                      >
                        Verifica
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          void action(() => window.cash.backup.reveal(entry.id))
                        }
                      >
                        Mostra nel filesystem
                      </Button>
                    </div>
                  ),
                },
              ]}
            />
          ) : (
            <Empty>
              <EmptyHeader>
                <EmptyTitle>Nessun backup disponibile</EmptyTitle>
                <EmptyDescription>
                  Crea un backup oppure verifica la destinazione configurata.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
