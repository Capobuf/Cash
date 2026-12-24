import { DataTable } from '@/components/ui/data-table';
import { useEffect, useState } from 'react';
import {
  ClipboardCopy,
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
import type { SharedState, SharedStatus } from '../../shared/shared-archive';
import type { CashError, Result } from '../../domain/model';
import type { AppState } from '../state';
import {
  SettingsAdvancedSection,
  SettingsPageFrame,
  SettingsPageHeader,
  SettingsRow,
  SettingsRows,
  SettingsSection,
  SettingsStatus,
  type SettingsTone,
} from './settings/SettingsLayout';
import { Alert, AlertDescription, AlertTitle } from './ui/alert';
import { Button } from './ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from './ui/empty';
import { Input } from './ui/input';
import { Progress } from './ui/progress';
import { SelectField } from './ui/selection-field';
import { Skeleton } from './ui/skeleton';
import { Spinner } from './ui/spinner';
import { Switch } from './ui/switch';
import { toast } from './ui/toast';

const frequencies: BackupConfig['intervalHours'][] = [6, 12, 24, 168];
const frequencyLabel = (hours: BackupConfig['intervalHours']) =>
  hours === 168 ? '7 giorni' : `${hours} ore`;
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
      : entry.reason === 'migration'
        ? 'Sicurezza, prima di un aggiornamento dati'
        : entry.reason === 'restore'
          ? 'Sicurezza, prima di un ripristino'
          : entry.reason === 'drive'
            ? 'Sicurezza, versione di Google Drive sostituita'
            : entry.reason === 'quarantine'
              ? 'Archivio messo in quarantena'
              : 'Sicurezza, inizio sessione';
const date = (value?: string | null) =>
  value ? new Date(value).toLocaleString('it-IT') : '—';

type Protection = {
  tone: SettingsTone;
  label: string;
  explanation: string;
};

/** What the user needs to know first: are the changes protected? */
export function protectionState(
  backup: BackupState | null,
  backupError: CashError | null,
): Protection {
  if (!backup)
    return {
      tone: backupError ? 'error' : 'neutral',
      label: 'Stato non disponibile',
      explanation: backupError
        ? 'Non è stato possibile leggere lo stato dei backup.'
        : 'Lo stato dei backup non è ancora stato letto.',
    };
  if (backup.running)
    return {
      tone: 'pending',
      label: phaseLabels[backup.phase ?? 'preparing'],
      explanation: 'Backup in corso: attendi la verifica della copia.',
    };
  if (backup.error)
    return {
      tone: 'error',
      label: 'Richiede attenzione',
      explanation:
        'L’ultima operazione di backup non è riuscita: risolvi il problema indicato.',
    };
  if (!backup.latest)
    return {
      tone: 'warning',
      label: 'Nessun backup valido',
      explanation:
        'Non esiste ancora una copia verificata di questo archivio: crea il primo backup.',
    };
  if (backup.unprotectedChanges)
    return {
      tone: 'warning',
      label: 'Ultime modifiche non ancora protette',
      explanation:
        'Esiste un backup valido, ma le modifiche salvate dopo non sono ancora in nessuna copia.',
    };
  return {
    tone: 'success',
    label: 'Dati protetti',
    explanation:
      'Lo stato salvato dell’archivio è contenuto in una copia verificata.',
  };
}

const sharedLabels: Record<
  SharedStatus,
  { tone: SettingsTone; label: string }
> = {
  off: { tone: 'neutral', label: 'Non attivo' },
  synced: { tone: 'success', label: 'Sincronizzato' },
  syncing: { tone: 'pending', label: 'Sincronizzazione in corso' },
  'in-use': { tone: 'warning', label: 'In uso su un altro computer' },
  'waiting-drive': { tone: 'warning', label: 'In attesa di Google Drive' },
  missing: { tone: 'warning', label: 'Copia non trovata' },
  diverged: { tone: 'error', label: 'Versioni diverse' },
  error: { tone: 'error', label: 'Richiede attenzione' },
};
function sharedExplanation(shared: SharedState): string {
  switch (shared.status) {
    case 'off':
      return 'Per usare lo stesso archivio su più computer, uno alla volta, scegli una cartella sincronizzata da Google Drive per desktop. Il file di lavoro resta su questo computer: su Drive va solo una copia verificata.';
    case 'synced':
      return `Ultima sincronizzazione: ${date(shared.lastSyncAt)}. Cash aggiorna la copia su Google Drive ogni 2 minuti dopo le modifiche e alla chiusura.`;
    case 'syncing':
      return 'Confronto fra questo computer e Google Drive.';
    case 'in-use':
      return `Cash risulta aperto su ${shared.holder?.computer ?? 'un altro computer'} (ultima attività: ${date(shared.holder?.since)}). Le modifiche fatte qui non vengono caricate finché non sincronizzi.`;
    case 'waiting-drive':
      return 'Google Drive non ha ancora scaricato l’ultima versione salvata su un altro computer: attendi la sincronizzazione, poi premi Sincronizza ora.';
    case 'missing':
      return 'Il file Cash.sqlite non è nella cartella condivisa: attendi la sincronizzazione di Google Drive, oppure premi Sincronizza ora per caricare la copia di questo computer.';
    case 'diverged':
      return 'Questo computer e Google Drive hanno versioni diverse: premi Sincronizza ora per scegliere quale tenere. L’altra resta tra le copie di sicurezza.';
    case 'error':
      return `${shared.error?.message ?? 'Sincronizzazione non riuscita.'} ${shared.error?.action ?? 'Premi Sincronizza ora per riprovare.'}`;
  }
}

/** One archive for several computers, through a Google Drive for desktop folder. */
function SharedArchiveSection({ busy }: { busy: boolean }) {
  const [shared, setShared] = useState<SharedState | null>(null);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    let active = true;
    void window.cash.shared.getState().then((result) => {
      if (active && result.ok) setShared(result.value);
    });
    const unsubscribe = window.cash.shared.onState(setShared);
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);
  const run = async (
    task: () => Promise<Result<SharedState>>,
    success?: string,
  ) => {
    if (pending) return;
    setPending(true);
    try {
      const result = await task();
      if (result.ok) {
        setShared(result.value);
        if (success) toast.add({ type: 'success', title: success });
      } else if (result.error.code !== 'CANCELLED')
        toast.add({ type: 'error', title: result.error.message });
    } finally {
      setPending(false);
    }
  };
  const status = shared?.status ?? 'off';
  const disabled = busy || pending || status === 'syncing';
  return (
    <SettingsSection
      title="Archivio condiviso su Google Drive"
      description="Lo stesso archivio su più computer, usato da uno alla volta. All’apertura Cash prende l’ultima versione, mentre lavori aggiorna la copia su Drive e alla chiusura la lascia libera per gli altri computer."
      className="max-w-[56rem]"
    >
      <SettingsRows>
        <SettingsRow
          label="Stato"
          description={shared ? sharedExplanation(shared) : undefined}
        >
          <SettingsStatus tone={sharedLabels[status].tone}>
            {status === 'in-use' && shared?.holder
              ? `In uso su ${shared.holder.computer}`
              : sharedLabels[status].label}
          </SettingsStatus>
          {shared?.folder ? (
            <Button
              variant="outline"
              size="sm"
              disabled={disabled}
              onClick={() => void run(() => window.cash.shared.sync())}
            >
              <RefreshCw />
              Sincronizza ora
            </Button>
          ) : null}
        </SettingsRow>
        <SettingsRow
          label="Cartella condivisa"
          htmlFor="shared-folder"
          description="Una cartella di Google Drive per desktop, la stessa su ogni computer, diversa da quella dei backup."
        >
          <Input
            id="shared-folder"
            className="w-full min-w-48 @xl:w-64"
            value={shared?.folder ?? ''}
            placeholder="Non configurata"
            readOnly
          />
          <Button
            variant="outline"
            disabled={disabled}
            onClick={() => void run(() => window.cash.shared.selectFolder())}
          >
            Scegli cartella
          </Button>
          {shared?.folder ? (
            <Button
              variant="ghost"
              disabled={disabled}
              onClick={() =>
                void run(
                  () => window.cash.shared.disable(),
                  'Archivio condiviso disattivato',
                )
              }
            >
              Disattiva
            </Button>
          ) : null}
        </SettingsRow>
      </SettingsRows>
      {shared?.strays.length ? (
        <Alert variant="destructive">
          <AlertTitle>Altre copie nella cartella condivisa</AlertTitle>
          <AlertDescription>
            Google Drive ha creato {shared.strays.join(', ')}, di solito dopo
            modifiche quasi contemporanee da due computer. Cash usa solo
            Cash.sqlite: controlla queste copie con Verifica file di backup, poi
            eliminale.
          </AlertDescription>
        </Alert>
      ) : null}
    </SettingsSection>
  );
}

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
  const header = (
    <SettingsPageHeader
      title="Dati e backup"
      description="Dove sono i tuoi dati, se le modifiche sono protette e come ritrovare le copie."
    />
  );
  if (appState.backupLoading && !backup)
    return (
      <SettingsPageFrame width="wide">
        {header}
        <div
          className="space-y-4"
          aria-label="Caricamento dati e backup"
          aria-busy="true"
        >
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      </SettingsPageFrame>
    );
  const protection = protectionState(backup, appState.backupError);
  const restorable = backup?.entries.filter(isRestorable).length ?? 0;
  return (
    <SettingsPageFrame width="wide">
      {header}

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

      <section
        aria-labelledby="data-protection-title"
        className="flex max-w-[56rem] flex-col gap-5 rounded-xl bg-card p-5 shadow-sm ring-1 ring-border"
      >
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="min-w-0 flex-1 space-y-2">
            <h2 id="data-protection-title" className="text-base font-semibold">
              Protezione dei dati
            </h2>
            <SettingsStatus tone={protection.tone}>
              {protection.label}
            </SettingsStatus>
            <p className="text-sm text-muted-foreground">
              {protection.explanation}
            </p>
          </div>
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
        </div>
        {backup?.running ? (
          <div role="status" aria-live="polite" className="space-y-2 text-sm">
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
        <dl className="grid gap-4 border-t pt-4 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-muted-foreground">Ultimo backup valido</dt>
            <dd className="font-medium">
              {backup?.latest ? date(backup.latest.completedAt) : 'Nessuno'}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Prossimo backup</dt>
            <dd className="font-medium">
              {!config
                ? 'Non disponibile'
                : !config.enabled
                  ? 'Automatico disattivato'
                  : backup?.nextAt
                    ? date(backup.nextAt)
                    : 'In attesa di una nuova modifica salvata'}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Backup automatico</dt>
            <dd className="font-medium">
              {!config
                ? 'Non disponibile'
                : config.enabled
                  ? `Attivo, ogni ${frequencyLabel(config.intervalHours)}`
                  : 'Disattivato'}
            </dd>
          </div>
        </dl>
        {appState.session && !saved ? (
          <p className="text-sm text-muted-foreground">
            Il backup sarà disponibile quando l’archivio risulta Salvato, senza
            conflitti.
          </p>
        ) : null}
      </section>

      <SettingsSection
        title="Backup automatico"
        description="Preferenze di questa postazione. I backup manuali e le copie di sicurezza non vengono mai eliminati dalla rotazione."
        className="max-w-[56rem]"
      >
        <SettingsRows>
          <SettingsRow
            label="Backup automatico"
            htmlFor="backup-enabled"
            description="Crea una copia verificata dopo le modifiche salvate."
          >
            <Switch
              id="backup-enabled"
              checked={config?.enabled ?? true}
              disabled={busy || !config}
              onCheckedChange={(enabled) => configure({ enabled })}
            />
          </SettingsRow>
          <SettingsRow
            label="Frequenza"
            htmlFor="backup-frequency"
            description="Intervallo minimo tra due backup automatici."
          >
            <SelectField
              id="backup-frequency"
              className="w-36"
              disabled={busy || !config?.enabled}
              value={config?.intervalHours ?? 24}
              onValueChange={(value) =>
                configure({
                  intervalHours: Number(value) as BackupConfig['intervalHours'],
                })
              }
              options={frequencies.map((hours) => ({
                value: String(hours),
                label: frequencyLabel(hours),
              }))}
            />
          </SettingsRow>
          <SettingsRow
            label="Backup automatici conservati"
            htmlFor="backup-retention"
            description="Oltre questo numero, i backup automatici più vecchi vengono eliminati."
          >
            <SelectField
              id="backup-retention"
              className="w-36"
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
          </SettingsRow>
          <SettingsRow
            label="Cartella di destinazione"
            htmlFor="backup-destination"
            description="Con Google Drive o OneDrive, controlla che la sincronizzazione sia completata: Cash verifica solo la copia locale."
          >
            <Input
              id="backup-destination"
              className="w-full min-w-48 @xl:w-64"
              value={config?.destination ?? ''}
              placeholder="Non disponibile"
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
              onClick={() => void action(() => window.cash.backup.openFolder())}
            >
              <FolderOpen />
              Apri cartella
            </Button>
          </SettingsRow>
        </SettingsRows>
      </SettingsSection>

      <SettingsSection
        title="Cronologia e ripristino"
        description={
          backup?.entries.length
            ? `Backup e copie di sicurezza dell’archivio aperto: ${restorable} ${restorable === 1 ? 'ripristinabile' : 'ripristinabili'} su ${backup.entries.length}.`
            : 'Backup e copie di sicurezza dell’archivio aperto.'
        }
        actions={
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => void appState.refreshBackups()}
          >
            <RefreshCw />
            Aggiorna cronologia
          </Button>
        }
      >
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
                  <SettingsStatus
                    tone={
                      isRestorable(entry)
                        ? 'success'
                        : entry.status === 'damaged'
                          ? 'error'
                          : entry.status === 'pending'
                            ? 'neutral'
                            : 'warning'
                    }
                  >
                    {statusLabels[entry.status]}
                  </SettingsStatus>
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
                      onClick={() => void appState.restoreFromBackup(entry.id)}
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
          <Empty className="border border-dashed">
            <EmptyHeader>
              <EmptyTitle>Nessun backup disponibile</EmptyTitle>
              <EmptyDescription>
                Crea un backup oppure verifica la destinazione configurata.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </SettingsSection>

      <SharedArchiveSection busy={busy} />

      <SettingsSection
        title="Archivio dei dati"
        description="L’archivio SQLite locale con tutti i dati di Cash. Conservalo su disco locale, fuori da Google Drive, OneDrive e condivisioni di rete, e attendi “Salvato” prima di chiudere Cash."
        className="max-w-[56rem]"
      >
        <SettingsRows>
          <SettingsRow label="File">
            <span className="text-sm break-all">
              {appState.session?.path.split(/[\\/]/).pop() ?? 'Nessun archivio'}
            </span>
          </SettingsRow>
          <SettingsRow label="Stato del salvataggio">
            <span className="text-sm">{appState.status}</span>
            {appState.session && !saved && !appState.session.readOnly ? (
              <Button
                variant="outline"
                size="sm"
                disabled={busy || appState.status === 'Salvataggio'}
                onClick={() => void appState.save()}
              >
                <Save />
                Salva ora
              </Button>
            ) : null}
          </SettingsRow>
          <SettingsRow
            label="Altre operazioni"
            description="Apri un altro archivio oppure esporta una copia di recupero dello stato attuale."
          >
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
          </SettingsRow>
        </SettingsRows>
      </SettingsSection>

      <SettingsAdvancedSection
        title="Manutenzione e diagnostica"
        description="Verifiche e informazioni per l’assistenza, senza dati personali."
      >
        <div className="flex flex-wrap gap-2">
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
        </div>
      </SettingsAdvancedSection>
    </SettingsPageFrame>
  );
}
