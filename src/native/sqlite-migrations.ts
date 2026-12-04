import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { databaseError, logEvent, tagged } from './diagnostics';
import {
  convertLegacyQuoteItem,
  convertLegacyTemplateItem,
  type LegacyQuoteItem,
  type LegacyTemplateItem,
} from '../domain/legacy-templates';
import { createSafetyCopy, ensureSpace } from './safety-copies';
import {
  checkIntegrity,
  readDocument,
  STORAGE_VERSION,
} from './sqlite-document';

export interface SchemaMigration {
  version: number;
  sql: string;
  /** Rewrites JSON content in the same transaction, after `sql`. */
  transform?: (db: DatabaseSync) => void;
}

// Archives older than v0.1.8 (storage 7) are not migrated: they fail with SCHEMA_UNSUPPORTED.
const migrations: readonly SchemaMigration[] = [
  {
    // Schema 14: template steps; quote rows keep their own template copy.
    version: 8,
    sql: `ALTER TABLE catalog_templates ADD COLUMN payload TEXT NOT NULL DEFAULT '{}';
      UPDATE archive_metadata SET schemaVersion=14;`,
    transform: (db) => {
      const template = db.prepare(
        'UPDATE catalog_templates SET items=?, payload=? WHERE id=?',
      );
      for (const row of db
        .prepare('SELECT id, items FROM catalog_templates')
        .all())
        template.run(
          JSON.stringify(
            (JSON.parse(String(row.items)) as LegacyTemplateItem[]).map(
              convertLegacyTemplateItem,
            ),
          ),
          JSON.stringify({ parameters: [], references: [] }),
          String(row.id),
        );
      const quote = db.prepare('UPDATE quotes SET payload=? WHERE id=?');
      for (const row of db.prepare('SELECT id, payload FROM quotes').all()) {
        const payload = JSON.parse(String(row.payload)) as {
          items: LegacyQuoteItem[];
        };
        quote.run(
          JSON.stringify({
            ...payload,
            items: payload.items.map(convertLegacyQuoteItem),
          }),
          String(row.id),
        );
      }
    },
  },
  {
    // Schema 15: account balance and work categories.
    version: 9,
    sql: `ALTER TABLE bank_accounts ADD COLUMN balance TEXT;
      ALTER TABLE bank_expense_categories ADD COLUMN business INTEGER;
      UPDATE archive_metadata SET schemaVersion=15;`,
  },
];

/** Every step from `from` to `target` exists: the archive can be migrated. */
export function migrationAvailable(
  from: number,
  steps: readonly SchemaMigration[] = migrations,
  target = STORAGE_VERSION,
): boolean {
  if (from === target) return true;
  if (from < 1 || from > target) return false;
  for (let next = from + 1; next <= target; next++)
    if (!steps.some((step) => step.version === next)) return false;
  return true;
}

function rowCounts(db: DatabaseSync): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { name } of db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
    )
    .all())
    counts.set(
      String(name),
      Number(
        db.prepare(`SELECT COUNT(*) AS n FROM "${String(name)}"`).get()!.n,
      ),
    );
  return counts;
}

/**
 * Migrates in place inside one SQLite transaction: an interruption leaves the
 * original schema. Returns the verified safety copy taken before the first step.
 */
export async function runSchemaMigrations(
  path: string,
  steps: readonly SchemaMigration[] = migrations,
  target = STORAGE_VERSION,
  validate: (db: DatabaseSync) => void = readDocument,
  safetyCopy = true,
): Promise<string | undefined> {
  const operationId = randomUUID();
  let from = 0;
  let copy: string | undefined;
  let db: DatabaseSync | undefined;
  let transaction = false;
  let rollback: 'ok' | 'failed' | 'not-needed' = 'not-needed';
  try {
    let counts: Map<string, number>;
    const source = new DatabaseSync(path, { readOnly: true });
    try {
      from = Number(source.prepare('PRAGMA user_version').get()!.user_version);
      if (from === target) return undefined;
      if (from > target)
        throw tagged(
          'SCHEMA_NEWER',
          `Schema SQLite ${from} più recente di ${target}.`,
        );
      if (!migrationAvailable(from, steps, target))
        throw tagged(
          'SCHEMA_UNSUPPORTED',
          `Migrazione SQLite da ${from} a ${target} non disponibile. Archivio conservato.`,
        );
      checkIntegrity(source, true);
      counts = rowCounts(source);
    } finally {
      source.close();
    }
    void logEvent({
      operation: 'migration',
      operationId,
      phase: 'start',
      outcome: 'ok',
      storageVersion: from,
      detail: { target },
    });
    // The copy and the WAL of the transaction may both need the file's size.
    await ensureSpace(dirname(path), 2 * (await stat(path)).size);
    if (safetyCopy) copy = await createSafetyCopy(path, 'migration');
    db = new DatabaseSync(path);
    db.exec(
      'PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; BEGIN IMMEDIATE',
    );
    transaction = true;
    if (Number(db.prepare('PRAGMA user_version').get()!.user_version) !== from)
      throw new Error('Schema SQLite cambiato durante la copia di sicurezza.');
    for (let next = from + 1; next <= target; next++) {
      try {
        const step = steps.find((candidate) => candidate.version === next)!;
        db.exec(step.sql);
        step.transform?.(db);
      } catch (cause) {
        throw new Error(`Passo di migrazione ${next} non riuscito.`, { cause });
      }
      db.exec(`PRAGMA user_version=${next}`);
    }
    checkIntegrity(db, true);
    validate(db);
    const after = rowCounts(db);
    for (const [table, count] of counts)
      if (after.has(table) && after.get(table) !== count)
        throw new Error(
          `Invariante di migrazione violata: ${table} da ${count} a ${after.get(table)} righe.`,
        );
    db.exec('COMMIT');
    transaction = false;
    void logEvent({
      operation: 'migration',
      operationId,
      phase: 'commit',
      outcome: 'ok',
      storageVersion: target,
    });
    return copy;
  } catch (cause) {
    let failure: Error = tagged(
      'MIGRATION_FAILED',
      `Migrazione SQLite da ${from} a ${target} non riuscita. Archivio originale conservato${copy ? '; la copia di sicurezza è nella cronologia' : ''}.`,
      cause,
    );
    if (transaction) {
      try {
        db!.exec('ROLLBACK');
        rollback = 'ok';
      } catch (rollbackCause) {
        rollback = 'failed';
        failure = tagged(
          'ROLLBACK_FAILED',
          'Rollback della migrazione non riuscito.',
          new AggregateError([failure, rollbackCause]),
        );
      }
    }
    void logEvent({
      operation: 'migration',
      operationId,
      phase: transaction ? 'transaction' : 'prepare',
      outcome: 'error',
      storageVersion: from,
      error: databaseError(
        failure,
        'MIGRATION_FAILED',
        failure.message,
        'archive',
      ),
      rollback,
      recoverable: rollback !== 'failed',
    });
    throw failure;
  } finally {
    db?.close();
  }
}
