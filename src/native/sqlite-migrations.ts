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
import { prepareVehicleCategory } from '../domain/bank-expense-editing';
import { d, money } from '../domain/decimal';
import {
  convertLegacySnapshot,
  desiredNetFromLegacy,
  type LegacyProfileSnapshot,
} from '../domain/legacy-economics';
import type {
  BankExpenseCategory,
  FiscalParameters,
  Vehicle,
} from '../domain/model';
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
  /** The tables the step adds rows to: only these may grow, none may shrink. */
  adds?: readonly string[];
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
  {
    // Schema 16: each vehicle's principal expense category, made as the vehicle dialog makes it.
    version: 10,
    sql: `ALTER TABLE vehicles ADD COLUMN categoryId TEXT REFERENCES bank_expense_categories(id) DEFERRABLE INITIALLY DEFERRED;
      UPDATE archive_metadata SET schemaVersion=16;`,
    adds: ['bank_expense_categories'],
    transform: (db) => {
      const document = {
        // NULL columns are absent fields in the document.
        bankExpenseCategories: db
          .prepare(
            'SELECT id, name, parentId, systemRole FROM bank_expense_categories',
          )
          .all()
          .map((row) =>
            Object.fromEntries(
              Object.entries(row).filter(([, value]) => value !== null),
            ),
          ) as unknown as BankExpenseCategory[],
        vehicles: db
          .prepare('SELECT id, name FROM vehicles ORDER BY position')
          .all() as unknown as Vehicle[],
      };
      let position = Number(
        db
          .prepare(
            'SELECT COALESCE(MAX(position), -1) AS last FROM bank_expense_categories',
          )
          .get()!.last,
      );
      const insert = db.prepare(
        'INSERT INTO bank_expense_categories (id, createdAt, updatedAt, position, name) VALUES (?, ?, ?, ?, ?)',
      );
      const link = db.prepare('UPDATE vehicles SET categoryId=? WHERE id=?');
      for (const vehicle of document.vehicles) {
        const category = prepareVehicleCategory(
          document,
          vehicle.id,
          vehicle.name,
        );
        // shortcut: a vehicle named like one already linked keeps no category; saving it under another name makes one.
        if (!category.ok) continue;
        const { id, createdAt, updatedAt, name } = category.value;
        if (!document.bankExpenseCategories.includes(category.value)) {
          insert.run(id, createdAt, updatedAt, ++position, name);
          document.bankExpenseCategories.push(category.value);
        }
        link.run(id, vehicle.id);
        vehicle.categoryId = id;
      }
    },
  },
  {
    // Schema 17: the icon a category shows.
    version: 11,
    sql: `ALTER TABLE bank_expense_categories ADD COLUMN icon TEXT;
      UPDATE archive_metadata SET schemaVersion=17;`,
  },
  {
    // Schema 18: the profile asks the desired monthly net; fixed costs come from the accounts.
    version: 12,
    sql: `ALTER TABLE profiles ADD COLUMN desiredMonthlyNet TEXT NOT NULL DEFAULT '0.00';
      UPDATE archive_metadata SET schemaVersion=18;`,
    transform: (db) => {
      const annualCosts = money(
        db
          .prepare('SELECT monthlyAmount FROM business_costs')
          .all()
          .reduce((sum, row) => sum.plus(String(row.monthlyAmount)), d(0))
          .mul(12),
      );
      const profile = db.prepare(
        'UPDATE profiles SET desiredMonthlyNet=?, confirmed=? WHERE id=?',
      );
      for (const row of db
        .prepare(
          'SELECT id, confirmed, revenueTarget, specificAnnualExpenses, fiscal FROM profiles',
        )
        .all()) {
        const net = desiredNetFromLegacy(
          String(row.revenueTarget),
          String(row.specificAnnualExpenses),
          annualCosts,
          JSON.parse(String(row.fiscal)) as FiscalParameters,
        );
        // A confirmed profile needs a positive net: without one it asks to be confirmed again.
        profile.run(
          net,
          d(net).gt(0) ? Number(row.confirmed) : 0,
          String(row.id),
        );
      }
      const quote = db.prepare('UPDATE quotes SET payload=? WHERE id=?');
      for (const row of db.prepare('SELECT id, payload FROM quotes').all()) {
        const payload = JSON.parse(String(row.payload)) as {
          profileSnapshot?: LegacyProfileSnapshot;
        };
        if (!payload.profileSnapshot) continue;
        const { profileSnapshot, ...rest } = payload;
        const converted = convertLegacySnapshot(profileSnapshot);
        quote.run(
          JSON.stringify(
            converted ? { ...rest, profileSnapshot: converted } : rest,
          ),
          String(row.id),
        );
      }
      db.exec(`ALTER TABLE profiles DROP COLUMN revenueTarget;
        ALTER TABLE profiles DROP COLUMN specificAnnualExpenses;
        DROP TABLE business_costs;`);
    },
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
    const growing = new Set<string>();
    for (let next = from + 1; next <= target; next++) {
      try {
        const step = steps.find((candidate) => candidate.version === next)!;
        step.adds?.forEach((table) => growing.add(table));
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
      if (
        after.has(table) &&
        (growing.has(table)
          ? after.get(table)! < count
          : after.get(table) !== count)
      )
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
