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
import { basename, dirname, extname, join } from 'node:path';
import {
  createEmptyDocument,
  err,
  ok,
  type CashDocument,
  type Coordinates,
  type Fuel,
  type Result,
} from '../domain/model';
import { archiveStorage, closeAllArchives } from './persistence';
import { previewMigration } from './legacy-import';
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
import { revalueFoi } from './integrations/foi';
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
  importJson: importJsonArchive,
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
  closing: () => backupClosePromptOpen || closePromptOpen || shuttingDown,
  changed: (state) => send(IPC.databaseChanged, state),
  backupChanged: (state) => send(IPC.backupChanged, state),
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
    filters: [{ name: 'Archivio Cash', extensions: ['sqlite', 'json'] }],
  });
  if (choice.canceled || !choice.filePaths[0])
    return err({ code: 'CANCELLED', message: 'Apertura annullata.' });
  return openWithMigration(choice.filePaths[0]);
}
function unusedImportDestination(path: string): string {
  if (!existsSync(path)) return path;
  const name = basename(path, extname(path));
  for (let index = 1; ; index++) {
    const candidate = join(
      dirname(path),
      `${name}-importato${index === 1 ? '' : `-${index}`}.sqlite`,
    );
    if (!existsSync(candidate)) return candidate;
  }
}
function openWithMigration(path: string) {
  return db.exclusive('open', () => openOrImport(path));
}
async function openOrImport(path: string) {
  const result = await db.openArchive(path);
  if (!result.ok && result.error.code === 'MIGRATION_REQUIRED') {
    const preview = await previewMigration(path);
    if (!preview.ok) return preview;
    if (preview.value.blockers.length)
      return err({
        code: 'MIGRATION_REQUIRED',
        source: 'archive',
        message:
          'Migrazione automatica bloccata per preservare i dati storici.',
        action:
          'Apri l’archivio con la versione precedente e correggi i dati indicati.',
        details: preview.value.blockers,
      });
    const confirmation = await dialog.showMessageBox({
      type: 'warning',
      title: 'Migrazione archivio Cash',
      message: `Importare l’archivio JSON (schema ${preview.value.fromVersion}) in SQLite?`,
      detail: `${preview.value.changes.join('\n')}\n\nL’originale JSON e i suoi backup resteranno invariati. Scegli un nuovo file .sqlite su disco locale, fuori da Google Drive/OneDrive.`,
      buttons: ['Annulla', 'Scegli destinazione e importa'],
      defaultId: 0,
      cancelId: 0,
    });
    if (confirmation.response !== 1)
      return err({
        code: 'CANCELLED',
        source: 'archive',
        message: 'Migrazione annullata.',
      });
    let defaultPath = unusedImportDestination(
      join(app.getPath('userData'), 'Cash.sqlite'),
    );
    while (true) {
      const destination = await dialog.showSaveDialog({
        title: 'Importa archivio JSON in SQLite',
        defaultPath,
        filters: [{ name: 'Archivio Cash SQLite', extensions: ['sqlite'] }],
      });
      if (destination.canceled || !destination.filePath)
        return err({ code: 'CANCELLED', message: 'Importazione annullata.' });
      const migrated = await importJsonArchive(path, destination.filePath);
      if (
        !migrated.ok &&
        migrated.error.code === 'CONFLICT' &&
        migrated.error.field === 'path'
      ) {
        const retry = await dialog.showMessageBox({
          type: 'warning',
          title: 'Destinazione già esistente',
          message: migrated.error.message,
          detail: `${destination.filePath}\n\n${migrated.error.action}`,
          buttons: ['Annulla', 'Scegli un altro file'],
          defaultId: 1,
          cancelId: 0,
        });
        if (retry.response !== 1)
          return err({ code: 'CANCELLED', message: 'Importazione annullata.' });
        defaultPath = unusedImportDestination(destination.filePath);
        continue;
      }
      return migrated.ok ? db.remember(migrated.value) : migrated;
    }
  }
  return result.ok ? db.remember(result.value) : result;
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
    if (!path) return { ok: true, value: null };
    const result = await openWithMigration(path);
    if (!result.ok && result.error.code === 'FILE_NOT_FOUND') return ok(null);
    return result;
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
  ipcMain.handle(
    IPC.foiRevalue,
    (_event, input: { amount: string; fromPeriod: string }) =>
      revalueFoi(input.amount, input.fromPeriod),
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
    if (!db.dirty || closingApproved) return;
    event.preventDefault();
    if (!closePromptOpen) {
      closePromptOpen = true;
      window?.webContents.send(IPC.appCloseRequested);
    }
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
