import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { databaseError, logEvent, tagged } from './diagnostics';
import { createSafetyCopy, ensureSpace } from './safety-copies';
import {
  checkIntegrity,
  readDocument,
  STORAGE_VERSION,
} from './sqlite-document';

export interface SchemaMigration {
  version: number;
  sql: string;
}

// Frozen copies of the import formats Cash offered as presets up to storage
// v5, as stored (schema key order). Only an exact match names the bank: a
// custom format leaves it to the user.
export const presetsV5 = {
  Fineco: JSON.stringify({
    headers: [
      'Data_Operazione',
      'Data_Valuta',
      'Entrate',
      'Uscite',
      'Descrizione',
      'Descrizione_Completa',
      'Stato',
    ],
    date: 'Data_Valuta',
    description: 'Descrizione_Completa',
    descriptionFallback: 'Descrizione',
    amount: { kind: 'debit', debit: 'Uscite', credit: 'Entrate' },
    decimal: ',',
    status: { column: 'Stato', booked: ['Contabilizzato'] },
  }),
  Revolut: JSON.stringify({
    headers: [
      'Tipo',
      'Prodotto',
      'Data di inizio',
      'Data di completamento',
      'Descrizione',
      'Importo',
      'Costo',
      'Valuta',
      'State',
      'Saldo',
    ],
    date: 'Data di completamento',
    dateFallback: 'Data di inizio',
    description: 'Descrizione',
    amount: { kind: 'signed', amount: 'Importo', fee: 'Costo' },
    decimal: '.',
    status: { column: 'State', booked: ['COMPLETATO'] },
    currency: { column: 'Valuta', value: 'EUR' },
  }),
};
const sqlText = (value: string) => `'${value.replaceAll("'", "''")}'`;

const migrations: readonly SchemaMigration[] = [
  {
    version: 2,
    sql: `
      CREATE TEMP TABLE numbering_validation (valid INTEGER CHECK(valid=1));
      INSERT INTO numbering_validation SELECT CASE WHEN
        (SELECT schemaVersion FROM archive_metadata WHERE singleton=1)=11
        AND NOT EXISTS (SELECT position FROM quotes GROUP BY position HAVING COUNT(*)>1)
        AND NOT EXISTS (SELECT 1 FROM quotes WHERE json_type(payload, '$.number') IS NOT NULL)
        THEN 1 ELSE 0 END;
      DROP TABLE numbering_validation;
      CREATE TABLE numbered_quotes (
        id TEXT PRIMARY KEY, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL,
        position INTEGER NOT NULL, number INTEGER NOT NULL UNIQUE CHECK(number>0),
        date TEXT NOT NULL, payload TEXT NOT NULL
      ) STRICT;
      INSERT INTO numbered_quotes
        SELECT id, createdAt, updatedAt, position,
          ROW_NUMBER() OVER (ORDER BY position), date, payload FROM quotes;
      DROP TABLE quotes;
      ALTER TABLE numbered_quotes RENAME TO quotes;
      CREATE INDEX quotes_date ON quotes(date);
      ALTER TABLE archive_metadata ADD COLUMN nextQuoteNumber INTEGER NOT NULL DEFAULT 1 CHECK(nextQuoteNumber>0);
      UPDATE archive_metadata SET schemaVersion=12,
        nextQuoteNumber=(SELECT COUNT(*)+1 FROM quotes) WHERE singleton=1;
    `,
  },
  {
    version: 3,
    sql: `
      CREATE TABLE bank_accounts (
        id TEXT PRIMARY KEY, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL,
        position INTEGER NOT NULL, name TEXT NOT NULL, pendingSince TEXT
      ) STRICT;
      ALTER TABLE bank_expenses ADD COLUMN accountId TEXT
        REFERENCES bank_accounts(id) DEFERRABLE INITIALLY DEFERRED;
    `,
  },
  {
    version: 4,
    sql: 'ALTER TABLE bank_accounts ADD COLUMN importConfig TEXT;',
  },
  {
    version: 5,
    sql: 'ALTER TABLE bank_expenses ADD COLUMN time TEXT;',
  },
  {
    // One signed movement register. Expenses were positive: they become
    // debits exactly once, guarded by schema 12 and by every amount still
    // being positive. The table is rebuilt to drop UNIQUE(date, description,
    // amount); ids, positions, categories and account links are copied as is.
    version: 6,
    sql: `
      CREATE TEMP TABLE movement_validation (valid INTEGER CHECK(valid=1));
      INSERT INTO movement_validation SELECT CASE WHEN
        (SELECT schemaVersion FROM archive_metadata WHERE singleton=1)=12
        AND NOT EXISTS (SELECT 1 FROM bank_expenses
          WHERE amount NOT GLOB '[0-9]*.[0-9][0-9]' OR amount GLOB '*[^0-9.]*'
            OR amount GLOB '*.*.*' OR CAST(amount AS REAL)<=0)
        THEN 1 ELSE 0 END;
      DROP TABLE movement_validation;
      ALTER TABLE bank_accounts ADD COLUMN bank TEXT;
      UPDATE bank_accounts SET bank=CASE importConfig
        WHEN ${sqlText(presetsV5.Fineco)} THEN 'Fineco'
        WHEN ${sqlText(presetsV5.Revolut)} THEN 'Revolut' END;
      CREATE TEMP TABLE manual_categories_v5 AS
        SELECT expenseId, categoryId, position FROM bank_expense_manual_categories;
      DELETE FROM bank_expense_manual_categories;
      CREATE TABLE bank_movements (
        id TEXT PRIMARY KEY, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL,
        position INTEGER NOT NULL, date TEXT NOT NULL, description TEXT NOT NULL,
        amount TEXT NOT NULL, excludedFromCalculations INTEGER,
        accountId TEXT REFERENCES bank_accounts(id) DEFERRABLE INITIALLY DEFERRED,
        time TEXT, source TEXT
      ) STRICT;
      INSERT INTO bank_movements (id, createdAt, updatedAt, position, date,
          description, amount, excludedFromCalculations, accountId, time)
        SELECT id, createdAt, updatedAt, position, date, description,
          '-' || amount, excludedFromCalculations, accountId, time
        FROM bank_expenses;
      DROP TABLE bank_expenses;
      ALTER TABLE bank_movements RENAME TO bank_expenses;
      CREATE INDEX bank_expenses_date ON bank_expenses(date);
      CREATE INDEX bank_expenses_position ON bank_expenses(position);
      INSERT INTO bank_expense_manual_categories (expenseId, categoryId, position)
        SELECT expenseId, categoryId, position FROM manual_categories_v5;
      DROP TABLE manual_categories_v5;
      UPDATE archive_metadata SET schemaVersion=13 WHERE singleton=1;
    `,
  },
  {
    // Native importers: the configurable import rules and the pending-since
    // hint go; coverage starts empty, never inferred from older movements.
    version: 7,
    sql: `
      ALTER TABLE bank_accounts DROP COLUMN pendingSince;
      ALTER TABLE bank_accounts DROP COLUMN importConfig;
      ALTER TABLE bank_accounts ADD COLUMN coverage TEXT;
      ALTER TABLE bank_accounts ADD COLUMN lastImport TEXT;
    `,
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
 * Migrates in place inside one SQLite transaction (see
 * docs/architettura-persistenza.md, D2): an interruption leaves the original
 * schema. Returns the verified safety copy taken before the first step.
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
        db.exec(steps.find((step) => step.version === next)!.sql);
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
