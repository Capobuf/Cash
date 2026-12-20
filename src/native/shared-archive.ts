import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import {
  copyFile,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { hostname } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { z } from 'zod';
import { err, ok, type CashError, type Result } from '../domain/model';
import type { ArchiveSession } from '../shared/archive';
import {
  decideSync,
  type SharedBase,
  type SharedDecision,
  type SharedNote,
  type SharedState,
} from '../shared/shared-archive';
import { checksum, validateBackupDirectory } from './backups';
import { databaseError, logEvent, tagged } from './diagnostics';
import { checkArchiveCopy, snapshotArchive } from './persistence';
import { createSafetyCopy } from './safety-copies';

// The shared folder (synchronized by Google Drive for desktop) only ever holds
// closed, verified copies: the live SQLite file stays on the local disk.
export const SHARED_NAME = 'Cash.sqlite';
export const NOTE_NAME = 'Cash-stato.json';

export interface SharedConfig {
  folder: string;
  computerId: string;
  base?: SharedBase;
}
export interface SharedServices {
  current(): ArchiveSession | null;
  dirty(): boolean;
  stagingRoot: string;
  readConfig(): Promise<Result<SharedConfig | null>>;
  writeConfig(config: SharedConfig | null): Promise<Result<void>>;
  /** Makes a verified copy the local archive; the data it replaces become a safety copy. */
  pull(path: string): Promise<Result<ArchiveSession>>;
  changed(state: SharedState): void;
}
/** What a synchronization found, for the dialogs that settle it. */
export interface SharedOutcome {
  decision: SharedDecision;
  note?: SharedNote;
  /** When the copy on Drive was saved, if it was read. */
  sharedUpdatedAt?: string;
  /** The local archive was replaced by the copy on Drive. */
  pulled?: boolean;
}
interface Staged {
  path: string;
  sha256: string;
  documentId: string;
  updatedAt: string;
}

const noteSchema = z.object({
  state: z.enum(['in-uso', 'libero']),
  computer: z.string(),
  computerId: z.string(),
  at: z.string(),
  sha256: z.string().optional(),
});

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw result.error;
  return result.value;
}
async function shaOf(path: string): Promise<string | undefined> {
  try {
    return (await checksum(path)).hash;
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw cause;
  }
}
const when = (value: string) => new Date(value).toLocaleString('it-IT');

/** Why the archive was not handed over, in the user's words. */
export function sharedProblem(outcome: SharedOutcome): CashError {
  const { decision, note } = outcome;
  const message =
    decision.action === 'choose'
      ? 'Questo computer e Google Drive hanno versioni diverse dell’archivio.'
      : decision.action !== 'wait'
        ? 'Archivio sincronizzato.'
        : decision.reason === 'in-use'
          ? `Cash risulta aperto su ${note?.computer ?? 'un altro computer'}${note ? ` (ultima attività: ${when(note.at)})` : ''}.`
          : decision.reason === 'syncing'
            ? 'Google Drive non ha ancora scaricato l’ultima versione dell’archivio.'
            : 'La copia dell’archivio su Google Drive non è disponibile.';
  return {
    code: 'CONFLICT',
    source: 'archive',
    message,
    action:
      'Le modifiche fatte su questo computer restano qui: sincronizza da Impostazioni → Dati e backup.',
  };
}

/**
 * One archive for several computers, used one at a time, through a folder
 * that Google Drive for desktop synchronizes (KeePass-like): the shared copy is
 * read into a local staging file and verified before use, and replaced only by
 * a verified copy, by rename, after checking it is still the copy this
 * computer last saw. Nothing is ever merged: diverging versions are kept.
 */
export class SharedArchive {
  private state: SharedState = { folder: null, status: 'off', strays: [] };
  /** This computer has taken the archive: it publishes it and releases it. */
  held = false;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private services: SharedServices) {}

  get snapshot(): SharedState {
    return structuredClone(this.state);
  }
  private set(next: Partial<SharedState>): void {
    this.state = { ...this.state, ...next };
    this.services.changed(this.snapshot);
  }
  private serial<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task, task);
    this.queue = result.catch(() => undefined);
    return result;
  }
  private fail(cause: unknown, message: string): CashError {
    const problem =
      cause &&
      typeof cause === 'object' &&
      'code' in cause &&
      'message' in cause &&
      !('stack' in cause)
        ? (cause as CashError)
        : databaseError(
            cause,
            'IO',
            // Messages of tagged errors are already written for the user.
            cause instanceof Error && 'cashCode' in cause
              ? cause.message
              : message,
            'archive',
            'Verifica che Google Drive per desktop sia attivo e la cartella raggiungibile, poi riprova.',
          );
    this.set({ status: 'error', error: problem });
    void logEvent({
      operation: 'shared-sync',
      outcome: 'error',
      error: problem,
      recoverable: true,
    });
    return problem;
  }

  async refresh(): Promise<Result<SharedState>> {
    const config = await this.services.readConfig();
    if (!config.ok) return config;
    if (!config.value) this.set({ folder: null, status: 'off', strays: [] });
    else if (this.state.folder !== config.value.folder)
      this.set({ folder: config.value.folder });
    return ok(this.snapshot);
  }

  selectFolder(folder: string): Promise<Result<SharedState>> {
    return this.serial(async () => {
      try {
        if (!isAbsolute(folder))
          throw tagged(
            'VALIDATION',
            'Scegli una cartella con percorso completo.',
          );
        const session = this.services.current();
        if (
          session &&
          resolve(dirname(session.path)).toLowerCase() ===
            resolve(folder).toLowerCase()
        )
          throw tagged(
            'VALIDATION',
            'Scegli una cartella diversa da quella dell’archivio di lavoro.',
          );
        await validateBackupDirectory(folder);
        const existing = unwrap(await this.services.readConfig());
        if (existing && this.held && existing.folder !== folder)
          await this.writeNote(existing, 'libero', existing.base?.sha256).catch(
            () => undefined,
          );
        // A different folder holds an unknown copy: the first synchronization compares contents.
        const config: SharedConfig = {
          folder,
          computerId: existing?.computerId ?? randomUUID(),
          ...(existing?.folder === folder && existing.base
            ? { base: existing.base }
            : {}),
        };
        unwrap(await this.services.writeConfig(config));
        this.held = false;
        this.set({
          folder,
          status: 'syncing',
          strays: [],
          holder: undefined,
          error: undefined,
        });
        return ok(this.snapshot);
      } catch (cause) {
        return err(
          this.fail(cause, 'Cartella di Google Drive non utilizzabile.'),
        );
      }
    });
  }

  disable(): Promise<Result<SharedState>> {
    return this.serial(async () => {
      try {
        const existing = unwrap(await this.services.readConfig());
        if (existing && this.held)
          await this.writeNote(existing, 'libero', existing.base?.sha256).catch(
            () => undefined,
          );
        unwrap(await this.services.writeConfig(null));
        this.held = false;
        this.state = { folder: null, status: 'off', strays: [] };
        this.set({});
        return ok(this.snapshot);
      } catch (cause) {
        return err(this.fail(cause, 'Disattivazione non riuscita.'));
      }
    });
  }

  /**
   * Brings the local archive and the shared copy together when that is safe:
   * publishes local changes, takes a newer copy, or reports what needs a choice.
   */
  sync(
    options: { ignoreNote?: boolean; closing?: boolean } = {},
  ): Promise<Result<SharedOutcome>> {
    return this.serial(() => this.syncNow(options));
  }
  private async syncNow({
    ignoreNote = false,
    closing = false,
  }): Promise<Result<SharedOutcome>> {
    let staged: Staged | undefined;
    try {
      const config = unwrap(await this.services.readConfig());
      if (!config) {
        this.set({ folder: null, status: 'off', strays: [] });
        return ok({ decision: { action: 'none' } });
      }
      this.set({ folder: config.folder, status: 'syncing', error: undefined });
      await this.cleanup(config);
      const sharedPath = join(config.folder, SHARED_NAME);
      const [note, sha, strays] = await Promise.all([
        this.readNote(config.folder),
        shaOf(sharedPath),
        this.strays(config.folder),
      ]);
      let shared: { sha256: string; documentId?: string } | undefined = sha
        ? { sha256: sha }
        : undefined;
      if (sha && sha !== config.base?.sha256) {
        staged = await this.stage(sharedPath);
        shared = { sha256: staged.sha256, documentId: staged.documentId };
      }
      const session = this.services.current();
      if (session?.readOnly)
        throw tagged(
          'SCHEMA_NEWER',
          'L’archivio di questo computer è in sola lettura: aggiorna Cash prima di sincronizzare.',
        );
      const decision = decideSync({
        ...(config.base ? { base: config.base } : {}),
        ...(session
          ? {
              local: {
                documentId: session.token.documentId,
                revision: session.token.revision,
              },
            }
          : {}),
        ...(shared ? { shared } : {}),
        ...(note ? { note } : {}),
        computerId: config.computerId,
        ignoreNote,
      });
      const outcome: SharedOutcome = {
        decision,
        ...(note ? { note } : {}),
        ...(staged ? { sharedUpdatedAt: staged.updatedAt } : {}),
      };
      this.state.strays = strays;
      if (decision.action === 'wait' || decision.action === 'choose') {
        this.held = false;
        this.set({
          status:
            decision.action === 'choose'
              ? 'diverged'
              : decision.reason === 'in-use'
                ? 'in-use'
                : decision.reason === 'syncing'
                  ? 'waiting-drive'
                  : 'missing',
          holder:
            decision.action === 'wait' && decision.reason === 'in-use' && note
              ? { computer: note.computer, since: note.at }
              : undefined,
        });
        return ok(outcome);
      }
      if (decision.action === 'pull') {
        // At close nothing local is new, and the other computer's note stays as it is.
        if (closing) return ok(outcome);
        // Unsaved edits would be overwritten: retried at the next synchronization.
        if (this.services.dirty()) {
          this.set({ status: 'syncing' });
          return ok(outcome);
        }
        await this.pullFrom(config, staged!);
        outcome.pulled = true;
      }
      if (decision.action === 'push') await this.push(config, sha);
      // The note changes only when there is news: Drive need not upload it every round.
      if (decision.action !== 'none' || !this.held || closing)
        await this.writeNote(
          config,
          closing ? 'libero' : 'in-uso',
          config.base?.sha256,
        );
      this.held = !closing;
      this.set({
        status: 'synced',
        lastSyncAt: new Date().toISOString(),
        holder: undefined,
        error: undefined,
      });
      return ok(outcome);
    } catch (cause) {
      return err(
        this.fail(cause, 'Sincronizzazione con Google Drive non riuscita.'),
      );
    } finally {
      if (staged) await rm(staged.path, { force: true }).catch(() => undefined);
    }
  }

  /** Settles diverging versions; the version not kept becomes a safety copy. */
  resolve(keep: 'drive' | 'local'): Promise<Result<SharedOutcome>> {
    return this.serial(async () => {
      let staged: Staged | undefined;
      try {
        const config = unwrap(await this.services.readConfig());
        if (!config)
          throw tagged('VALIDATION', 'L’archivio condiviso non è attivo.');
        const sharedPath = join(config.folder, SHARED_NAME);
        const sha = await shaOf(sharedPath);
        staged = sha ? await this.stage(sharedPath) : undefined;
        if (keep === 'drive') {
          if (!staged)
            throw tagged(
              'FILE_NOT_FOUND',
              'La copia su Google Drive non è disponibile.',
            );
          await this.pullFrom(config, staged);
        } else {
          const session = this.services.current();
          if (!session?.document || session.readOnly)
            throw tagged(
              'VALIDATION',
              'Su questo computer non c’è un archivio da caricare.',
            );
          if (staged)
            await createSafetyCopy(
              staged.path,
              'drive',
              undefined,
              session.path,
            );
          await this.push(config, staged?.sha256);
        }
        await this.writeNote(config, 'in-uso', config.base?.sha256);
        this.held = true;
        this.set({
          status: 'synced',
          lastSyncAt: new Date().toISOString(),
          holder: undefined,
          error: undefined,
        });
        return ok({
          decision: { action: keep === 'drive' ? 'pull' : 'push' },
          pulled: keep === 'drive',
        });
      } catch (cause) {
        return err(
          this.fail(cause, 'Sincronizzazione con Google Drive non riuscita.'),
        );
      } finally {
        if (staged)
          await rm(staged.path, { force: true }).catch(() => undefined);
      }
    });
  }

  /** At close: publishes the last saved state and frees the archive. */
  async release(): Promise<Result<void>> {
    if (!this.held) return ok(undefined);
    const result = await this.sync({ closing: true });
    if (!result.ok) return result;
    return ['none', 'push', 'pull'].includes(result.value.decision.action)
      ? ok(undefined)
      : err(sharedProblem(result.value));
  }

  /** A private, verified copy of the shared file: SQLite never opens the Drive file. */
  private async stage(source: string): Promise<Staged> {
    await mkdir(this.services.stagingRoot, { recursive: true });
    const path = join(
      this.services.stagingRoot,
      `shared-${randomUUID()}.sqlite`,
    );
    try {
      await copyFile(source, path, constants.COPYFILE_EXCL);
      const { hash } = await checksum(path);
      const check = await checkArchiveCopy(path);
      if (check.status !== 'ready' && check.status !== 'needs-migration')
        throw (
          check.error ??
          tagged('DB_CORRUPT', 'La copia su Google Drive non è leggibile.')
        );
      return {
        path,
        sha256: hash,
        documentId: check.inspection!.header.documentId,
        updatedAt: check.inspection!.header.updatedAt,
      };
    } catch (cause) {
      await rm(path, { force: true }).catch(() => undefined);
      throw cause;
    }
  }

  private async pullFrom(config: SharedConfig, staged: Staged): Promise<void> {
    const session = unwrap(await this.services.pull(staged.path));
    const base: SharedBase = {
      sha256: staged.sha256,
      documentId: session.token.documentId,
      revision: session.token.revision,
    };
    unwrap(await this.services.writeConfig({ ...config, base }));
    config.base = base;
    void logEvent({
      operation: 'shared-pull',
      outcome: 'ok',
      detail: { revision: base.revision },
    });
  }

  /** Publishes the saved state over `expected`, the copy this computer last saw. */
  private async push(
    config: SharedConfig,
    expected: string | undefined,
  ): Promise<void> {
    const session = this.services.current();
    if (!session?.document || session.readOnly)
      throw tagged('VALIDATION', 'Nessun archivio da caricare.');
    const token = { ...session.token };
    const sharedPath = join(config.folder, SHARED_NAME);
    await mkdir(this.services.stagingRoot, { recursive: true });
    const snapshot = join(
      this.services.stagingRoot,
      `shared-${randomUUID()}.sqlite`,
    );
    const temp = join(
      config.folder,
      `.Cash-condiviso-${config.computerId}-${randomUUID()}.tmp`,
    );
    try {
      // A self-contained file (no -wal), verified like a backup.
      unwrap(await snapshotArchive(session.path, snapshot, token));
      const { hash } = await checksum(snapshot);
      await copyFile(snapshot, temp, constants.COPYFILE_EXCL);
      if ((await checksum(temp)).hash !== hash)
        throw new Error(
          'La copia scritta nella cartella di Google Drive non corrisponde a quella verificata.',
        );
      // shortcut: another computer can still replace the copy between this check and the rename; the next synchronization then finds diverging versions and asks.
      if ((await shaOf(sharedPath)) !== expected)
        throw tagged(
          'CONFLICT',
          'La copia su Google Drive è cambiata durante il caricamento: sincronizza di nuovo.',
        );
      // Drive only ever sees the old complete file or the new complete file.
      await rename(temp, sharedPath);
      const base: SharedBase = {
        sha256: hash,
        documentId: token.documentId,
        revision: token.revision,
      };
      unwrap(await this.services.writeConfig({ ...config, base }));
      config.base = base;
      void logEvent({
        operation: 'shared-push',
        outcome: 'ok',
        detail: { revision: token.revision },
      });
    } finally {
      await rm(temp, { force: true }).catch(() => undefined);
      await rm(snapshot, { force: true }).catch(() => undefined);
    }
  }

  private async readNote(folder: string): Promise<SharedNote | undefined> {
    let text: string;
    try {
      text = await readFile(join(folder, NOTE_NAME), 'utf8');
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw cause;
    }
    try {
      return noteSchema.parse(JSON.parse(text));
    } catch {
      // A note that cannot be read announces nothing: the copies are still compared.
      return undefined;
    }
  }
  private async writeNote(
    config: SharedConfig,
    state: SharedNote['state'],
    sha256: string | undefined,
  ): Promise<void> {
    const note: SharedNote = {
      state,
      computer: hostname(),
      computerId: config.computerId,
      at: new Date().toISOString(),
      ...(sha256 ? { sha256 } : {}),
    };
    const temp = join(
      config.folder,
      `.Cash-stato-${config.computerId}-${randomUUID()}.tmp`,
    );
    try {
      await writeFile(temp, JSON.stringify(note, null, 2), {
        encoding: 'utf8',
        flag: 'wx',
        flush: true,
      });
      await rename(temp, join(config.folder, NOTE_NAME));
    } finally {
      await rm(temp, { force: true }).catch(() => undefined);
    }
  }
  /** Other `Cash*.sqlite` files, such as the copies Drive makes on a conflict. */
  private async strays(folder: string): Promise<string[]> {
    return (await readdir(folder, { withFileTypes: true }))
      .filter(
        (entry) =>
          entry.isFile() &&
          /^cash.*\.sqlite$/i.test(entry.name) &&
          entry.name !== SHARED_NAME,
      )
      .map((entry) => entry.name);
  }
  /** Leftovers of this computer's interrupted operations. */
  private async cleanup(config: SharedConfig): Promise<void> {
    const mine = new RegExp(
      `^\\.Cash-(condiviso|stato)-${config.computerId}-[a-f0-9-]{36}\\.tmp$`,
    );
    for (const name of await readdir(config.folder))
      if (mine.test(name)) await rm(join(config.folder, name), { force: true });
    try {
      for (const name of await readdir(this.services.stagingRoot))
        if (/^shared-[a-f0-9-]{36}\.sqlite$/.test(name))
          await rm(join(this.services.stagingRoot, name), { force: true });
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause;
    }
  }
}
