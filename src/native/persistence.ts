import { open, link, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { DatabaseSync, backup } from 'node:sqlite';
import {
  CURRENT_SCHEMA_VERSION,
  err,
  ok,
  type CashDocument,
  type CashError,
  type CashErrorCode,
  type Result,
} from '../domain/model';
import {
  cashDocumentSchema,
  parseDocument,
  validationErrorFromIssues,
} from '../domain/schema';
import type {
  ArchiveInspection,
  ArchiveSession,
  ArchiveStorage,
  ConcurrencyToken,
} from '../shared/archive';
import type { CopyStatus } from '../shared/backup';
import { inspectJsonArchive, readLegacyDocument } from './legacy-import';
import { migrationAvailable, runSchemaMigrations } from './sqlite-migrations';
import { quoteNumberingError } from '../domain/quotes';
import {
  APPLICATION_ID,
  STORAGE_VERSION,
  checkIntegrity,
  createSchema,
  documentRows,
  readDocument,
  readHeader,
  writeDocumentRows,
  type DocumentRows,
} from './sqlite-document';
import { databaseError, logEvent, tagged } from './diagnostics';
import {
  createSafetyCopy,
  pruneSafetyCopies,
  quarantine,
} from './safety-copies';

interface Connection {
  db: DatabaseSync;
  rows: DocumentRows;
  document: CashDocument;
  busy: boolean;
  closing: boolean;
  recoveryPointAt?: number;
  recoveryPointError?: CashError;
}
const connections = new Map<string, Connection>();
let saveQueue: Promise<unknown> = Promise.resolve();
// A new local recovery point at most once a day of continuous editing.
const RECOVERY_POINT_INTERVAL = 24 * 3600_000;

function failure<T>(
  cause: unknown,
  message: string,
  fallback: CashErrorCode = 'IO',
): Result<T> {
  return err(databaseError(cause, fallback, message, 'archive'));
}
function configure(db: DatabaseSync): void {
  db.exec(
    'PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;',
  );
  if (
    db.prepare('PRAGMA foreign_keys').get()!.foreign_keys !== 1 ||
    db.prepare('PRAGMA busy_timeout').get()!.timeout !== 5000 ||
    db.prepare('PRAGMA journal_mode').get()!.journal_mode !== 'wal' ||
    db.prepare('PRAGMA synchronous').get()!.synchronous !== 2
  )
    throw new Error(
      'Il runtime non supporta le impostazioni SQLite richieste.',
    );
}
function readonly(path: string): DatabaseSync {
  return new DatabaseSync(path, { readOnly: true });
}
function version(db: DatabaseSync): number {
  return Number(db.prepare('PRAGMA user_version').get()!.user_version);
}
function recognize(db: DatabaseSync): void {
  if (
    db.prepare('PRAGMA application_id').get()!.application_id !== APPLICATION_ID
  )
    throw tagged('DB_CORRUPT', 'Il database SQLite non è un archivio Cash.');
}
function session(path: string, document: CashDocument): ArchiveSession {
  return {
    path,
    document,
    token: { documentId: document.documentId, revision: document.revision },
    readOnly: false,
    storageVersion: STORAGE_VERSION,
  };
}
function matches(db: DatabaseSync, token: ConcurrencyToken): boolean {
  const header = readHeader(db);
  return (
    header.documentId === token.documentId && header.revision === token.revision
  );
}
const conflict = (): Result<never> =>
  err({
    code: 'CONFLICT',
    source: 'archive',
    message: 'Archivio modificato o sessione terminata: operazione bloccata.',
    action: 'Salva una copia di recupero oppure scarta e ricarica.',
  });

export function closeArchive(path: string): void {
  const key = resolve(path);
  const connection = connections.get(key);
  if (connection) {
    connection.closing = true;
    if (!connection.busy) connection.db.close();
    connections.delete(key);
  }
}
export function closeAllArchives(): void {
  for (const path of connections.keys()) closeArchive(path);
}
/** Protection problems of the open archive that did not stop saving. */
export function archiveWarnings(path: string): CashError[] {
  const problem = connections.get(resolve(path))?.recoveryPointError;
  return problem ? [problem] : [];
}

export async function inspectArchive(
  path: string,
): Promise<Result<ArchiveInspection>> {
  let db: DatabaseSync | undefined;
  try {
    const info = await stat(path);
    db = readonly(path);
    recognize(db);
    return ok({
      header: readHeader(db),
      storageVersion: version(db),
      size: info.size,
    });
  } catch (cause) {
    return failure(cause, 'Impossibile ispezionare l’archivio SQLite.');
  } finally {
    db?.close();
  }
}

export async function openArchive(
  path: string,
): Promise<Result<ArchiveSession>> {
  let db: DatabaseSync | undefined;
  try {
    await stat(path);
    const handle = await open(path, 'r');
    const signature = Buffer.alloc(16);
    try {
      await handle.read(signature, 0, 16, 0);
    } finally {
      await handle.close();
    }
    if (signature.toString('utf8') !== 'SQLite format 3\0') {
      const legacy = await inspectJsonArchive(path);
      return legacy.ok
        ? err({
            code: 'MIGRATION_REQUIRED',
            source: 'archive',
            message:
              'L’archivio JSON deve essere importato in un nuovo SQLite. L’originale verrà conservato.',
          })
        : legacy;
    }
    if (/^(\\\\|\/\/)/.test(path))
      return err({
        code: 'VALIDATION',
        source: 'archive',
        message: 'Il database attivo deve risiedere su disco locale.',
      });
    // Unsupported schemas are inspected read-only before any PRAGMA that writes.
    db = readonly(path);
    recognize(db);
    const storageVersion = version(db);
    const header = readHeader(db);
    checkIntegrity(db);
    if (
      storageVersion > STORAGE_VERSION ||
      header.schemaVersion > CURRENT_SCHEMA_VERSION
    ) {
      return ok({
        path,
        token: { documentId: header.documentId, revision: header.revision },
        readOnly: true,
        headerOnly: true,
        schemaVersion: header.schemaVersion,
        storageVersion,
      });
    }
    db.close();
    db = undefined;
    if (storageVersion < STORAGE_VERSION) await runSchemaMigrations(path);
    let connection = connections.get(resolve(path));
    if (connection?.busy) return conflict();
    if (!connection) {
      db = new DatabaseSync(path);
      recognize(db);
      if (
        version(db) !== STORAGE_VERSION ||
        readHeader(db).schemaVersion !== CURRENT_SCHEMA_VERSION
      )
        throw new Error('Schema archivio cambiato durante l’apertura.');
      configure(db);
      db.exec('BEGIN');
      let document: CashDocument;
      try {
        checkIntegrity(db);
        document = readDocument(db);
        db.exec('COMMIT');
      } catch (cause) {
        db.exec('ROLLBACK');
        throw cause;
      }
      connection = {
        db,
        document,
        rows: documentRows(document),
        busy: false,
        closing: false,
      };
      connections.set(resolve(path), connection);
      db = undefined;
    } else {
      connection.db.exec('BEGIN');
      try {
        const document = readDocument(connection.db);
        connection.db.exec('COMMIT');
        connection.document = document;
        connection.rows = documentRows(document);
      } catch (cause) {
        connection.db.exec('ROLLBACK');
        throw cause;
      }
    }
    return ok(session(path, structuredClone(connection.document)));
  } catch (cause) {
    return failure(
      cause,
      'Impossibile aprire l’archivio SQLite; seleziona un archivio o un backup valido.',
    );
  } finally {
    db?.close();
  }
}

function temporaryPath(path: string): string {
  return join(dirname(path), `.${basename(path)}.${randomUUID()}.tmp`);
}
async function writeNew(path: string, document: CashDocument): Promise<void> {
  let db: DatabaseSync | undefined;
  const temp = temporaryPath(path);
  try {
    const handle = await open(temp, 'wx');
    await handle.close();
    db = new DatabaseSync(temp);
    configure(db);
    db.exec('BEGIN IMMEDIATE');
    try {
      createSchema(db);
      writeDocumentRows(db, documentRows(document));
      checkIntegrity(db, true);
      const reconstructed = readDocument(db);
      if (
        !isDeepStrictEqual(
          JSON.parse(JSON.stringify(document)),
          JSON.parse(JSON.stringify(reconstructed)),
        )
      )
        throw new Error(
          'Il round-trip completo SQLite non corrisponde ai dati di origine.',
        );
      db.exec('COMMIT');
    } catch (cause) {
      db.exec('ROLLBACK');
      throw cause;
    }
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    db.close();
    db = undefined;
    // An exclusive link publishes a closed file without overwriting a target
    // that appeared during import (rename would overwrite it).
    await link(temp, path);
  } finally {
    db?.close();
    await rm(temp, { force: true });
  }
}
function localPath(path: string): Result<void> {
  if (/^(\\\\|\/\/)/.test(path))
    return err({
      code: 'VALIDATION',
      source: 'archive',
      message:
        'L’archivio attivo deve risiedere su disco locale, fuori da cartelle sincronizzate.',
    });
  if (!path.toLowerCase().endsWith('.sqlite'))
    return err({
      code: 'VALIDATION',
      source: 'archive',
      field: 'path',
      message: 'Il nome dell’archivio deve terminare con .sqlite.',
    });
  return ok(undefined);
}
export async function createArchive(
  path: string,
  document: CashDocument,
): Promise<Result<ArchiveSession>> {
  const valid = localPath(path);
  if (!valid.ok) return valid;
  const parsed = cashDocumentSchema.safeParse({
    ...document,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    revision: 1,
  });
  if (!parsed.success)
    return err(validationErrorFromIssues(parsed.error.issues));
  try {
    await writeNew(path, parsed.data);
    return await openArchive(path);
  } catch (cause) {
    return failure(
      cause,
      'Creazione atomica non riuscita. Nessun file preesistente è stato sovrascritto.',
    );
  }
}

export async function importJsonArchive(
  source: string,
  destination: string,
): Promise<Result<ArchiveSession>> {
  const valid = localPath(destination);
  if (!valid.ok) return valid;
  const document = await readLegacyDocument(source);
  if (!document.ok) return document;
  try {
    await writeNew(destination, document.value);
    return await openArchive(destination);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'EEXIST')
      return err({
        code: 'CONFLICT',
        source: 'archive',
        field: 'path',
        message:
          'Il file di destinazione esiste già e non è stato sovrascritto.',
        action:
          'Scegli un altro nome per importare il JSON oppure usa Apri archivio per aprire lo SQLite esistente. L’originale JSON e i suoi backup sono stati conservati.',
      });
    return failure(
      cause,
      'Importazione non riuscita. L’archivio JSON originale e i suoi backup sono stati conservati.',
    );
  }
}

async function consistentBackup(
  path: string,
  destination: string,
  expected?: ConcurrencyToken,
): Promise<void> {
  const temp = temporaryPath(destination);
  let source: DatabaseSync | undefined;
  let copy: DatabaseSync | undefined;
  try {
    source = readonly(path);
    recognize(source);
    await backup(source, temp);
    copy = new DatabaseSync(temp);
    recognize(copy);
    checkIntegrity(copy, true);
    if (expected && !matches(copy, expected))
      throw tagged(
        'CONFLICT',
        'Il backup non corrisponde alla revisione attesa.',
      );
    readDocument(copy);
    if (
      copy.prepare('PRAGMA journal_mode=DELETE').get()!.journal_mode !==
      'delete'
    )
      throw new Error(
        'Impossibile chiudere il backup SQLite come copia autonoma.',
      );
    copy.close();
    copy = undefined;
    source.close();
    source = undefined;
    await rename(temp, destination);
  } finally {
    copy?.close();
    source?.close();
    await rm(temp, { force: true });
  }
}

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const result = saveQueue.then(task, task);
  saveQueue = result;
  return result;
}

export async function waitForArchiveSaves(): Promise<void> {
  await saveQueue;
}

// Only snapshot acquisition shares the save queue; destination I/O runs later.
export function snapshotArchive(
  path: string,
  destination: string,
  token: ConcurrencyToken,
): Promise<Result<ArchiveInspection>> {
  return enqueue(async () => {
    const connection = connections.get(resolve(path));
    if (!connection || connection.closing) return conflict();
    connection.busy = true;
    try {
      if (!matches(connection.db, token)) return conflict();
      await stat(path);
      await consistentBackup(path, destination, token);
      return await verifyArchiveCopy(destination, token);
    } catch (cause) {
      return failure(
        cause,
        'Snapshot della revisione salvata non riuscito.',
        'BACKUP_FAILED',
      );
    } finally {
      connection.busy = false;
      if (connection.closing) connection.db.close();
    }
  });
}

/** Strict check: a copy of the current schema, ready to be used as is. */
export async function verifyArchiveCopy(
  path: string,
  expected?: ConcurrencyToken,
): Promise<Result<ArchiveInspection>> {
  let db: DatabaseSync | undefined;
  try {
    const info = await stat(path);
    db = readonly(path);
    recognize(db);
    const header = readHeader(db);
    const storageVersion = version(db);
    if (
      storageVersion > STORAGE_VERSION ||
      header.schemaVersion > CURRENT_SCHEMA_VERSION
    )
      return err({
        code: 'SCHEMA_NEWER',
        source: 'archive',
        message:
          'Il backup richiede una versione più recente di Cash. Aggiorna Cash.',
      });
    checkIntegrity(db, true);
    if (
      storageVersion !== STORAGE_VERSION ||
      header.schemaVersion !== CURRENT_SCHEMA_VERSION
    )
      throw tagged(
        'MIGRATION_REQUIRED',
        'Il backup richiede una migrazione SQLite supportata.',
      );
    cashDocumentSchema.parse(readDocument(db));
    if (expected && !matches(db, expected))
      throw tagged(
        'DB_CORRUPT',
        'Identità o revisione del backup diversa da quella acquisita.',
      );
    return ok({ header, storageVersion, size: info.size });
  } catch (cause) {
    return failure(
      cause,
      'Backup Cash non valido o non leggibile.',
      'DB_CORRUPT',
    );
  } finally {
    db?.close();
  }
}

export interface CopyCheck {
  status: Exclude<CopyStatus, 'migratable' | 'pending'>;
  inspection?: ArchiveInspection;
  error?: CashError;
}
const unavailableCodes: CashErrorCode[] = [
  'DB_BUSY',
  'PERMISSION_DENIED',
  'FILE_NOT_FOUND',
];
/**
 * Classifies a copy read-only, without changing it: an older schema is not
 * damage. Deep checks of migration happen on a staging copy (prepareRestoreCopy).
 */
export async function checkArchiveCopy(
  path: string,
  expected?: ConcurrencyToken,
): Promise<CopyCheck> {
  let db: DatabaseSync | undefined;
  let inspection: ArchiveInspection | undefined;
  try {
    const info = await stat(path);
    db = readonly(path);
    recognize(db);
    const storageVersion = version(db);
    const header = readHeader(db);
    inspection = { header, storageVersion, size: info.size };
    if (
      storageVersion > STORAGE_VERSION ||
      header.schemaVersion > CURRENT_SCHEMA_VERSION
    )
      return {
        status: 'newer',
        inspection,
        error: {
          code: 'SCHEMA_NEWER',
          source: 'backup',
          message: 'Questa copia richiede una versione più recente di Cash.',
          action: 'Aggiorna Cash per ripristinarla.',
        },
      };
    if (!migrationAvailable(storageVersion))
      return {
        status: 'unsupported',
        inspection,
        error: {
          code: 'SCHEMA_UNSUPPORTED',
          source: 'backup',
          message: 'Questa copia usa un formato che Cash non può più migrare.',
        },
      };
    checkIntegrity(db, true);
    if (expected && !matches(db, expected))
      throw tagged(
        'DB_CORRUPT',
        'Identità o revisione della copia diversa da quella registrata.',
      );
    if (storageVersion < STORAGE_VERSION)
      return { status: 'needs-migration', inspection };
    readDocument(db);
    return { status: 'ready', inspection };
  } catch (cause) {
    const error = databaseError(
      cause,
      'DB_CORRUPT',
      'Copia non leggibile o danneggiata.',
      'backup',
    );
    return {
      status: unavailableCodes.includes(error.code) ? 'unavailable' : 'damaged',
      ...(inspection ? { inspection } : {}),
      error,
    };
  } finally {
    db?.close();
  }
}

// The source is already a private, verified staging copy, never the user's backup.
export async function prepareRestoreCopy(
  path: string,
): Promise<Result<ArchiveInspection>> {
  const inspection = await inspectArchive(path);
  if (!inspection.ok) return inspection;
  if (
    inspection.value.storageVersion > STORAGE_VERSION ||
    inspection.value.header.schemaVersion > CURRENT_SCHEMA_VERSION
  )
    return err({
      code: 'SCHEMA_NEWER',
      source: 'archive',
      message:
        'Il backup richiede una versione più recente di Cash. Aggiorna Cash.',
    });
  try {
    // The original stays untouched, so the disposable copy needs no safety copy.
    if (inspection.value.storageVersion < STORAGE_VERSION)
      await runSchemaMigrations(path, undefined, undefined, undefined, false);
    const db = new DatabaseSync(path);
    try {
      checkIntegrity(db, true);
      readDocument(db);
      if (
        db.prepare('PRAGMA journal_mode=DELETE').get()!.journal_mode !==
        'delete'
      )
        throw new Error('Copia ripristinata non autonoma.');
    } finally {
      db.close();
    }
    return await verifyArchiveCopy(path);
  } catch (cause) {
    return failure(
      cause,
      'Verifica o migrazione del backup non riuscita.',
      'MIGRATION_FAILED',
    );
  }
}

/**
 * Restores a verified staging copy into `destination` (D5):
 * a readable archive keeps its file and gets the content transactionally,
 * after a mandatory safety copy; an archive that cannot be opened is moved to
 * quarantine first. The restored state keeps the copy's identity with a
 * revision above every known one (`knownRevision`), so no revision number
 * ever names two different states.
 */
export async function restoreArchiveCopy(
  source: string,
  destination: string,
  replaceExisting = false,
  knownRevision = 0,
): Promise<Result<ArchiveSession>> {
  const valid = localPath(destination);
  if (!valid.ok) return valid;
  const verified = await verifyArchiveCopy(source);
  if (!verified.ok) return verified;
  const operationId = randomUUID();
  const header = verified.value.header;
  let quarantined: string | undefined;
  if (replaceExisting) {
    let exists = false;
    try {
      await stat(destination);
      exists = true;
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== 'ENOENT')
        return failure(
          cause,
          'Impossibile verificare l’archivio da ripristinare.',
        );
    }
    if (exists) {
      const connection = connections.get(resolve(destination));
      const opened = connection
        ? ok(session(destination, connection.document))
        : await openArchive(destination);
      // A busy archive may be healthy: never move it aside.
      if (!opened.ok && opened.error.code === 'DB_BUSY') return opened;
      if (opened.ok && !opened.value.readOnly) {
        const restored = await replaceArchiveContents(
          destination,
          opened.value.token,
          source,
          knownRevision,
        );
        if (!restored.ok && !connection) closeArchive(destination);
        void logEvent({
          operation: 'restore',
          operationId,
          phase: 'replace',
          outcome: restored.ok ? 'ok' : 'error',
          ...(restored.ok ? {} : { error: restored.error }),
        });
        return restored;
      }
      // Not usable as is (damaged, foreign, newer, failed migration): keep it
      // intact in quarantine; restoring must not depend on reading it.
      closeArchive(destination);
      try {
        quarantined = await quarantine(destination);
      } catch (cause) {
        const result = failure<ArchiveSession>(
          cause,
          'Ripristino non avviato: l’archivio corrente non può essere messo da parte.',
          'RESTORE_FAILED',
        );
        void logEvent({
          operation: 'restore',
          operationId,
          phase: 'quarantine',
          outcome: 'error',
          error: (result as { error: CashError }).error,
          recoverable: true,
        });
        return result;
      }
      void logEvent({
        operation: 'restore',
        operationId,
        phase: 'quarantine',
        outcome: 'ok',
        detail: { reason: opened.ok ? 'read-only' : opened.error.code },
      });
    }
  }
  const temp = temporaryPath(destination);
  let result: Result<ArchiveSession>;
  try {
    await consistentBackup(source, temp, header);
    const db = new DatabaseSync(temp);
    try {
      db.prepare(
        'UPDATE archive_metadata SET revision=?, updatedAt=? WHERE singleton=1',
      ).run(
        Math.max(header.revision, knownRevision) + 1,
        new Date().toISOString(),
      );
      checkIntegrity(db, true);
      readDocument(db);
    } finally {
      db.close();
    }
    await link(temp, destination);
    result = await openArchive(destination);
  } catch (cause) {
    result = failure(
      cause,
      quarantined
        ? 'Ripristino non riuscito. L’archivio precedente è conservato nelle copie di sicurezza.'
        : 'Ripristino non riuscito. Nessun archivio esistente è stato sovrascritto.',
      'RESTORE_FAILED',
    );
  } finally {
    try {
      await rm(temp, { force: true });
    } catch (cause) {
      closeArchive(destination);
      result = failure(
        cause,
        'Pulizia del ripristino non riuscita. Il nuovo archivio è conservato; riaprilo esplicitamente.',
      );
    }
  }
  void logEvent({
    operation: 'restore',
    operationId,
    phase: 'publish',
    outcome: result.ok ? 'ok' : 'error',
    ...(result.ok ? {} : { error: result.error }),
    detail: { quarantined: Boolean(quarantined) },
  });
  return result;
}

/** The local recovery point of the session: best effort, never blocks a save. */
async function recoveryPoint(
  path: string,
  connection: Connection,
  token: ConcurrencyToken,
): Promise<void> {
  if (
    connection.recoveryPointAt &&
    Date.now() - connection.recoveryPointAt < RECOVERY_POINT_INTERVAL
  )
    return;
  connection.recoveryPointAt = Date.now();
  try {
    await createSafetyCopy(path, 'session', token);
    delete connection.recoveryPointError;
    await pruneSafetyCopies(
      path,
      async (copy) => (await checkArchiveCopy(copy)).status !== 'damaged',
    ).catch(() => undefined);
  } catch (cause) {
    connection.recoveryPointError = databaseError(
      cause,
      'BACKUP_FAILED',
      'Punto di ripristino locale non creato: le modifiche vengono comunque salvate.',
      'backup',
      'Verifica spazio e permessi della cartella dell’archivio. Cash riproverà alla prossima apertura.',
    );
    void logEvent({
      operation: 'recovery-point',
      outcome: 'error',
      error: connection.recoveryPointError,
      recoverable: true,
    });
  }
}

export function saveArchive(
  path: string,
  document: CashDocument,
  token: ConcurrencyToken,
): Promise<Result<ArchiveSession>> {
  const connection = connections.get(resolve(path));
  const snapshot = structuredClone(document);
  return enqueue(async () => {
    if (!connection || connection !== connections.get(resolve(path)))
      return conflict();
    const parsed = cashDocumentSchema.safeParse({
      ...snapshot,
      documentId: token.documentId,
      revision: token.revision + 1,
      updatedAt: new Date().toISOString(),
    });
    if (!parsed.success)
      return err(validationErrorFromIssues(parsed.error.issues));
    const db = connection.db;
    let transaction = false;
    connection.busy = true;
    try {
      await stat(path);
      if (connection.closing) return conflict();
      // Taken before the write lock, so the transaction stays short.
      if (matches(db, token)) await recoveryPoint(path, connection, token);
      if (connection.closing) return conflict();
      db.exec('BEGIN IMMEDIATE');
      transaction = true;
      recognize(db);
      if (
        version(db) !== STORAGE_VERSION ||
        readHeader(db).schemaVersion !== CURRENT_SCHEMA_VERSION
      )
        throw tagged(
          'SCHEMA_NEWER',
          'Schema archivio cambiato; riapri con una versione compatibile di Cash.',
        );
      if (!matches(db, token)) {
        db.exec('ROLLBACK');
        transaction = false;
        return conflict();
      }
      const numberingError = quoteNumberingError(
        connection.document,
        parsed.data,
      );
      if (numberingError) {
        db.exec('ROLLBACK');
        transaction = false;
        return err({ code: 'VALIDATION', message: numberingError });
      }
      const rows = documentRows(parsed.data);
      writeDocumentRows(db, rows, connection.rows, token);
      db.exec('COMMIT');
      transaction = false;
      connection.document = parsed.data;
      connection.rows = rows;
      return ok(session(path, structuredClone(parsed.data)));
    } catch (cause) {
      if (transaction) {
        try {
          db.exec('ROLLBACK');
        } catch (rollback) {
          const result = failure<ArchiveSession>(
            tagged(
              'ROLLBACK_FAILED',
              'Rollback del salvataggio non riuscito.',
              new AggregateError([cause, rollback]),
            ),
            'Salvataggio e rollback non riusciti. Riapri l’archivio: SQLite completerà il recupero.',
          );
          void logEvent({
            operation: 'save',
            outcome: 'error',
            error: (result as { error: CashError }).error,
            rollback: 'failed',
          });
          return result;
        }
      }
      const result = failure<ArchiveSession>(
        cause,
        'Salvataggio atomico non riuscito; le modifiche restano non salvate.',
      );
      void logEvent({
        operation: 'save',
        outcome: 'error',
        error: (result as { error: CashError }).error,
        rollback: transaction ? 'ok' : 'not-needed',
        recoverable: true,
      });
      return result;
    } finally {
      connection.busy = false;
      if (connection.closing) db.close();
    }
  });
}

export async function saveRecoveryCopy(
  path: string,
  document: CashDocument,
): Promise<Result<ArchiveSession>> {
  const now = new Date().toISOString();
  const result = await createArchive(path, {
    ...structuredClone(document),
    documentId: randomUUID(),
    revision: 1,
    createdAt: now,
    updatedAt: now,
  });
  if (result.ok) closeArchive(path);
  return result;
}

/** Replaces the content of the open archive with a verified copy, in one transaction. */
function replaceArchiveContents(
  path: string,
  token: ConcurrencyToken,
  source: string,
  knownRevision: number,
): Promise<Result<ArchiveSession>> {
  const connection = connections.get(resolve(path));
  return enqueue(async () => {
    if (!connection || connection !== connections.get(resolve(path)))
      return conflict();
    const db = connection.db;
    let copy: DatabaseSync | undefined;
    let transaction = false;
    connection.busy = true;
    try {
      await stat(path);
      if (connection.closing) return conflict();
      copy = readonly(source);
      recognize(copy);
      checkIntegrity(copy, true);
      if (version(copy) !== STORAGE_VERSION)
        throw tagged('SCHEMA_UNSUPPORTED', 'Schema del backup non supportato.');
      const content = readDocument(copy);
      copy.close();
      copy = undefined;
      const restored = parseDocument({
        ...content,
        revision:
          Math.max(
            content.revision,
            knownRevision,
            content.documentId === token.documentId ? token.revision : 0,
          ) + 1,
        updatedAt: new Date().toISOString(),
      });
      // Mandatory and verified: without it the current data are not touched.
      await createSafetyCopy(path, 'restore', token);
      if (connection.closing) return conflict();
      db.exec('BEGIN IMMEDIATE');
      transaction = true;
      recognize(db);
      if (
        version(db) !== STORAGE_VERSION ||
        readHeader(db).schemaVersion !== CURRENT_SCHEMA_VERSION
      )
        throw new Error('Schema archivio cambiato durante il ripristino.');
      if (!matches(db, token)) {
        db.exec('ROLLBACK');
        transaction = false;
        return conflict();
      }
      const rows = documentRows(restored);
      writeDocumentRows(db, rows, connection.rows, token);
      checkIntegrity(db, true);
      if (!isDeepStrictEqual(readDocument(db), restored))
        throw new Error('Verifica del ripristino fallita.');
      db.exec('COMMIT');
      transaction = false;
      connection.document = restored;
      connection.rows = rows;
      return ok(session(path, structuredClone(restored)));
    } catch (cause) {
      if (transaction) db.exec('ROLLBACK');
      return failure(
        cause,
        'Ripristino non riuscito; archivio corrente e backup sono stati conservati.',
        'RESTORE_FAILED',
      );
    } finally {
      copy?.close();
      connection.busy = false;
      if (connection.closing) db.close();
    }
  });
}

export const archiveStorage: ArchiveStorage = {
  create: createArchive,
  open: openArchive,
  save: saveArchive,
  inspect: inspectArchive,
  recovery: saveRecoveryCopy,
  importJson: importJsonArchive,
  close: closeArchive,
};
