import { toast } from '@/components/ui/toast';
import {
  CURRENT_SCHEMA_VERSION,
  createEmptyDocument,
  touch,
  type BankExpenseImportSummary,
  type BankStatement,
  type CashDocument,
  type DateRange,
  type CashError,
} from '../domain/model';
import {
  bankStatementSchema,
  cashDocumentSchema,
  validationErrorFromIssues,
} from '../domain/schema';
import type { ArchiveSession } from '../shared/archive';
import type { BackupState } from '../shared/backup';
import {
  applyBankImport,
  bankAccountLabel,
  bankPeriodProblem,
  planBankImport,
  type BankImportPlan,
  type BankReviewChoice,
} from '../domain/bank-accounts';
import { localDate } from '../domain/calendar';
import { quoteNumberingError } from '../domain/quotes';

export type SaveStatus =
  | 'Nessun archivio'
  | 'Modifiche non salvate'
  | 'Salvataggio'
  | 'Salvato'
  | 'Dati da correggere'
  | 'Errore di salvataggio'
  | 'Conflitto esterno'
  | 'Sola lettura';
/** A statement read from a file, waiting for the user to confirm its summary. */
export interface BankImportPreview {
  accountId: string;
  statement: BankStatement;
  plan: BankImportPlan;
  context: number;
  documentId: string;
  path?: string;
}
export type ArchiveDecision = 'save' | 'recovery' | 'discard' | 'cancel';
type Listener = () => void;

export class AppState {
  backup: BackupState | null = null;
  backupLoading = false;
  backupError: CashError | null = null;
  private notifiedBackupProblem: string | null = null;
  private backupVersion = 0;
  private unsubscribeBackup?: () => void;
  get archiveOperationPending(): boolean {
    return this.restoringBackup;
  }
  acceptBackupState(next: BackupState): void {
    this.backupVersion++;
    this.backup = next;
    this.backupLoading = false;
    this.backupError = null;
    const problem = next.error ?? next.warning;
    const key = problem
      ? JSON.stringify([problem.code, problem.message, problem.details])
      : null;
    if (
      problem &&
      problem.code !== 'CANCELLED' &&
      key !== this.notifiedBackupProblem
    )
      toast.add({
        type: 'error',
        title: 'Backup da verificare',
        description: `${problem.message} Consulta Impostazioni → Backup.`,
      });
    if (key !== null || !next.running) this.notifiedBackupProblem = key;
    this.emit();
  }
  async refreshBackups(): Promise<void> {
    const version = this.backupVersion;
    this.backupLoading = !this.backup;
    this.emit();
    try {
      const result = await window.cash.backup.getState();
      if (result.ok && this.backupVersion === version)
        this.acceptBackupState(result.value);
      else if (!result.ok && this.backupVersion === version) {
        this.backupError = result.error;
        this.emit();
      }
    } catch (cause) {
      this.backupError = {
        code: 'IO',
        source: 'backup',
        message: 'Impossibile leggere lo stato del backup.',
        action: 'Aggiorna la cronologia per riprovare.',
        details: [String(cause)],
      };
    } finally {
      this.backupLoading = false;
      this.emit();
    }
  }
  session: ArchiveSession | null = null;
  status: SaveStatus = 'Nessun archivio';
  error: CashError | null = null;
  private listeners = new Set<Listener>();
  private pendingSaves: { document: CashDocument; version: number }[] = [];
  private saving = false;
  private savePromise: Promise<void> = Promise.resolve();
  private mutationVersion = 0;
  private sessionVersion = 0;
  financialSyncing = false;
  bankExpenseImporting = false;
  bankExpenseImportSummary: BankExpenseImportSummary | null = null;
  bankImportPreview: BankImportPreview | null = null;
  private archiveContextVersion = 0;
  financialSyncError: CashError | null = null;
  private restoringBackup = false;
  private requestArchiveDecision?: (
    allowSave: boolean,
  ) => Promise<ArchiveDecision>;

  get document(): CashDocument | undefined {
    return this.session?.document;
  }
  get archiveContext(): number {
    return this.archiveContextVersion;
  }
  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  async initialize(): Promise<void> {
    this.unsubscribeBackup?.();
    this.unsubscribeBackup = window.cash.backup.onState((next) =>
      this.acceptBackupState(next),
    );
    window.cash.onExternalChange((error) => {
      this.error = error;
      this.status = 'Conflitto esterno';
      this.emit();
    });
    window.cash.onArchiveReloaded((session) => {
      this.accept(session);
    });
    const result = await window.cash.archive.openLast();
    if (result.ok && result.value) this.accept(result.value);
    else if (!result.ok && result.error.code !== 'CANCELLED') {
      this.error = result.error;
      this.emit();
    }
    await this.refreshBackups();
  }

  async create(): Promise<void> {
    if (!(await this.mayReplaceSession())) return;
    const result = await window.cash.archive.create(createEmptyDocument());
    if (result.ok) this.accept(result.value);
    else if (result.error.code !== 'CANCELLED') {
      this.error = result.error;
      this.emit();
    }
  }

  async open(): Promise<void> {
    if (!(await this.mayReplaceSession())) return;
    const result = await window.cash.archive.open();
    if (result.ok) this.accept(result.value);
    else if (result.error.code !== 'CANCELLED') {
      this.error = result.error;
      this.emit();
    }
  }

  private accept(
    session: ArchiveSession,
    error: CashError | null = null,
  ): void {
    if (
      session.document?.documentId !== this.document?.documentId ||
      session.path !== this.session?.path
    ) {
      this.financialSyncError = null;
      this.bankExpenseImportSummary = null;
      this.bankImportPreview = null;
      this.archiveContextVersion++;
    }
    this.session = session;
    this.mutationVersion = 0;
    this.pendingSaves = [];
    this.sessionVersion += 1;
    this.status = session.readOnly ? 'Sola lettura' : 'Salvato';
    this.error = session.headerOnly
      ? {
          code: 'SCHEMA_NEWER',
          source: 'archive',
          message:
            'Per aprire questo archivio serve una versione più recente di Cash',
          action:
            'Questa versione di Cash non può leggere l’archivio. I tuoi dati non sono stati modificati. Verifica gli aggiornamenti e, se disponibili, installali. Dopo il riavvio, riapri l’archivio.',
          details: [
            session.path,
            `Schema archivio: ${session.schemaVersion ?? 'non disponibile'} · Schema supportato: ${CURRENT_SCHEMA_VERSION}.`,
            ...(session.storageVersion
              ? [`Versione archivio SQLite: ${session.storageVersion}.`]
              : []),
            `Revisione: ${session.token.revision} · Sola lettura: contenuto non disponibile in questa versione.`,
          ],
        }
      : error;
    window.cash.setDirty(false);
    this.emit();
  }

  acceptNativeSession(session: ArchiveSession): void {
    this.accept(session);
  }
  /** Reads the account's bank file and prepares its summary; nothing changes until confirmed. */
  async importBankExpenses(accountId: string): Promise<void> {
    if (
      this.bankExpenseImporting ||
      !this.document ||
      this.session?.readOnly ||
      this.status === 'Conflitto esterno'
    )
      return;
    const account = this.document.bankAccounts.find(
      (entry) => entry.id === accountId,
    );
    if (!account?.bank) {
      this.setError({
        code: 'VALIDATION',
        message: account
          ? 'Scegli prima la banca del conto in Impostazioni → Conti bancari.'
          : 'Scegli un conto esistente prima di importare.',
      });
      return;
    }
    const context = this.archiveContextVersion;
    const documentId = this.document.documentId;
    const path = this.session?.path;
    this.bankExpenseImporting = true;
    this.bankExpenseImportSummary = null;
    this.bankImportPreview = null;
    this.emit();
    try {
      const result = await window.cash.bankExpenses.importFile(account.bank);
      if (
        context !== this.archiveContextVersion ||
        this.document?.documentId !== documentId ||
        this.session?.path !== path
      ) {
        this.setError({
          code: 'CONFLICT',
          message:
            'Archivio cambiato durante l’importazione. Ripeti la selezione del file.',
        });
        return;
      }
      if (!result.ok) {
        if (result.error.code !== 'CANCELLED') this.setError(result.error);
        return;
      }
      if (
        !this.document ||
        this.session?.readOnly ||
        this.hasExternalConflict()
      )
        return;
      const parsed = bankStatementSchema.safeParse(result.value);
      if (!parsed.success) {
        this.setError(validationErrorFromIssues(parsed.error.issues));
        return;
      }
      if (parsed.data.bank !== account.bank) {
        this.setError({
          code: 'VALIDATION',
          message: `Il file non è un estratto ${account.bank}.`,
        });
        return;
      }
      this.bankImportPreview = {
        accountId,
        statement: parsed.data,
        plan: planBankImport(
          this.document.bankExpenses,
          accountId,
          parsed.data.rows,
        ),
        context,
        documentId,
        path,
      };
    } catch {
      this.setError({
        code: 'IO',
        message:
          'Importazione bancaria non riuscita. Nessun movimento è stato importato.',
      });
    } finally {
      this.bankExpenseImporting = false;
      this.emit();
    }
  }

  /** Applies the confirmed summary in one mutation; succeeds only once it is saved. */
  async confirmBankImport(
    choices: BankReviewChoice[],
    covered?: DateRange,
  ): Promise<boolean> {
    const preview = this.bankImportPreview;
    if (!preview || !this.document) return false;
    this.bankImportPreview = null;
    const { accountId, statement } = preview;
    const account = this.document.bankAccounts.find(
      (entry) => entry.id === accountId,
    );
    if (
      preview.context !== this.archiveContextVersion ||
      this.document.documentId !== preview.documentId ||
      this.session?.path !== preview.path ||
      !account
    ) {
      this.setError({
        code: 'CONFLICT',
        message:
          'Archivio cambiato durante l’importazione. Ripeti la selezione del file.',
      });
      return false;
    }
    // The commit must compare the same rows with the same movements the summary showed.
    const plan = planBankImport(
      this.document.bankExpenses,
      accountId,
      statement.rows,
    );
    if (JSON.stringify(plan) !== JSON.stringify(preview.plan)) {
      this.setError({
        code: 'CONFLICT',
        message:
          'I movimenti sono cambiati durante il riepilogo. Ripeti l’importazione.',
      });
      return false;
    }
    const problem =
      covered && bankPeriodProblem(statement.rows, covered, localDate());
    if (problem) {
      this.setError({ code: 'VALIDATION', message: problem });
      return false;
    }
    const pending = Object.values(statement.skipped).reduce((a, b) => a + b, 0);
    let result: ReturnType<typeof applyBankImport> | undefined;
    try {
      if (
        !this.mutate((document) => {
          result = applyBankImport(
            document,
            accountId,
            plan,
            choices,
            pending,
            covered,
          );
        })
      )
        return false;
    } catch (cause) {
      this.setError({
        code: 'VALIDATION',
        message: cause instanceof Error ? cause.message : String(cause),
      });
      return false;
    }
    await this.save();
    // An archive opened meanwhile already cleared the summary: report nothing for it.
    if (preview.context !== this.archiveContextVersion) return false;
    // shortcut: an edit made while saving also reads as unsaved, until that edit is saved too.
    const saved = this.isSaved();
    this.bankExpenseImportSummary = {
      status: saved ? 'saved' : 'unsaved',
      accountName: bankAccountLabel(account),
      ...result!,
      present: plan.present,
      skipped: statement.skipped,
      ...(covered ? { covered } : {}),
    };
    const pendingText = pending ? ` · ${pending} non definitivi` : '';
    toast.add({
      type: saved ? 'success' : 'error',
      title: `${saved ? 'Importazione completata' : 'Importazione non salvata'} · ${bankAccountLabel(account)}`,
      description: `${result!.added} movimenti importati · ${plan.present} già presenti${pendingText}.${saved ? '' : ' Risolvi l’errore di salvataggio prima di chiudere l’archivio.'}`,
    });
    this.emit();
    return saved;
  }

  cancelBankImport(): void {
    const preview = this.bankImportPreview;
    this.bankImportPreview = null;
    const account = this.document?.bankAccounts.find(
      (entry) => entry.id === preview?.accountId,
    );
    if (account) {
      this.bankExpenseImportSummary = {
        status: 'cancelled',
        accountName: bankAccountLabel(account),
      };
      toast.add({
        type: 'info',
        title: `Importazione annullata · ${bankAccountLabel(account)}`,
        description: 'Nessun movimento importato.',
      });
    }
    this.emit();
  }
  private hasExternalConflict(): boolean {
    return this.status === 'Conflitto esterno';
  }
  async syncFinancialData(): Promise<void> {
    if (
      this.financialSyncing ||
      !this.document ||
      this.session?.readOnly ||
      this.status === 'Conflitto esterno'
    )
      return;
    const companyId = this.document.settings.fic.company?.id;
    if (!this.document.settings.fic.enabled || !companyId) {
      this.setError({
        code: 'MISSING_DATA',
        message:
          'Configura e attiva Fatture in Cloud prima di aggiornare i dati.',
      });
      return;
    }
    const documentId = this.document.documentId;
    const path = this.session?.path;
    const acquiredAt = this.document.financialSnapshot?.acquiredAt;
    const sameContext = () =>
      this.document?.documentId === documentId &&
      this.session?.path === path &&
      this.document.settings.fic.enabled &&
      this.document.settings.fic.company?.id === companyId &&
      this.document.financialSnapshot?.acquiredAt === acquiredAt;
    this.financialSyncing = true;
    this.financialSyncError = null;
    this.emit();
    try {
      await this.save();
      if (!sameContext() || !this.isSaved()) return;
      const result = await window.cash.fic.syncFinancialData({ companyId });
      if (!sameContext()) {
        this.setError({
          code: 'CONFLICT',
          message:
            'Archivio, azienda o snapshot cambiato durante l’aggiornamento. Ripeti la sincronizzazione.',
        });
        return;
      }
      if (!result.ok) {
        this.financialSyncError = result.error;
        this.setError(result.error);
        return;
      }
      if (result.value.company.id !== companyId) {
        this.setError({
          code: 'SOURCE_INVALID',
          message: 'Lo snapshot ricevuto appartiene a un’altra azienda.',
        });
        return;
      }
      if (
        this.mutate((document) => {
          document.financialSnapshot = result.value;
        })
      )
        this.notifyFicSuccess(
          'Dati Fatture in Cloud aggiornati',
          'Lo snapshot finanziario è stato aggiornato.',
        );
    } catch {
      this.financialSyncError = {
        code: 'SOURCE_UNAVAILABLE',
        source: 'FattureInCloud',
        message:
          'Aggiornamento finanziario non riuscito. Lo snapshot precedente resta disponibile.',
      };
      this.setError(this.financialSyncError);
    } finally {
      this.financialSyncing = false;
      this.emit();
    }
  }
  setArchiveDecisionHandler(
    handler: (allowSave: boolean) => Promise<ArchiveDecision>,
  ): void {
    this.requestArchiveDecision = handler;
  }

  mutate(mutator: (document: CashDocument) => void): boolean {
    if (
      this.restoringBackup ||
      !this.session?.document ||
      this.session.readOnly ||
      this.status === 'Conflitto esterno'
    )
      return false;
    const next = structuredClone(this.session.document);
    mutator(next);
    const validation = cashDocumentSchema.safeParse(next);
    if (!validation.success) {
      this.error = validationErrorFromIssues(validation.error.issues);
      this.emit();
      return false;
    }
    const numberingError = quoteNumberingError(
      this.session.document,
      validation.data,
    );
    if (numberingError) {
      this.setError({ code: 'VALIDATION', message: numberingError });
      return false;
    }
    this.mutationVersion += 1;
    this.session = { ...this.session, document: validation.data };
    this.pendingSaves.push({
      document: validation.data,
      version: this.mutationVersion,
    });
    this.status = 'Modifiche non salvate';
    this.error = null;
    window.cash.setDirty(true);
    this.emit();
    void this.save();
    return true;
  }

  async save(): Promise<void> {
    if (this.saving) return this.savePromise;
    if (
      this.restoringBackup ||
      !this.session?.document ||
      this.session.readOnly ||
      this.status === 'Conflitto esterno' ||
      this.status === 'Salvato'
    )
      return;
    if (!this.pendingSaves.length) {
      this.pendingSaves.push({
        document: this.session.document,
        version: this.mutationVersion,
      });
    }
    this.saving = true;
    this.savePromise = this.savePromise
      .then(async () => {
        while (this.pendingSaves.length) {
          if (
            this.restoringBackup ||
            !this.session?.document ||
            this.session.readOnly ||
            this.hasExternalConflict()
          )
            return;
          const pending = this.pendingSaves[0]!;
          const snapshot = this.session;
          const savingSessionVersion = this.sessionVersion;
          const savingError = this.error;
          this.status = 'Salvataggio';
          this.emit();
          let result: Awaited<ReturnType<typeof window.cash.archive.save>>;
          try {
            result = await window.cash.archive.save(
              snapshot.path,
              pending.document,
              snapshot.token,
            );
          } catch (cause) {
            result = {
              ok: false,
              error: {
                code: 'IO',
                source: 'archive',
                message:
                  'Comunicazione interrotta durante il salvataggio. Le modifiche restano non salvate.',
                details: [String(cause)],
              },
            };
          }
          if (savingSessionVersion !== this.sessionVersion) continue;
          if (result.ok) {
            this.pendingSaves.shift();
            if (this.hasExternalConflict()) {
              this.session = { ...result.value, document: this.document };
              window.cash.setDirty(true);
              this.emit();
              return;
            }
            if (this.mutationVersion === pending.version) {
              this.accept(
                result.value,
                this.error !== savingError ? this.error : null,
              );
            } else {
              this.session = { ...result.value, document: this.document };
              this.status = 'Modifiche non salvate';
              window.cash.setDirty(true);
              this.emit();
            }
          } else {
            if (!this.hasExternalConflict()) this.error = result.error;
            this.status =
              this.hasExternalConflict() || result.error.code === 'CONFLICT'
                ? 'Conflitto esterno'
                : result.error.code === 'VALIDATION'
                  ? 'Dati da correggere'
                  : 'Errore di salvataggio';
            window.cash.setDirty(true);
            this.emit();
            return;
          }
        }
      })
      .finally(() => {
        this.saving = false;
      });
    await this.savePromise;
  }

  async recovery(): Promise<boolean> {
    if (!this.document) return false;
    const result = await window.cash.archive.saveRecovery(this.document);
    if (!result.ok && result.error.code !== 'CANCELLED') {
      this.error = result.error;
      this.emit();
    }
    return result.ok;
  }

  markExportForVerification(quoteId: string, attemptId: string): boolean {
    if (!this.session?.document) return false;
    const document = structuredClone(this.session.document);
    const quote = document.quotes.find((quote) => quote.id === quoteId);
    const attempt = quote?.exportAttempts.find(
      (entry) => entry.id === attemptId,
    );
    if (!attempt || !quote) return false;
    attempt.outcome = 'uncertain';
    touch(attempt);
    touch(quote);
    this.session = { ...this.session, document };
    // Keep the unsaved response in its logical snapshot without retrying the save.
    const pending = this.pendingSaves.at(-1);
    if (pending?.version === this.mutationVersion) pending.document = document;
    if (this.status !== 'Conflitto esterno')
      this.status = 'Errore di salvataggio';
    window.cash.setDirty(true);
    this.emit();
    return true;
  }

  async restoreBackup(): Promise<void> {
    if (!this.session || this.restoringBackup) return;
    this.restoringBackup = true;
    const context = this.archiveContextVersion;
    try {
      // A save already sent must finish before selecting the backup to restore.
      await this.savePromise;
      if (this.archiveContextVersion !== context) {
        this.setError({
          code: 'CONFLICT',
          message:
            'Archivio cambiato prima del ripristino. Ripeti l’operazione.',
        });
        return;
      }
      const session = this.session;
      if (!(await this.mayReplaceSession(false))) return;
      if (this.session !== session) {
        this.setError({
          code: 'CONFLICT',
          message:
            'Archivio cambiato durante la scelta di ripristino. Ripeti l’operazione.',
        });
        return;
      }
      const result = await window.cash.archive.restoreBackup(
        session.path,
        session.token,
      );
      if (this.session !== session) {
        this.setError({
          code: 'CONFLICT',
          message:
            'Archivio cambiato durante il ripristino. Riapri l’archivio ripristinato.',
        });
        return;
      }
      if (result.ok) this.accept(result.value);
      else if (result.error.code !== 'CANCELLED') this.setError(result.error);
    } catch (cause) {
      this.setError({
        code: 'IO',
        source: 'archive',
        message:
          'Esito del ripristino non disponibile. Riapri l’archivio per verificarlo.',
        details: [String(cause)],
      });
    } finally {
      this.restoringBackup = false;
      if (this.status === 'Modifiche non salvate') void this.save();
    }
  }

  async restoreFromBackup(id?: string): Promise<void> {
    if (this.restoringBackup || this.backup?.running) return;
    await this.savePromise;
    if (!(await this.mayReplaceSession())) return;
    this.restoringBackup = true;
    this.emit();
    try {
      const result = await window.cash.backup.restore(id);
      if (result.ok) {
        this.accept(result.value);
        await this.refreshBackups();
      } else if (result.error.code !== 'CANCELLED') this.setError(result.error);
    } catch (cause) {
      this.setError({
        code: 'IO',
        source: 'backup',
        message:
          'Ripristino non riuscito. Riapri l’archivio per verificarne lo stato.',
        details: [String(cause)],
      });
    } finally {
      this.restoringBackup = false;
      this.emit();
      if (this.status === 'Modifiche non salvate') void this.save();
    }
  }

  private async mayReplaceSession(allowSave = true): Promise<boolean> {
    if (this.restoringBackup && allowSave) return false;
    if (
      !this.session ||
      this.status === 'Salvato' ||
      this.status === 'Sola lettura'
    )
      return true;
    const choice = (await this.requestArchiveDecision?.(allowSave)) ?? 'cancel';
    if (choice === 'save') {
      if (!allowSave) return false;
      await this.save();
      return this.isSaved();
    }
    if (choice === 'recovery') return this.recovery();
    return choice === 'discard';
  }

  private isSaved(): boolean {
    return this.status === 'Salvato';
  }

  clearError(): void {
    this.error = null;
    this.emit();
  }
  notifyFicSuccess(title: string, description: string): void {
    toast.add({ type: 'success', title, description });
  }
  setError(error: CashError, options: { notify?: boolean } = {}): void {
    this.error = error;
    if (error.source === 'FattureInCloud' && options.notify !== false) {
      const persistent = ['EXPORT_UNCERTAIN', 'IO', 'CONFLICT'].includes(
        error.code,
      );
      toast.add({
        type:
          error.code === 'EXPORT_UNCERTAIN' || error.code === 'RATE_LIMIT'
            ? 'warning'
            : 'error',
        title:
          error.code === 'RATE_LIMIT'
            ? 'Limite API raggiunto'
            : error.code === 'CREDENTIALS'
              ? 'Collegamento Fatture in Cloud da verificare'
              : error.code === 'EXPORT_UNCERTAIN'
                ? 'Esito esportazione da verificare'
                : 'Operazione Fatture in Cloud non riuscita',
        description: persistent
          ? 'Consulta il messaggio persistente e il tentativo nell’archivio prima di ripetere l’operazione.'
          : [error.message, error.action].filter(Boolean).join(' '),
      });
    }
    this.emit();
  }
}

export const state = new AppState();
