import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  powerMonitor,
  shell,
} from 'electron';
import { BackupManager } from './backups';
import {
  previewBankExpenseFile,
  readBankExpenseFile,
  readBankSampleRows,
} from './bank-expense-import';
import {
  bankImportConfigSchema,
  validationErrorFromIssues,
} from '../domain/schema';
import { existsSync } from 'node:fs';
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
import {
  archiveStorage,
  closeAllArchives,
  restoreArchiveCopy,
  waitForArchiveSaves,
} from './persistence';
import { previewMigration } from './legacy-import';
import type { ArchiveSession, ConcurrencyToken } from '../shared/archive';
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
import {
  readPreferences,
  rememberArchive,
  setFicClientId,
} from './preferences';
import {
  calculateRoute,
  reverseCoordinates,
  searchAddress,
  verifyConnection,
} from './integrations/openrouteservice';

const {
  create: createArchive,
  open: openArchive,
  save: saveArchive,
  inspect: inspectArchive,
  recovery: saveRecoveryCopy,
  restore: restoreBackup,
  importJson: importJsonArchive,
  close: closeArchive,
} = archiveStorage;

let window: BrowserWindow | null = null;
onFicQuota((observation) => {
  if (window && !window.isDestroyed())
    window.webContents.send(IPC.ficQuotaChanged, observation);
});
let current: ArchiveSession | null = null;
let dirty = false;
let closingApproved = false;
let closePromptOpen = false;
let backupClosePromptOpen = false;
let restoreFileActive = false;
let shuttingDown = false;
const smokeArgument = process.argv.find((argument) =>
  argument.startsWith('--cash-storage-smoke='),
);
if (smokeArgument)
  app.setPath('userData', smokeArgument.slice('--cash-storage-smoke='.length));
const backups = new BackupManager({
  current: () => current,
  dirty: () => dirty,
  blocked: () =>
    restoreFileActive ||
    backupClosePromptOpen ||
    closePromptOpen ||
    shuttingDown,
  defaultDestination: process.env.LOCALAPPDATA
    ? join(process.env.LOCALAPPDATA, 'Cash', 'Backups')
    : '',
  stagingRoot: join(app.getPath('userData'), 'backup-staging'),
  changed: (state) => {
    if (window && !window.isDestroyed())
      window.webContents.send(IPC.backupChanged, state);
  },
});
const hasSingleInstanceLock = smokeArgument
  ? true
  : app.requestSingleInstanceLock();

function replaceCurrent(next: ArchiveSession): void {
  if (current && current.path !== next.path) closeArchive(current.path);
  current = next;
  void backups.check();
}

if (process.platform === 'win32') app.setAppUserModelId('it.cash.desktop');

function selectedPathValid(path: string): boolean {
  return current?.path === path;
}
function activeFicCompany(companyId: string): boolean {
  return current?.document
    ? requireActiveFic(current.document.settings, companyId).ok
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
  save: (path, document, token) =>
    selectedPathValid(path) && !current?.readOnly && !restoreFileActive
      ? saveArchive(path, document, token)
      : Promise.resolve(
          err({
            code: 'CONFLICT',
            source: 'archive',
            message: 'Archivio cambiato durante il collegamento.',
          }),
        ),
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
  if (restoreFileActive)
    return err({
      code: 'CONFLICT',
      message: 'Attendi il completamento del ripristino.',
    });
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
async function openWithMigration(path: string) {
  if (restoreFileActive)
    return err({
      code: 'CONFLICT',
      message: 'Attendi il completamento del ripristino.',
    });
  const result = await openArchive(path);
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
      if (migrated.ok) {
        const remembered = await rememberArchive(migrated.value.path);
        if (!remembered.ok) {
          if (current?.path !== migrated.value.path)
            closeArchive(migrated.value.path);
          return remembered;
        }
        replaceCurrent(migrated.value);
      }
      return migrated;
    }
  }
  if (result.ok) {
    const remembered = await rememberArchive(result.value.path);
    if (!remembered.ok) {
      if (current?.path !== result.value.path) closeArchive(result.value.path);
      return remembered;
    }
    replaceCurrent(result.value);
  }
  return result;
}

function registerHandlers(): void {
  ipcMain.handle(IPC.backupState, () => backups.refresh());
  ipcMain.handle(IPC.backupConfigure, (_event, input) =>
    backups.configure(input),
  );
  ipcMain.handle(IPC.backupRun, () => backups.run());
  ipcMain.handle(IPC.backupVerify, (_event, id: string) => backups.verify(id));
  ipcMain.handle(IPC.backupVerifyFile, async () => {
    if (backups.busy || restoreFileActive)
      return err({
        code: 'CONFLICT',
        source: 'backup',
        message: 'Attendi il completamento dell’operazione corrente.',
      });
    restoreFileActive = true;
    let staged: string | undefined;
    try {
      const choice = await dialog.showOpenDialog({
        title: 'Verifica file backup Cash',
        properties: ['openFile'],
        filters: [{ name: 'Backup Cash SQLite', extensions: ['sqlite'] }],
      });
      if (choice.canceled || !choice.filePaths[0])
        return err({ code: 'CANCELLED', message: 'Verifica annullata.' });
      const verified = await backups.stageRestore(choice.filePaths[0]);
      if (!verified.ok) return verified;
      staged = verified.value.path;
      return ok(verified.value.inspection);
    } catch (cause) {
      return err({
        code: 'IO',
        source: 'backup',
        message: 'Verifica del file non riuscita.',
        details: [String(cause)],
      });
    } finally {
      if (staged) await backups.releaseRestore(staged);
      restoreFileActive = false;
    }
  });
  ipcMain.handle(IPC.backupRecreateDirectory, () =>
    backups.recreateDirectory(),
  );
  ipcMain.handle(IPC.backupSelectDirectory, async () => {
    const choice = await dialog.showOpenDialog({
      title: 'Cartella dei backup Cash',
      properties: ['openDirectory'],
    });
    if (choice.canceled || !choice.filePaths[0])
      return err({ code: 'CANCELLED', message: 'Selezione annullata.' });
    return backups.selectDirectory(choice.filePaths[0]);
  });
  ipcMain.handle(IPC.backupOpenFolder, async () => {
    const destination = await backups.destination();
    if (!destination.ok) return destination;
    const message = await shell.openPath(destination.value);
    return message
      ? err({ code: 'IO', source: 'backup', message })
      : ok(undefined);
  });
  ipcMain.handle(IPC.backupReveal, async (_event, id: string) => {
    const entry = await backups.managedEntry(id);
    if (!entry.ok) return entry;
    shell.showItemInFolder(entry.value.path);
    return ok(undefined);
  });
  ipcMain.handle(IPC.backupRestore, async (_event, id?: string) => {
    if (
      backups.busy ||
      restoreFileActive ||
      backupClosePromptOpen ||
      closePromptOpen
    )
      return err({
        code: 'CONFLICT',
        source: 'backup',
        message: 'Attendi il completamento dell’operazione corrente.',
      });
    restoreFileActive = true;
    let previous: ArchiveSession | null;
    let staged: string | undefined;
    try {
      await waitForArchiveSaves();
      previous = current;
      let source: string;
      if (id !== undefined) {
        const selected = await backups.managedEntry(id);
        if (!selected.ok) return selected;
        source = selected.value.path;
      } else {
        const preferences = await readPreferences();
        if (!preferences.ok) return preferences;
        const { backup, backupLast } = preferences.value;
        const documentId = previous?.token.documentId ?? backupLast?.documentId;
        const archiveFolder =
          backup && documentId
            ? join(
                backup.destination,
                'Cash-Backups',
                backup.installationId,
                documentId,
              )
            : undefined;
        const defaultPath =
          archiveFolder && existsSync(archiveFolder)
            ? archiveFolder
            : (backup?.destination ??
              (backupLast ? dirname(backupLast.path) : undefined));
        const choice = await dialog.showOpenDialog({
          title: 'Ripristina da backup',
          defaultPath,
          properties: ['openFile'],
          filters: [{ name: 'Backup Cash SQLite', extensions: ['sqlite'] }],
        });
        if (choice.canceled || !choice.filePaths[0])
          return err({ code: 'CANCELLED', message: 'Ripristino annullato.' });
        source = choice.filePaths[0];
      }
      const prepared = await backups.stageRestore(source);
      if (!prepared.ok) return prepared;
      staged = prepared.value.path;
      const { header, size } = prepared.value.inspection;
      const destination = join(app.getPath('userData'), 'Cash.sqlite');
      const confirmation = await dialog.showMessageBox({
        type: 'question',
        title: 'Ripristina da backup',
        message: `Ripristinare la revisione ${header.revision}?`,
        detail: `Archivio: ${header.documentId}\nDati aggiornati: ${new Date(header.updatedAt).toLocaleString('it-IT')}\nDimensione: ${size.toLocaleString('it-IT')} byte\n\nIl backup verificato sarà ripristinato nell’archivio predefinito di Cash:\n${destination}\n\nSe esiste già, ne verrà conservata una copia datata prima di sostituirne i dati. Le credenziali FIC/ORS e le preferenze della postazione resteranno invariate.`,
        buttons: ['Annulla', 'Ripristina'],
        defaultId: 0,
        cancelId: 0,
      });
      if (confirmation.response !== 1)
        return err({ code: 'CANCELLED', message: 'Ripristino annullato.' });
      if (current !== previous)
        return err({
          code: 'CONFLICT',
          message:
            'Archivio cambiato durante il ripristino. Ripeti l’operazione.',
        });
      const result = await restoreArchiveCopy(staged, destination, true);
      if (!result.ok) return result;
      if (current !== previous) {
        closeArchive(result.value.path);
        return err({
          code: 'CONFLICT',
          source: 'backup',
          message:
            'Archivio cambiato durante la creazione della copia ripristinata.',
          action:
            'La nuova copia è conservata. Riaprila esplicitamente oppure ripeti il ripristino.',
        });
      }
      const remembered = await rememberArchive(result.value.path);
      if (!remembered.ok) {
        if (previous?.path === result.value.path) {
          replaceCurrent(result.value);
          window?.webContents.send(IPC.appArchiveReloaded, result.value);
        } else closeArchive(result.value.path);
        return remembered;
      }
      replaceCurrent(result.value);
      return result;
    } catch (cause) {
      return err({
        code: 'IO',
        source: 'backup',
        message: 'Ripristino non riuscito. La sessione corrente è conservata.',
        details: [String(cause)],
      });
    } finally {
      if (staged) await backups.releaseRestore(staged);
      restoreFileActive = false;
      void backups.check();
    }
  });
  const chooseBankFile = async (title: string) => {
    const choice = await dialog.showOpenDialog({
      title,
      properties: ['openFile'],
      filters: [
        { name: 'Movimenti bancari XLSX e CSV', extensions: ['xlsx', 'csv'] },
      ],
    });
    return choice.canceled ? undefined : choice.filePaths[0];
  };
  // Only a file the user picked in the dialog is read again for the preview.
  let bankSamplePath: string | undefined;
  ipcMain.handle(IPC.bankExpenseImport, async (_event, input: unknown) => {
    if (!current?.document || current.readOnly)
      return err({
        code: 'VALIDATION',
        message: 'Apri un archivio modificabile prima di importare.',
      });
    const config = bankImportConfigSchema.safeParse(input);
    if (!config.success)
      return err(validationErrorFromIssues(config.error.issues));
    const path = await chooseBankFile('Importa uscite dal conto');
    if (!path)
      return err({ code: 'CANCELLED', message: 'Importazione annullata.' });
    return readBankExpenseFile(path, config.data);
  });
  ipcMain.handle(IPC.bankExpenseSample, async () => {
    const path = await chooseBankFile('Scegli un file di prova della banca');
    if (!path) return err({ code: 'CANCELLED', message: 'Scelta annullata.' });
    const rows = await readBankSampleRows(path);
    if (!rows.ok) return rows;
    bankSamplePath = path;
    return ok({ name: basename(path), rows: rows.value });
  });
  ipcMain.handle(IPC.bankExpensePreview, async (_event, input: unknown) => {
    const config = bankImportConfigSchema.safeParse(input);
    if (!config.success)
      return err(validationErrorFromIssues(config.error.issues));
    if (!bankSamplePath)
      return err({
        code: 'VALIDATION',
        message: 'Carica prima un file di prova.',
      });
    return previewBankExpenseFile(bankSamplePath, config.data);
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
  ipcMain.handle(IPC.archiveCreate, async (_event, document: CashDocument) => {
    if (restoreFileActive)
      return err({
        code: 'CONFLICT',
        message: 'Attendi il completamento del ripristino.',
      });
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
    if (result.ok) {
      const remembered = await rememberArchive(result.value.path);
      if (!remembered.ok) {
        if (current?.path !== result.value.path)
          closeArchive(result.value.path);
        return remembered;
      }
      replaceCurrent(result.value);
    }
    return result;
  });
  ipcMain.handle(
    IPC.archiveSave,
    async (
      _event,
      path: string,
      document: CashDocument,
      token: ConcurrencyToken,
    ) => {
      if (!selectedPathValid(path) || current?.readOnly || restoreFileActive)
        return err({
          code: 'CONFLICT',
          source: 'archive',
          message: 'Sessione archivio non valida o in sola lettura.',
        });
      const savingSession = current;
      const result = await saveArchive(path, document, token);
      if (result.ok && current === savingSession) {
        replaceCurrent(result.value);
      }
      return result;
    },
  );
  ipcMain.handle(
    IPC.archiveRecovery,
    async (_event, document: CashDocument) => {
      if (restoreFileActive)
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
  ipcMain.handle(
    IPC.archiveRestore,
    async (_event, path: string, token: ConcurrencyToken) => {
      if (
        !selectedPathValid(path) ||
        current?.readOnly ||
        restoreFileActive ||
        backups.running
      )
        return err({
          code: 'CONFLICT',
          source: 'archive',
          message: 'Sessione archivio non valida o in sola lettura.',
        });
      const restoringSession = current;
      const choice = await dialog.showMessageBox({
        type: 'warning',
        title: 'Ripristina versione precedente',
        message: 'Ripristinare la precedente versione valida?',
        detail:
          'Cash conserverà copie datate sia del file corrente sia del backup e creerà una nuova identità archivio.',
        buttons: ['Annulla', 'Ripristina'],
        defaultId: 0,
        cancelId: 0,
      });
      if (choice.response !== 1)
        return err({
          code: 'CANCELLED',
          source: 'archive',
          message: 'Ripristino annullato.',
        });
      if (current !== restoringSession)
        return err({
          code: 'CONFLICT',
          message: 'Archivio cambiato durante la conferma del ripristino.',
        });
      const result = await restoreBackup(path, token);
      if (result.ok && current === restoringSession) current = result.value;
      return result;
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
      if (!selectedPathValid(input.path) || current?.readOnly)
        return err({
          code: 'CONFLICT',
          source: 'archive',
          message: 'Sessione archivio non valida o in sola lettura.',
        });
      const linkingSession = current;
      const saved = await commitFicActivation(input, {
        ...ficLinkServices,
        save: (path, document, token) =>
          current === linkingSession && !restoreFileActive
            ? saveArchive(path, document, token)
            : Promise.resolve(
                err({
                  code: 'CONFLICT',
                  message: 'Archivio cambiato durante il collegamento.',
                }),
              ),
      });
      if (!saved.ok) return saved;
      if (current === linkingSession) current = saved.value;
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
      if (!selectedPathValid(input.path) || current?.readOnly)
        return err({
          code: 'CONFLICT',
          source: 'archive',
          message: 'Sessione archivio non valida o in sola lettura.',
        });
      const linkingSession = current;
      const saved = await removeFicLinkAtomically(input, {
        ...ficLinkServices,
        save: (path, document, token) =>
          current === linkingSession && !restoreFileActive
            ? saveArchive(path, document, token)
            : Promise.resolve(
                err({
                  code: 'CONFLICT',
                  message: 'Archivio cambiato durante il collegamento.',
                }),
              ),
      });
      if (!saved.ok) return saved;
      if (current === linkingSession) current = saved.value;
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
        current?.readOnly
      )
        return err({
          code: 'VALIDATION',
          source: 'FattureInCloud',
          message:
            'Aggiornamento non disponibile: verificare archivio e azienda Fatture in Cloud attiva.',
        });
      const session = current;
      const token = await readFicToken();
      if (!token.ok) return token;
      const result = await syncFinancialData(input.companyId, token.value);
      if (
        current?.path !== session?.path ||
        current?.token.documentId !== session?.token.documentId ||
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
      const session = current;
      const token = await readFicToken();
      if (!token.ok) return token;
      const result = await verifyPermissions(input.companyId, token.value);
      if (
        current?.path !== session?.path ||
        current?.token.documentId !== session?.token.documentId ||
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
    const companyId = current?.document?.settings.fic.company?.id;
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
      const session = current;
      if (!input || !activeFicCompany(input.companyId) || current?.readOnly)
        return err({
          code: 'VALIDATION',
          source: 'FattureInCloud',
          message:
            'Creazione cliente non consentita: verifica l’azienda collegata e apri un archivio modificabile.',
        });
      const token = await readFicToken();
      if (!token.ok) return token;
      if (
        current !== session ||
        !activeFicCompany(input.companyId) ||
        current?.readOnly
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
        current?.document?.settings.fic.product?.id !== input.productId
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
    const session = current;
    const quote = session?.document?.quotes.find((quote) =>
      quote.exportAttempts.some((attempt) => attempt.id === input?.attemptId),
    );
    const attempt = quote?.exportAttempts.find(
      (attempt) => attempt.id === input?.attemptId,
    );
    if (
      !input ||
      !activeFicCompany(input.companyId) ||
      current?.readOnly ||
      dirty ||
      current?.document?.settings.fic.product?.id !== input.productId ||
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
      // Only dispatch after authoritative verification and a still-current saved attempt.
      if (current !== session || dirty || !activeFicCompany(input.companyId))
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
    if (backups.busy || restoreFileActive || backupClosePromptOpen)
      return err({
        code: 'CONFLICT',
        message:
          'Attendi il completamento del backup o del ripristino prima di installare l’aggiornamento.',
        action: 'Consulta Impostazioni → Backup.',
      });
    if (dirty)
      return err({
        code: 'CONFLICT',
        message: 'Salva le modifiche all’archivio prima di aggiornare Cash.',
      });
    return installCashUpdate();
  });
  ipcMain.on(IPC.appDirty, (_event, value: boolean) => {
    dirty = value;
    if (!dirty) void backups.check();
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
  if (!current || !window || restoreFileActive) return;
  const observed = current;
  const disk = await inspectArchive(observed.path);
  if (current !== observed) return;
  if (!disk.ok) {
    window.webContents.send(IPC.appExternal, disk.error);
    return;
  }
  if (
    !dirty &&
    disk.value.header.documentId === current.token.documentId &&
    disk.value.header.revision > current.token.revision
  ) {
    const reloaded = await openArchive(current.path);
    if (current !== observed) return;
    if (reloaded.ok && reloaded.value.document) {
      current = reloaded.value;
      window.webContents.send(IPC.appArchiveReloaded, reloaded.value);
      return;
    }
  }
  const mismatch =
    disk.value.header.documentId !== current.token.documentId ||
    disk.value.header.revision !== current.token.revision;
  if (mismatch)
    window.webContents.send(IPC.appExternal, {
      code: 'CONFLICT',
      source: 'archive',
      message: dirty
        ? 'Il file è cambiato altrove mentre esistono modifiche locali.'
        : 'È disponibile una versione diversa del file.',
      action: dirty
        ? 'Salvare una copia di recupero o scartare e ricaricare.'
        : 'Confrontare i metadati e riaprire esplicitamente l’archivio.',
      details: [
        `Caricato: ${current.token.documentId} rev. ${current.token.revision}`,
        `Disco: ${disk.value.header.documentId} rev. ${disk.value.header.revision}`,
      ],
    });
}

async function createWindow(): Promise<void> {
  const createdWindow = (window = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    backgroundColor: '#f5f2ea',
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
  createdWindow.once('ready-to-show', () => {
    if (!createdWindow.isDestroyed()) createdWindow.show();
  });
  await createdWindow.loadFile(join(__dirname, '../renderer/index.html'));
  if (!createdWindow.isDestroyed() && !createdWindow.isVisible())
    createdWindow.show();
  createdWindow.on('focus', () => void detectExternalChange());
  createdWindow.on('close', (event) => {
    if (restoreFileActive) {
      event.preventDefault();
      return;
    }
    if (backups.running || backupClosePromptOpen) {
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
            await backups.finish(choice.response === 1);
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
    if (!dirty || closingApproved) return;
    event.preventDefault();
    if (!closePromptOpen) {
      closePromptOpen = true;
      window?.webContents.send(IPC.appCloseRequested);
    }
  });
}

if (smokeArgument) {
  app.whenReady().then(async () => {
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
    setInterval(() => void backups.check(), 15 * 60_000);
    powerMonitor.on('resume', () => void backups.check());
  });
  app.on('will-quit', () => closeAllArchives());
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void createWindow();
  });
}
