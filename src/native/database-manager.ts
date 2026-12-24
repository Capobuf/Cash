import { join } from 'node:path';
import {
  err,
  ok,
  type CashDocument,
  type CashError,
  type Result,
} from '../domain/model';
import type {
  ArchiveInspection,
  ArchiveSession,
  ConcurrencyToken,
} from '../shared/archive';
import { isRestorable, type BackupState } from '../shared/backup';
import type {
  DatabaseOperation,
  DatabasePhase,
  DatabaseState,
} from '../shared/database';
import { BackupManager } from './backups';
import { logEvent } from './diagnostics';
import {
  archiveStorage,
  archiveWarnings,
  restoreArchiveCopy,
  waitForArchiveSaves,
} from './persistence';
import {
  readPreferences,
  rememberArchive,
  updatePreferences,
} from './preferences';
import { SharedArchive } from './shared-archive';
import type { SharedState } from '../shared/shared-archive';
import { STORAGE_VERSION } from './sqlite-document';

const waiting: Record<DatabaseOperation, string> = {
  open: 'Attendi il completamento dell’apertura dell’archivio.',
  restore: 'Attendi il completamento del ripristino.',
  verify: 'Attendi il completamento della verifica del file.',
};
/** Failures that leave nothing to recover: the user simply has no archive yet. */
const benign = new Set(['CANCELLED', 'CONFLICT', 'FILE_NOT_FOUND']);

export interface RestorePreview {
  inspection: ArchiveInspection;
  destination: string;
  replacesCurrent: boolean;
}

/**
 * The single coordinator of the database lifecycle:
 * it owns the active archive, the lifecycle phase and the exclusive operations;
 * persistence, migrations, safety copies and backups stay in their modules.
 */
export class DatabaseManager {
  current: ArchiveSession | null = null;
  dirty = false;
  readonly backups: BackupManager;
  readonly shared: SharedArchive;
  operation: DatabaseOperation | null = null;
  private saves = 0;
  private phase: DatabasePhase = 'initializing';
  private error: CashError | null = null;

  constructor(
    private services: {
      userData: string;
      defaultBackupDestination: string;
      /** A close prompt is open or Cash is shutting down. */
      closing(): boolean;
      changed(state: DatabaseState): void;
      backupChanged(state: BackupState): void;
      sharedChanged?(state: SharedState): void;
      /** The active archive changed under the renderer. */
      reloaded(session: ArchiveSession): void;
    },
  ) {
    this.backups = new BackupManager({
      current: () => this.current,
      dirty: () => this.dirty,
      blocked: () => this.operation !== null || services.closing(),
      defaultDestination: services.defaultBackupDestination,
      stagingRoot: join(services.userData, 'backup-staging'),
      changed: services.backupChanged,
      localWarnings: () =>
        this.current ? archiveWarnings(this.current.path) : [],
    });
    this.shared = new SharedArchive({
      current: () => this.current,
      dirty: () => this.dirty,
      stagingRoot: join(services.userData, 'shared-staging'),
      readConfig: async () => {
        const preferences = await readPreferences();
        return preferences.ok
          ? ok(preferences.value.shared ?? null)
          : preferences;
      },
      writeConfig: (shared) =>
        updatePreferences({ shared: shared ?? undefined }),
      // The restore flow: verified staging, safety copy of the replaced data.
      // The renderer hears of it here, whoever started the synchronization.
      pull: async (path) => {
        const pulled = await this.restore(
          async () => ok(path),
          async () => true,
        );
        if (pulled.ok) services.reloaded(pulled.value);
        return pulled;
      },
      changed: (state) => services.sharedChanged?.(state),
    });
  }

  get state(): DatabaseState {
    return { phase: this.phase, operation: this.operation, error: this.error };
  }
  private set(phase: DatabasePhase): void {
    this.phase = phase;
    this.services.changed(this.state);
  }
  /** The phase that follows from the active archive once nothing is running. */
  private settle(): void {
    if (this.operation || this.saves) return;
    this.set(
      !this.current
        ? this.error
          ? 'blocking-error'
          : 'no-archive'
        : this.current.readOnly
          ? 'read-only'
          : this.error
            ? 'recoverable-error'
            : 'ready',
    );
  }

  /** Why `intent` cannot start now, or null. */
  conflict(intent: DatabaseOperation | 'update' | 'other'): CashError | null {
    const busy = (message: string): CashError => ({
      code: 'CONFLICT',
      source: 'archive',
      message,
    });
    if (this.operation) return busy(waiting[this.operation]);
    if (this.services.closing())
      return busy('Cash è in chiusura o attende una tua conferma.');
    if (intent === 'restore' && this.backups.busy)
      return busy('Attendi il completamento del backup.');
    if (intent === 'update' && this.backups.busy)
      return {
        ...busy(
          'Attendi il completamento del backup o del ripristino prima di installare l’aggiornamento.',
        ),
        action: 'Consulta Impostazioni → Dati e backup.',
      };
    if (intent === 'update' && (this.dirty || this.saves))
      return busy('Salva le modifiche all’archivio prima di aggiornare Cash.');
    return null;
  }

  /** Runs an exclusive operation; it never overlaps another one. */
  async exclusive<T>(
    operation: DatabaseOperation,
    task: () => Promise<Result<T>>,
  ): Promise<Result<T>> {
    const problem = this.conflict(operation);
    if (problem) return err(problem);
    this.operation = operation;
    this.services.changed(this.state);
    try {
      const result = await task();
      // An archive that does not open blocks Cash until it is restored or replaced.
      if (
        operation === 'open' &&
        !result.ok &&
        !this.current &&
        !benign.has(result.error.code)
      )
        this.error = result.error;
      return result;
    } finally {
      this.operation = null;
      this.settle();
      void this.backups.check();
    }
  }

  /** Makes `next` the active archive. */
  replace(next: ArchiveSession): void {
    if (this.current && this.current.path !== next.path)
      archiveStorage.close(this.current.path);
    this.current = next;
    this.error = null;
    this.settle();
    void this.backups.check();
  }

  /** Remembers `session` as the last archive, then activates it. */
  async remember(session: ArchiveSession): Promise<Result<ArchiveSession>> {
    const remembered = await rememberArchive(session.path);
    if (!remembered.ok) {
      if (this.current?.path !== session.path)
        archiveStorage.close(session.path);
      return remembered;
    }
    this.replace(session);
    return ok(session);
  }

  /** Opens an archive, migrating it when needed (D2); call inside `exclusive('open')`. */
  async openArchive(path: string): Promise<Result<ArchiveSession>> {
    const inspection = await archiveStorage.inspect(path);
    this.set(
      inspection.ok && inspection.value.storageVersion < STORAGE_VERSION
        ? 'migrating'
        : 'opening',
    );
    return archiveStorage.open(path);
  }

  canSave(path: string): boolean {
    return (
      this.current?.path === path &&
      !this.current.readOnly &&
      this.operation !== 'restore'
    );
  }
  async save(
    path: string,
    document: CashDocument,
    token: ConcurrencyToken,
  ): Promise<Result<ArchiveSession>> {
    if (!this.canSave(path))
      return err({
        code: 'CONFLICT',
        source: 'archive',
        message: 'Sessione archivio non valida o in sola lettura.',
      });
    const saving = this.current;
    this.saves++;
    this.set('saving');
    try {
      const result = await archiveStorage.save(path, document, token);
      if (this.current === saving) {
        if (result.ok) this.current = result.value;
        // A stale token is an external change, reported apart; anything else is a save problem.
        if (result.ok || result.error.code !== 'CONFLICT')
          this.error = result.ok ? null : result.error;
      }
      return result;
    } finally {
      this.saves--;
      this.settle();
      if (!this.saves) void this.backups.check();
    }
  }

  /**
   * Where a restore writes: the active archive, else the last one Cash used
   * (it may be the one that does not open), else the default of a clean
   * installation. Existing archives are never moved (D5).
   */
  async restoreDestination(): Promise<Result<string>> {
    if (this.current) return ok(this.current.path);
    const preferences = await readPreferences();
    if (!preferences.ok) return preferences;
    const last = preferences.value.lastArchivePath;
    return ok(
      last?.toLowerCase().endsWith('.sqlite')
        ? last
        : join(this.services.userData, 'Cash.sqlite'),
    );
  }

  /** The one restore flow: history entry or external file, archive open or not (D5). */
  restore(
    select: () => Promise<Result<string>>,
    confirm: (preview: RestorePreview) => Promise<boolean>,
  ): Promise<Result<ArchiveSession>> {
    return this.exclusive('restore', async () => {
      await waitForArchiveSaves();
      const previous = this.current;
      const source = await select();
      if (!source.ok) return source;
      const staged = await this.backups.stageRestore(source.value);
      if (!staged.ok) return staged;
      try {
        const destination = await this.restoreDestination();
        if (!destination.ok) return destination;
        const { inspection } = staged.value;
        if (
          !(await confirm({
            inspection,
            destination: destination.value,
            replacesCurrent: Boolean(previous),
          }))
        )
          return err({ code: 'CANCELLED', message: 'Ripristino annullato.' });
        if (this.current !== previous)
          return err({
            code: 'CONFLICT',
            message:
              'Archivio cambiato durante il ripristino. Ripeti l’operazione.',
          });
        this.set('restoring');
        const { documentId } = inspection.header;
        const result = await restoreArchiveCopy(
          staged.value.path,
          destination.value,
          true,
          Math.max(
            this.backups.knownRevision(documentId),
            previous?.token.documentId === documentId
              ? previous.token.revision
              : 0,
          ),
        );
        void logEvent({
          operation: 'restore',
          outcome: result.ok ? 'ok' : 'error',
          storageVersion: inspection.storageVersion,
          ...(result.ok ? {} : { error: result.error }),
        });
        if (!result.ok) return result;
        // The restored data is on disk now: the session must follow it even if
        // the preference cannot be written.
        this.dirty = false;
        this.replace(result.value);
        const remembered = await rememberArchive(result.value.path);
        if (!remembered.ok) {
          this.services.reloaded(result.value);
          return remembered;
        }
        return result;
      } finally {
        await this.backups.releaseRestore(staged.value.path);
      }
    });
  }

  /** History entries must be restorable before any staging starts. */
  async historySource(id: string): Promise<Result<string>> {
    const selected = await this.backups.managedEntry(id);
    if (!selected.ok) return selected;
    if (!isRestorable(selected.value))
      return err(
        selected.value.error ?? {
          code: 'BACKUP_UNAVAILABLE',
          source: 'backup',
          message: 'La copia selezionata non può essere ripristinata ora.',
        },
      );
    return ok(selected.value.path);
  }
}
