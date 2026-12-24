import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  powerMonitor,
  shell,
} from 'electron';
import windowStateKeeper from 'electron-window-state';
import { DatabaseManager, type RestorePreview } from './database-manager';
import {
  configureDiagnostics,
  databaseError,
  diagnosticReport,
} from './diagnostics';
import { readBankStatement } from './bank-expense-import';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { release } from 'node:os';
import { dirname, isAbsolute, join, relative } from 'node:path';
import {
  createEmptyDocument,
  err,
  ok,
  type CashDocument,
  type CashError,
  type Coordinates,
  type Fuel,
  type Result,
} from '../domain/model';
import { archiveStorage, closeAllArchives } from './persistence';
import type { ConcurrencyToken } from '../shared/archive';
import { runSqliteSmoke } from './sqlite-smoke';
import {
  deleteFicToken,
  hasFicToken,
  hasOrsApiKey,
  requireFicToken,
  requireOrsApiKey,
  setFicToken,
  setOrsApiKey,
} from './credentials';
import { latestFuelPrice } from './integrations/mimit';
import {
  exportQuote,
  createClient,
  getFicQuota,
  onFicQuota,
  getClientDetails,
  getExportClient,
  listCompanies,
  listConsultingProducts,
  searchClients,
  searchProducts,
  type VerifiedProduct,
  syncFinancialData,
  verifyActivation,
  verifyProduct,
  verifyPermissions,
} from './integrations/fatture-in-cloud';
import { IPC } from '../shared/ipc';
import type { FicCreateClientInput } from '../shared/fic';
import {
  checkCashUpdates,
  downloadCashUpdate,
  getCashUpdateStatus,
  initializeCashUpdates,
  installCashUpdate,
  openCashReleases,
} from './updates';
import { FIC_SCOPES, requireActiveFic } from '../domain/integration';
import {
  commitFicActivation,
  removeFicLinkAtomically,
  type FicLinkServices,
} from './fic-link';
import { readPreferences, setFicClientId } from './preferences';
import { sharedProblem, type SharedOutcome } from './shared-archive';
import {
  calculateRoute,
  reverseCoordinates,
  searchAddress,
  verifyConnection,
} from './integrations/openrouteservice';

const {
  create: createArchive,
  open: openArchive,
  inspect: inspectArchive,
  recovery: saveRecoveryCopy,
} = archiveStorage;

let window: BrowserWindow | null = null;
onFicQuota((observation) => {
  if (window && !window.isDestroyed())
    window.webContents.send(IPC.ficQuotaChanged, observation);
});
let closingApproved = false;
let closePromptOpen = false;
let backupClosePromptOpen = false;
let shuttingDown = false;
let sharedClosePending = false;
let sharedReleased = false;
let sharedFlowActive = false;
const smokeArgument = process.argv.find((argument) =>
  argument.startsWith('--cash-storage-smoke='),
);
if (smokeArgument)
  app.setPath('userData', smokeArgument.slice('--cash-storage-smoke='.length));
function send(channel: string, payload: unknown): void {
  if (window && !window.isDestroyed())
    window.webContents.send(channel, payload);
}
const db = new DatabaseManager({
  userData: app.getPath('userData'),
  defaultBackupDestination: process.env.LOCALAPPDATA
    ? join(process.env.LOCALAPPDATA, 'Cash', 'Backups')
    : '',
  closing: () =>
    backupClosePromptOpen ||
    closePromptOpen ||
    shuttingDown ||
    sharedClosePending,
  changed: (state) => send(IPC.databaseChanged, state),
  backupChanged: (state) => send(IPC.backupChanged, state),
  sharedChanged: (state) => send(IPC.sharedChanged, state),
  reloaded: (session) => send(IPC.appArchiveReloaded, session),
});
const hasSingleInstanceLock = smokeArgument
  ? true
  : app.requestSingleInstanceLock();

if (process.platform === 'win32') app.setAppUserModelId('it.cash.desktop');

function selectedPathValid(path: string): boolean {
  return db.current?.path === path;
}
function activeFicCompany(companyId: string): boolean {
  return db.current?.document
    ? requireActiveFic(db.current.document.settings, companyId).ok
    : false;
}
async function readFicToken(): Promise<Result<string>> {
  const result = await requireFicToken();
  return result.ok
    ? result
    : err({ ...result.error, source: 'FattureInCloud' });
}
const ficLinkServices: FicLinkServices = {
  verify: verifyActivation,
  hasToken: hasFicToken,
  readToken: readFicToken,
  writeToken: setFicToken,
  deleteToken: deleteFicToken,
  save: (path, document, token) => db.save(path, document, token),
};
async function observedOrs<T>(
  operation: string,
  task: Promise<Result<T>>,
): Promise<Result<T>> {
  const started = Date.now();
  const result = await task;
  if (!result.ok)
    console.warn('[OpenRouteService] request failed', {
      operation,
      code: result.error.code,
      milliseconds: Date.now() - started,
      diagnostic: result.error.details?.[0],
    });
  return result;
}
async function selectOpen() {
  const busy = db.conflict('open');
  if (busy) return err(busy);
  const choice = await dialog.showOpenDialog({
    title: 'Apri archivio Cash',
    properties: ['openFile'],
    filters: [{ name: 'Archivio Cash', extensions: ['sqlite'] }],
  });
  if (choice.canceled || !choice.filePaths[0])
    return err({ code: 'CANCELLED', message: 'Apertura annullata.' });
  const managed = await managedLocation(choice.filePaths[0]);
  if (managed) return err(managed);
  return openExisting(choice.filePaths[0]);
}
/** Copies Cash manages (backups, the shared copy) never become the working archive. */
async function managedLocation(path: string): Promise<CashError | null> {
  const preferences = await readPreferences();
  if (!preferences.ok) return preferences.error;
  const inside = (folder?: string) => {
    if (!folder) return false;
    const rest = relative(folder, path);
    return Boolean(rest) && !rest.startsWith('..') && !isAbsolute(rest);
  };
  return inside(preferences.value.backup?.destination) ||
    inside(preferences.value.shared?.folder)
    ? {
        code: 'VALIDATION',
        source: 'archive',
        message:
          'Questo file è nella cartella dei backup o dell’archivio condiviso su Google Drive: non può diventare l’archivio di lavoro.',
        action:
          'Per usarne il contenuto scegli Ripristina dati; per il nuovo archivio scegli una cartella locale.',
      }
    : null;
}

const date = (value: string) => new Date(value).toLocaleString('it-IT');
function ask(options: Electron.MessageBoxOptions) {
  return window && !window.isDestroyed()
    ? dialog.showMessageBox(window, options)
    : dialog.showMessageBox(options);
}
async function askWait(
  outcome: SharedOutcome,
): Promise<'retry' | 'force' | 'upload' | 'cancel'> {
  const { decision, note } = outcome;
  if (decision.action !== 'wait') return 'cancel';
  const missing = decision.reason === 'missing';
  const canUpload =
    missing && Boolean(db.current?.document && !db.current.readOnly);
  const answers: Array<'retry' | 'force' | 'upload' | 'cancel'> = missing
    ? canUpload
      ? ['retry', 'upload', 'cancel']
      : ['retry', 'cancel']
    : ['retry', 'force', 'cancel'];
  const labels = {
    retry: 'Riprova',
    force: 'Continua comunque',
    upload: 'Carica la copia di questo computer',
    cancel: 'Annulla',
  };
  const choice = await ask({
    type: 'warning',
    title: 'Archivio condiviso su Google Drive',
    message: sharedProblem(outcome).message,
    detail:
      decision.reason === 'in-use'
        ? 'Se su quel computer hai già chiuso Cash, Google Drive potrebbe non aver ancora sincronizzato: attendi qualche istante e riprova.\n\nScegli “Continua comunque” solo se Cash è chiuso sull’altro computer, per esempio perché si è bloccato: se lavorano entrambi, dovrai scegliere quale versione tenere.'
        : decision.reason === 'syncing'
          ? `L’ultima versione è stata salvata su ${note?.computer ?? 'un altro computer'}${note ? ` il ${date(note.at)}` : ''}. Attendi che Google Drive per desktop completi la sincronizzazione, poi riprova.`
          : 'Il file Cash.sqlite non è nella cartella condivisa: Google Drive per desktop potrebbe non averlo ancora scaricato. Attendi la sincronizzazione, poi riprova.',
    buttons: answers.map((answer) => labels[answer]),
    defaultId: 0,
    cancelId: answers.length - 1,
  });
  return answers[choice.response] ?? 'cancel';
}
async function askKeep(
  outcome: SharedOutcome,
): Promise<'drive' | 'local' | null> {
  const local = db.current?.document?.updatedAt;
  const choice = await ask({
    type: 'question',
    title: 'Versioni diverse',
    message: sharedProblem(outcome).message,
    detail: `Google Drive: salvata${outcome.note ? ` da ${outcome.note.computer}` : ''}${outcome.sharedUpdatedAt ? ` il ${date(outcome.sharedUpdatedAt)}` : ''}.\nQuesto computer: ${local ? `salvata il ${date(local)}` : 'nessun archivio'}.\n\nScegli quale tenere. L’altra non viene persa: resta tra le copie di sicurezza in Impostazioni → Dati e backup.`,
    buttons: [
      'Tieni la versione di Google Drive',
      'Tieni la versione di questo computer',
      'Decidi dopo',
    ],
    defaultId: 2,
    cancelId: 2,
  });
  return choice.response === 0
    ? 'drive'
    : choice.response === 1
      ? 'local'
      : null;
}
/** Synchronizes with Google Drive and asks the user whatever needs a choice. */
async function sharedFlow(): Promise<void> {
  if (sharedFlowActive) return;
  sharedFlowActive = true;
  try {
    let ignoreNote = false;
    for (;;) {
      const result = await db.shared.sync({ ignoreNote });
      if (!result.ok) {
        const choice = await ask({
          type: 'error',
          title: 'Archivio condiviso su Google Drive',
          message: result.error.message,
          detail: `${result.error.action ?? ''}\n\nFinché non sincronizzi, Cash usa l’archivio di questo computer.`,
          buttons: ['Riprova', 'Continua senza sincronizzare'],
          defaultId: 0,
          cancelId: 1,
        });
        if (choice.response === 0) continue;
        return;
      }
      const { decision } = result.value;
      if (decision.action === 'choose') {
        const keep = await askKeep(result.value);
        if (keep) await db.shared.resolve(keep);
        return;
      }
      if (decision.action !== 'wait') return;
      const answer = await askWait(result.value);
      if (answer === 'upload') {
        await db.shared.resolve('local');
        return;
      }
      if (answer === 'cancel') return;
      ignoreNote ||= answer === 'force';
    }
  } finally {
    sharedFlowActive = false;
  }
}
/** Every few minutes: publishes saved changes while this computer holds the archive. */
async function sharedTick(): Promise<void> {
  if (!db.shared.held || db.operation || sharedFlowActive || shuttingDown)
    return;
  const result = await db.shared.sync();
  // Another computer took over, or the copies diverged: the hold is gone, ask once.
  if (
    result.ok &&
    !db.shared.held &&
    (result.value.decision.action === 'wait' ||
      result.value.decision.action === 'choose')
  )
    await sharedFlow();
}
function openExisting(path: string) {
  return db.exclusive('open', async () => {
    const result = await db.openArchive(path);
    return result.ok ? db.remember(result.value) : result;
  });
}

/** Suggests the folder of the open archive's backups, else the backup root. */
async function chooseRestoreFile() {
  const preferences = await readPreferences();
  if (!preferences.ok) return preferences;
  const { backup, backupLast } = preferences.value;
  const documentId = db.current?.token.documentId ?? backupLast?.documentId;
  const archiveFolder =
    backup && documentId
      ? join(
          backup.destination,
          'Cash-Backups',
          backup.installationId,
          documentId,
        )
      : undefined;
  const choice = await dialog.showOpenDialog({
    title: 'Ripristina da backup',
    defaultPath:
      archiveFolder && existsSync(archiveFolder)
        ? archiveFolder
        : (backup?.destination ??
          (backupLast ? dirname(backupLast.path) : undefined)),
    properties: ['openFile'],
    filters: [{ name: 'Backup Cash SQLite', extensions: ['sqlite'] }],
  });
  return choice.canceled || !choice.filePaths[0]
    ? err({ code: 'CANCELLED', message: 'Ripristino annullato.' })
    : ok(choice.filePaths[0]);
}
async function confirmRestore({
  inspection,
  destination,
  replacesCurrent,
}: RestorePreview): Promise<boolean> {
  const choice = await dialog.showMessageBox({
    type: 'question',
    title: 'Ripristina dati',
    message: `Ripristinare i dati salvati il ${new Date(inspection.header.updatedAt).toLocaleString('it-IT')}?`,
    detail: `${
      replacesCurrent
        ? 'I dati attuali saranno sostituiti: prima Cash ne conserva una copia di sicurezza.'
        : 'Se l’archivio esistente non si apre, Cash lo sposta in quarantena senza eliminarlo.'
    }\n\nArchivio:\n${destination}\n\nLe credenziali Fatture in Cloud e OpenRouteService e le preferenze della postazione restano invariate.`,
    buttons: ['Annulla', 'Ripristina'],
    defaultId: 0,
    cancelId: 0,
  });
  return choice.response === 1;
}

/** Support report: versions, states and recent events, without data or paths. */
async function diagnostics(): Promise<string> {
  const backup = await db.backups.refresh();
  const count = (key: 'kind' | 'status') =>
    backup.ok
      ? backup.value.entries.reduce<Record<string, number>>(
          (counts, entry) => ({
            ...counts,
            [entry[key]]: (counts[entry[key]] ?? 0) + 1,
          }),
          {},
        )
      : {};
  const { phase, operation, error } = db.state;
  return diagnosticReport({
    'Versione Cash': app.getVersion(),
    Electron: process.versions.electron,
    Sistema: `${process.platform} ${release()} ${process.arch}`,
    'Stato archivio': operation ? `${phase} (${operation})` : phase,
    'Errore archivio': error ?? 'nessuno',
    'Versione storage': db.current?.storageVersion ?? 'n/d',
    'Versione schema': db.current?.document?.schemaVersion ?? 'n/d',
    'Modifiche non salvate': db.dirty,
    Backup: backup.ok
      ? {
          enabled: backup.value.config?.enabled,
          intervalHours: backup.value.config?.intervalHours,
          retention: backup.value.config?.retention,
          destinationMissing: backup.value.destinationMissing,
          unprotectedChanges: backup.value.unprotectedChanges,
          error: backup.value.error,
          warning: backup.value.warning,
        }
      : backup.error,
    'Copie per tipo': count('kind'),
    'Copie per stato': count('status'),
  });
}

function registerHandlers(): void {
  ipcMain.handle(IPC.backupState, () => db.backups.refresh());
  ipcMain.handle(IPC.backupConfigure, (_event, input) =>
    db.backups.configure(input),
  );
  ipcMain.handle(IPC.backupRun, () => db.backups.run());
  ipcMain.handle(IPC.backupVerify, (_event, id: string) =>
    db.backups.verify(id),
  );
  ipcMain.handle(IPC.databaseState, () => ok(db.state));
  ipcMain.handle(IPC.sharedState, () => db.shared.refresh());
  ipcMain.handle(IPC.sharedSelectFolder, async () => {
    const choice = await dialog.showOpenDialog({
      title: 'Cartella di Google Drive per l’archivio condiviso',
      properties: ['openDirectory'],
    });
    if (choice.canceled || !choice.filePaths[0])
      return err({ code: 'CANCELLED', message: 'Selezione annullata.' });
    const selected = await db.shared.selectFolder(choice.filePaths[0]);
    if (!selected.ok) return selected;
    await sharedFlow();
    return ok(db.shared.snapshot);
  });
  ipcMain.handle(IPC.sharedSync, async () => {
    await sharedFlow();
    return ok(db.shared.snapshot);
  });
  ipcMain.handle(IPC.sharedDisable, () => db.shared.disable());
  ipcMain.handle(IPC.diagnosticsCopy, async () => {
    clipboard.writeText(await diagnostics());
    return ok(undefined);
  });
  ipcMain.handle(IPC.diagnosticsExport, async () => {
    const choice = await dialog.showSaveDialog({
      title: 'Esporta rapporto diagnostico',
      defaultPath: `Cash-diagnostica-${new Date().toISOString().slice(0, 10)}.txt`,
      filters: [{ name: 'Testo', extensions: ['txt'] }],
    });
    if (choice.canceled || !choice.filePath)
      return err({ code: 'CANCELLED', message: 'Esportazione annullata.' });
    try {
      await writeFile(choice.filePath, await diagnostics(), 'utf8');
      return ok(choice.filePath);
    } catch (cause) {
      return err(
        databaseError(
          cause,
          'IO',
          'Esportazione del rapporto non riuscita.',
          'archive',
        ),
      );
    }
  });
  ipcMain.handle(IPC.backupVerifyFile, () =>
    db.exclusive('verify', async () => {
      let staged: string | undefined;
      try {
        const choice = await dialog.showOpenDialog({
          title: 'Verifica file backup Cash',
          properties: ['openFile'],
          filters: [{ name: 'Backup Cash SQLite', extensions: ['sqlite'] }],
        });
        if (choice.canceled || !choice.filePaths[0])
          return err({ code: 'CANCELLED', message: 'Verifica annullata.' });
        const verified = await db.backups.stageRestore(choice.filePaths[0]);
        if (!verified.ok) return verified;
        staged = verified.value.path;
        return ok(verified.value.inspection);
      } catch (cause) {
        return err(
          databaseError(
            cause,
            'IO',
            'Verifica del file non riuscita.',
            'backup',
          ),
        );
      } finally {
        if (staged) await db.backups.releaseRestore(staged);
      }
    }),
  );
  ipcMain.handle(IPC.backupRecreateDirectory, () =>
    db.backups.recreateDirectory(),
  );
  ipcMain.handle(IPC.backupSelectDirectory, async () => {
    const choice = await dialog.showOpenDialog({
      title: 'Cartella dei backup Cash',
      properties: ['openDirectory'],
    });
    if (choice.canceled || !choice.filePaths[0])
      return err({ code: 'CANCELLED', message: 'Selezione annullata.' });
    return db.backups.selectDirectory(choice.filePaths[0]);
  });
  ipcMain.handle(IPC.backupOpenFolder, async () => {
    const destination = await db.backups.destination();
    if (!destination.ok) return destination;
    const message = await shell.openPath(destination.value);
    return message
      ? err({ code: 'IO', source: 'backup', message })
      : ok(undefined);
  });
  ipcMain.handle(IPC.backupReveal, async (_event, id: string) => {
    const entry = await db.backups.managedEntry(id);
    if (!entry.ok) return entry;
    shell.showItemInFolder(entry.value.path);
    return ok(undefined);
  });
  ipcMain.handle(IPC.backupRestore, (_event, id?: string) =>
    db.restore(
      () => (id === undefined ? chooseRestoreFile() : db.historySource(id)),
      confirmRestore,
    ),
  );
  ipcMain.handle(IPC.bankExpenseImport, async (_event, bank: unknown) => {
    if (!db.current?.document || db.current.readOnly)
      return err({
        code: 'VALIDATION',
        message: 'Apri un archivio modificabile prima di importare.',
      });
    if (bank !== 'Fineco' && bank !== 'Revolut')
      return err({ code: 'VALIDATION', message: 'Banca non supportata.' });
    const choice = await dialog.showOpenDialog({
      title: `Importa l’estratto ${bank}`,
      properties: ['openFile'],
      filters:
        bank === 'Fineco'
          ? [{ name: 'Movimenti Fineco XLSX', extensions: ['xlsx'] }]
          : [{ name: 'Estratto Revolut CSV', extensions: ['csv'] }],
    });
    const path = choice.canceled ? undefined : choice.filePaths[0];
    if (!path)
      return err({ code: 'CANCELLED', message: 'Importazione annullata.' });
    return readBankStatement(path, bank);
  });
  ipcMain.handle(IPC.archiveOpen, () => selectOpen());
  ipcMain.handle(IPC.archiveOpenLast, async () => {
    const preferences = await readPreferences();
    if (!preferences.ok) return preferences;
    const path = preferences.value.lastArchivePath;
    if (path) {
      const result = await openExisting(path);
      if (!result.ok && result.error.code !== 'FILE_NOT_FOUND') return result;
    }
    // Before any edit: take the newer copy from Drive, or learn who holds it.
    if (preferences.value.shared) await sharedFlow();
    return ok(db.current);
  });
  ipcMain.handle(IPC.archiveCreate, (_event, document: CashDocument) =>
    db.exclusive('open', async () => {
      const choice = await dialog.showSaveDialog({
        title: 'Crea archivio Cash',
        defaultPath: join(app.getPath('userData'), 'Cash.sqlite'),
        filters: [{ name: 'Archivio Cash', extensions: ['sqlite'] }],
      });
      if (choice.canceled || !choice.filePath)
        return err({ code: 'CANCELLED', message: 'Creazione annullata.' });
      const managed = await managedLocation(choice.filePath);
      if (managed) return err(managed);
      const result = await createArchive(
        choice.filePath,
        document ?? createEmptyDocument(),
      );
      return result.ok ? db.remember(result.value) : result;
    }),
  );
  ipcMain.handle(
    IPC.archiveSave,
    async (
      _event,
      path: string,
      document: CashDocument,
      token: ConcurrencyToken,
    ) => db.save(path, document, token),
  );
  ipcMain.handle(
    IPC.archiveRecovery,
    async (_event, document: CashDocument) => {
      if (db.operation === 'restore')
        return err({
          code: 'CONFLICT',
          message: 'Attendi il completamento del ripristino.',
        });
      const choice = await dialog.showSaveDialog({
        title: 'Salva copia di recupero',
        defaultPath: 'Cash.recovery.sqlite',
        filters: [{ name: 'Archivio Cash', extensions: ['sqlite'] }],
      });
      if (choice.canceled || !choice.filePath)
        return err({
          code: 'CANCELLED',
          message: 'Salvataggio copia annullato.',
        });
      return saveRecoveryCopy(choice.filePath, document);
    },
  );
  ipcMain.handle(IPC.archiveInspect, (_event, path: string) =>
    selectedPathValid(path)
      ? inspectArchive(path)
      : err({
          code: 'CONFLICT',
          source: 'archive',
          message: 'Percorso non appartenente alla sessione attiva.',
        }),
  );
  ipcMain.handle(IPC.tokenHas, () => hasFicToken());
  ipcMain.handle(
    IPC.mimitFuel,
    (_event, input: { territory: string; fuel: Fuel }) =>
      latestFuelPrice(input.territory, input.fuel),
  );
  ipcMain.handle(IPC.orsHasKey, () => hasOrsApiKey());
  ipcMain.handle(IPC.orsSetKey, (_event, value: unknown) =>
    setOrsApiKey(typeof value === 'string' ? value : ''),
  );
  ipcMain.handle(IPC.orsVerify, async () => {
    const key = await requireOrsApiKey();
    return key.ok ? observedOrs('verify', verifyConnection(key.value)) : key;
  });
  ipcMain.handle(IPC.orsSearch, async (_event, address: unknown) => {
    const key = await requireOrsApiKey();
    return key.ok
      ? observedOrs(
          'search-address',
          searchAddress(typeof address === 'string' ? address : '', key.value),
        )
      : key;
  });
  ipcMain.handle(IPC.orsReverse, async (_event, coordinates: Coordinates) => {
    const key = await requireOrsApiKey();
    return key.ok
      ? observedOrs(
          'reverse-coordinates',
          reverseCoordinates(coordinates, key.value),
        )
      : key;
  });
  ipcMain.handle(
    IPC.orsRoute,
    async (
      _event,
      input: { departure: Coordinates; destination: Coordinates },
    ) => {
      const key = await requireOrsApiKey();
      return key.ok
        ? observedOrs(
            'route',
            calculateRoute(input.departure, input.destination, key.value),
          )
        : key;
    },
  );
  ipcMain.handle(IPC.ficSetupInfo, async () => {
    const preferences = await readPreferences();
    return preferences.ok
      ? ok({
          clientId: preferences.value.ficClientId?.trim() ?? '',
          requiredScopes: FIC_SCOPES,
        })
      : preferences;
  });
  ipcMain.handle(IPC.ficSetClientId, async (_event, value: unknown) => {
    const clientId = typeof value === 'string' ? value.trim() : '';
    if (!clientId)
      return err({
        code: 'VALIDATION',
        source: 'FattureInCloud',
        field: 'clientId',
        message: 'Il Client ID è obbligatorio.',
      });
    const saved = await setFicClientId(clientId);
    return saved.ok ? ok({ clientId }) : saved;
  });
  ipcMain.handle(IPC.ficWizardCompanies, (_event, token: string) =>
    listCompanies(token),
  );
  ipcMain.handle(
    IPC.ficWizardProducts,
    (_event, input: { token: string; companyId: string }) =>
      listConsultingProducts(input.token, input.companyId),
  );
  ipcMain.handle(
    IPC.ficWizardPreview,
    (_event, input: { token: string; companyId: string; productId: string }) =>
      verifyActivation(input.token, input.companyId, input.productId),
  );
  ipcMain.handle(
    IPC.ficWizardActivate,
    async (
      _event,
      input: {
        preview: import('../domain/integration').FicActivationPreview;
        token: string;
        companyId: string;
        productId: string;
        path: string;
        document: CashDocument;
        concurrencyToken: ConcurrencyToken;
      },
    ) => {
      if (!selectedPathValid(input.path) || db.current?.readOnly)
        return err({
          code: 'CONFLICT',
          source: 'archive',
          message: 'Sessione archivio non valida o in sola lettura.',
        });
      const linkingSession = db.current;
      const saved = await commitFicActivation(input, {
        ...ficLinkServices,
        save: (path, document, token) =>
          db.current === linkingSession
            ? db.save(path, document, token)
            : Promise.resolve(
                err({
                  code: 'CONFLICT',
                  message: 'Archivio cambiato durante il collegamento.',
                }),
              ),
      });
      return saved;
    },
  );
  ipcMain.handle(
    IPC.ficRemoveLink,
    async (
      _event,
      input: {
        path: string;
        document: CashDocument;
        concurrencyToken: ConcurrencyToken;
      },
    ) => {
      if (!selectedPathValid(input.path) || db.current?.readOnly)
        return err({
          code: 'CONFLICT',
          source: 'archive',
          message: 'Sessione archivio non valida o in sola lettura.',
        });
      const linkingSession = db.current;
      const saved = await removeFicLinkAtomically(input, {
        ...ficLinkServices,
        save: (path, document, token) =>
          db.current === linkingSession
            ? db.save(path, document, token)
            : Promise.resolve(
                err({
                  code: 'CONFLICT',
                  message: 'Archivio cambiato durante il collegamento.',
                }),
              ),
      });
      return saved;
    },
  );
  ipcMain.handle(
    IPC.ficFinancialSync,
    async (_event, input: { companyId: string }) => {
      if (
        !input ||
        typeof input.companyId !== 'string' ||
        !activeFicCompany(input.companyId) ||
        db.current?.readOnly
      )
        return err({
          code: 'VALIDATION',
          source: 'FattureInCloud',
          message:
            'Aggiornamento non disponibile: verificare archivio e azienda Fatture in Cloud attiva.',
        });
      const session = db.current;
      const token = await readFicToken();
      if (!token.ok) return token;
      const result = await syncFinancialData(input.companyId, token.value);
      if (
        db.current?.path !== session?.path ||
        db.current?.token.documentId !== session?.token.documentId ||
        !activeFicCompany(input.companyId)
      )
        return err({
          code: 'CONFLICT',
          source: 'archive',
          message:
            'Archivio o collegamento cambiato durante la sincronizzazione. Ripetere l’aggiornamento.',
        });
      return result;
    },
  );
  ipcMain.handle(
    IPC.ficVerifyPermissions,
    async (_event, input: { companyId: string }) => {
      if (
        !input ||
        typeof input.companyId !== 'string' ||
        !activeFicCompany(input.companyId)
      )
        return err({
          code: 'VALIDATION',
          source: 'FattureInCloud',
          message:
            'Verifica non disponibile: attiva il collegamento all’azienda.',
        });
      const session = db.current;
      const token = await readFicToken();
      if (!token.ok) return token;
      const result = await verifyPermissions(input.companyId, token.value);
      if (
        db.current?.path !== session?.path ||
        db.current?.token.documentId !== session?.token.documentId ||
        !activeFicCompany(input.companyId)
      )
        return err({
          code: 'CONFLICT',
          message:
            'Archivio o azienda cambiato durante la verifica. Ripeti l’operazione.',
        });
      return result;
    },
  );
  ipcMain.handle(IPC.ficQuota, () => {
    const companyId = db.current?.document?.settings.fic.company?.id;
    return ok(companyId ? getFicQuota(companyId) : null);
  });
  ipcMain.handle(
    IPC.ficClients,
    async (
      _event,
      input: { companyId: string; query: string; page?: number },
    ) => {
      if (!activeFicCompany(input.companyId))
        return err({
          code: 'VALIDATION',
          source: 'FattureInCloud',
          message:
            'Integrazione Fatture in Cloud disattivata o azienda non configurata.',
        });
      const token = await readFicToken();
      return token.ok
        ? searchClients(
            input.companyId,
            input.query,
            token.value,
            fetch,
            input.page,
          )
        : token;
    },
  );
  ipcMain.handle(
    IPC.ficCreateClient,
    async (
      _event,
      input: { companyId: string; client: FicCreateClientInput },
    ) => {
      const session = db.current;
      if (!input || !activeFicCompany(input.companyId) || db.current?.readOnly)
        return err({
          code: 'VALIDATION',
          source: 'FattureInCloud',
          message:
            'Creazione cliente non consentita: verifica l’azienda collegata e apri un archivio modificabile.',
        });
      const token = await readFicToken();
      if (!token.ok) return token;
      if (
        db.current !== session ||
        !activeFicCompany(input.companyId) ||
        db.current?.readOnly
      )
        return err({
          code: 'CONFLICT',
          source: 'archive',
          message: 'Archivio o collegamento cambiato prima dell’invio.',
        });
      return createClient(input.companyId, input.client, token.value);
    },
  );
  ipcMain.handle(
    IPC.ficClientDetails,
    async (_event, input: { companyId: string; clientId: string }) => {
      if (!activeFicCompany(input.companyId))
        return err({
          code: 'VALIDATION',
          source: 'FattureInCloud',
          message:
            'Integrazione Fatture in Cloud disattivata o azienda non configurata.',
        });
      const token = await readFicToken();
      return token.ok
        ? getClientDetails(input.companyId, input.clientId, token.value)
        : token;
    },
  );
  ipcMain.handle(
    IPC.ficProduct,
    async (_event, input: { companyId: string; productId: string }) => {
      if (
        !activeFicCompany(input.companyId) ||
        db.current?.document?.settings.fic.product?.id !== input.productId
      )
        return err({
          code: 'VALIDATION',
          source: 'FattureInCloud',
          message:
            'Integrazione Fatture in Cloud disattivata o prodotto non configurato.',
        });
      const token = await readFicToken();
      return token.ok
        ? verifyProduct(input.companyId, input.productId, token.value)
        : token;
    },
  );
  const exportingAttempts = new Set<string>();
  ipcMain.handle(
    IPC.ficSearchProducts,
    async (
      _event,
      input: { companyId: string; query: string; page?: number },
    ) => {
      if (!activeFicCompany(input.companyId))
        return err({
          code: 'VALIDATION',
          source: 'FattureInCloud',
          message: 'Azienda Fatture in Cloud non attiva.',
        });
      const token = await readFicToken();
      return token.ok
        ? searchProducts(
            input.companyId,
            input.query,
            token.value,
            fetch,
            input.page,
          )
        : token;
    },
  );
  ipcMain.handle(IPC.ficExport, async (_event, input) => {
    const notSent = (error: import('../domain/model').CashError) =>
      ok({
        outcome: 'rejected' as const,
        requestSent: false,
        error,
        diagnostic: `Non inviato: ${error.message}`,
      });
    const session = db.current;
    const quote = session?.document?.quotes.find((quote) =>
      quote.exportAttempts.some((attempt) => attempt.id === input?.attemptId),
    );
    const attempt = quote?.exportAttempts.find(
      (attempt) => attempt.id === input?.attemptId,
    );
    if (
      !input ||
      !activeFicCompany(input.companyId) ||
      db.current?.readOnly ||
      db.dirty ||
      db.current?.document?.settings.fic.product?.id !== input.productId ||
      !attempt ||
      attempt.outcome !== 'pending' ||
      attempt.companyId !== input.companyId ||
      quote?.client?.source !== 'fatture_in_cloud' ||
      quote.client.companyId !== input.companyId ||
      quote.client.clientId !== input.clientId ||
      JSON.stringify(attempt.lines) !== JSON.stringify(input.lines) ||
      exportingAttempts.has(input.attemptId)
    )
      return notSent({
        code: 'VALIDATION',
        source: 'FattureInCloud',
        message:
          'Configurazione o tentativo di esportazione non valido. Invio non eseguito.',
      });
    exportingAttempts.add(input.attemptId);
    try {
      const token = await readFicToken();
      if (!token.ok) return notSent(token.error);
      const products: VerifiedProduct[] = [];
      for (const id of new Set(
        attempt.lines.map((line) => line.product?.id ?? input.productId),
      )) {
        const product = await verifyProduct(
          input.companyId,
          id,
          token.value,
          fetch,
          undefined,
          false,
        );
        if (!product.ok) return notSent(product.error);
        products.push(product.value);
      }
      const entity = await getExportClient(
        input.companyId,
        input.clientId,
        token.value,
      );
      if (!entity.ok) return notSent(entity.error);
      // Only dispatch after authoritative verification and a still-db.current saved attempt.
      if (
        db.current !== session ||
        db.dirty ||
        !activeFicCompany(input.companyId)
      )
        return notSent({
          code: 'CONFLICT',
          source: 'archive',
          message: 'Archivio o collegamento cambiato prima dell’invio.',
        });
      return await exportQuote(
        {
          ...input,
          clientName: quote.client.displayName,
          entity: entity.value,
          product: products[0]!,
          products,
        },
        token.value,
      );
    } finally {
      exportingAttempts.delete(input.attemptId);
    }
  });
  ipcMain.handle(IPC.updateStatus, () => getCashUpdateStatus());
  ipcMain.handle(IPC.updateCheck, () => checkCashUpdates());
  ipcMain.handle(IPC.updateDownload, () => downloadCashUpdate());
  ipcMain.handle(IPC.updateOpenReleases, () => openCashReleases());
  ipcMain.handle(IPC.updateInstall, () => {
    const busy = db.conflict('update');
    return busy ? err(busy) : installCashUpdate();
  });
  ipcMain.on(IPC.appDirty, (_event, value: boolean) => {
    db.dirty = value;
    if (!value) void db.backups.check();
  });
  ipcMain.on(IPC.appResolveClose, (_event, choice: 'discard' | 'cancel') => {
    closePromptOpen = false;
    if (choice === 'discard') {
      closingApproved = true;
      window?.close();
    } else shuttingDown = false;
  });
}

async function detectExternalChange(): Promise<void> {
  if (!db.current || !window || db.operation) return;
  const observed = db.current;
  const disk = await inspectArchive(observed.path);
  if (db.current !== observed) return;
  if (!disk.ok) {
    window.webContents.send(IPC.appExternal, disk.error);
    return;
  }
  if (
    !db.dirty &&
    disk.value.header.documentId === db.current.token.documentId &&
    disk.value.header.revision > db.current.token.revision
  ) {
    const reloaded = await openArchive(db.current.path);
    if (db.current !== observed) return;
    if (reloaded.ok && reloaded.value.document) {
      db.replace(reloaded.value);
      window.webContents.send(IPC.appArchiveReloaded, reloaded.value);
      return;
    }
  }
  const mismatch =
    disk.value.header.documentId !== db.current.token.documentId ||
    disk.value.header.revision !== db.current.token.revision;
  if (mismatch)
    window.webContents.send(IPC.appExternal, {
      code: 'CONFLICT',
      source: 'archive',
      message: db.dirty
        ? 'Il file è cambiato altrove mentre esistono modifiche locali.'
        : 'È disponibile una versione diversa del file.',
      action: db.dirty
        ? 'Salvare una copia di recupero o scartare e ricaricare.'
        : 'Confrontare i metadati e riaprire esplicitamente l’archivio.',
      details: [
        `Caricato: ${db.current.token.documentId} rev. ${db.current.token.revision}`,
        `Disco: ${disk.value.header.documentId} rev. ${disk.value.header.revision}`,
      ],
    });
}

async function createWindow(): Promise<void> {
  // maximize: false — we maximize ourselves on reveal, so the hidden window isn't shown before it loads.
  const windowState = windowStateKeeper({
    defaultWidth: 1360,
    defaultHeight: 900,
    maximize: false,
  });
  const createdWindow = (window = new BrowserWindow({
    x: windowState.x,
    y: windowState.y,
    width: windowState.width,
    height: windowState.height,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    // Matches the dark --background so no light flash precedes the launch intro.
    backgroundColor: '#050505',
    icon: join(__dirname, '../renderer/assets/app-icon.ico'),
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  }));
  createdWindow.removeMenu();
  // Cash is one page: a dropped file or a link must never replace it, since
  // whatever loads in this window gets the preload API.
  createdWindow.webContents.on('will-navigate', (event) =>
    event.preventDefault(),
  );
  createdWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  windowState.manage(createdWindow);
  const reveal = () => {
    if (createdWindow.isDestroyed() || createdWindow.isVisible()) return;
    // First launch has no saved state (undefined): open maximized.
    if (windowState.isMaximized !== false) createdWindow.maximize();
    createdWindow.show();
  };
  createdWindow.once('ready-to-show', reveal);
  await createdWindow.loadFile(join(__dirname, '../renderer/index.html'));
  reveal();
  createdWindow.on('focus', () => void detectExternalChange());
  // Mouse back/forward buttons (Windows app-command) walk the renderer's in-page history.
  createdWindow.on('app-command', (_event, command) => {
    // Unsaved work (an editor's draft included) is on the screen: stay on it.
    if (db.dirty) return;
    const history = createdWindow.webContents.navigationHistory;
    if (command === 'browser-backward' && history.canGoBack()) history.goBack();
    if (command === 'browser-forward' && history.canGoForward())
      history.goForward();
  });
  createdWindow.on('close', (event) => {
    if (db.operation) {
      event.preventDefault();
      return;
    }
    if (db.backups.running || backupClosePromptOpen) {
      event.preventDefault();
      if (!backupClosePromptOpen) {
        backupClosePromptOpen = true;
        void dialog
          .showMessageBox(createdWindow, {
            type: 'question',
            title: 'Backup in corso',
            message: 'Cash sta creando un backup.',
            buttons: [
              'Attendi completamento',
              'Interrompi backup e chiudi',
              'Resta in Cash',
            ],
            defaultId: 0,
            cancelId: 2,
          })
          .then(async (choice) => {
            if (choice.response === 2) {
              backupClosePromptOpen = false;
              return;
            }
            await db.backups.finish(choice.response === 1);
            backupClosePromptOpen = false;
            shuttingDown = true;
            createdWindow.close();
          })
          .catch(() => {
            backupClosePromptOpen = false;
          });
      }
      return;
    }
    if (db.dirty && !closingApproved) {
      event.preventDefault();
      if (!closePromptOpen) {
        closePromptOpen = true;
        window?.webContents.send(IPC.appCloseRequested);
      }
      return;
    }
    // Last step: the saved state goes to Google Drive and the archive is freed.
    if (sharedReleased || !db.shared.held) return;
    event.preventDefault();
    if (sharedClosePending) return;
    sharedClosePending = true;
    void db.shared
      .release()
      .then(async (result) => {
        if (!result.ok) {
          const choice = await dialog.showMessageBox(createdWindow, {
            type: 'warning',
            title: 'Google Drive non aggiornato',
            message: result.error.message,
            detail: `${result.error.action ?? ''}\n\nSe chiudi ora, l’ultima versione resta solo su questo computer.`,
            buttons: ['Resta in Cash', 'Chiudi comunque'],
            defaultId: 0,
            cancelId: 0,
          });
          if (choice.response === 0) return;
        }
        sharedReleased = true;
        shuttingDown = true;
        createdWindow.close();
      })
      .finally(() => {
        sharedClosePending = false;
      });
  });
}

if (smokeArgument) {
  app.whenReady().then(async () => {
    configureDiagnostics({
      directory: join(app.getPath('userData'), 'logs'),
      appVersion: app.getVersion(),
    });
    try {
      await runSqliteSmoke(smokeArgument.slice('--cash-storage-smoke='.length));
      app.exit(0);
    } catch (cause) {
      console.error(cause);
      app.exit(1);
    }
  });
} else if (!hasSingleInstanceLock) app.quit();
else {
  app.on('second-instance', () => {
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  });
  app.whenReady().then(() => {
    configureDiagnostics({
      directory: join(app.getPath('userData'), 'logs'),
      appVersion: app.getVersion(),
    });
    initializeCashUpdates((status) => {
      if (window && !window.isDestroyed())
        window.webContents.send(IPC.updateChanged, status);
    });
    registerHandlers();
    void createWindow().then(() => {
      // One startup check only. Subsequent checks are explicitly requested.
      void checkCashUpdates();
    });
    setInterval(() => void detectExternalChange(), 30_000);
    setInterval(() => void db.backups.check(), 15 * 60_000);
    setInterval(() => void sharedTick(), 2 * 60_000);
    powerMonitor.on('resume', () => void db.backups.check());
  });
  app.on('will-quit', () => closeAllArchives());
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void createWindow();
  });
}
