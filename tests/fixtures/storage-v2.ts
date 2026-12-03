import type { DatabaseSync } from 'node:sqlite';

// Rebuilds a current archive as storage v6: configurable import rules and
// pending-since columns, no coverage.
export function downgradeToStorageV6(db: DatabaseSync): void {
  db.exec(`
    ALTER TABLE bank_accounts DROP COLUMN coverage;
    ALTER TABLE bank_accounts DROP COLUMN lastImport;
    ALTER TABLE bank_accounts ADD COLUMN pendingSince TEXT;
    ALTER TABLE bank_accounts ADD COLUMN importConfig TEXT;
    PRAGMA user_version=6;
  `);
}

// Rebuilds a current archive as storage v5 / schema 12: positive expenses
// under UNIQUE(date, description, amount), no import source, no bank.
// Only debits existed then, so the fixture refuses credits.
export function downgradeToStorageV5(db: DatabaseSync): void {
  if (
    db.prepare("SELECT 1 FROM bank_expenses WHERE amount NOT GLOB '-*'").get()
  )
    throw new Error('Storage v5 has no credits.');
  if (db.prepare('PRAGMA user_version').get()!.user_version === 7)
    downgradeToStorageV6(db);
  db.exec(`
    PRAGMA foreign_keys=OFF;
    BEGIN IMMEDIATE;
    ALTER TABLE bank_accounts DROP COLUMN bank;
    CREATE TABLE bank_expenses_v5 (id TEXT PRIMARY KEY, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, position INTEGER NOT NULL, date TEXT NOT NULL, description TEXT NOT NULL, amount TEXT NOT NULL, excludedFromCalculations INTEGER, accountId TEXT REFERENCES bank_accounts(id) DEFERRABLE INITIALLY DEFERRED, time TEXT, UNIQUE(date, description, amount)) STRICT;
    INSERT INTO bank_expenses_v5 SELECT id, createdAt, updatedAt, position, date, description, substr(amount, 2), excludedFromCalculations, accountId, time FROM bank_expenses;
    DROP TABLE bank_expenses;
    ALTER TABLE bank_expenses_v5 RENAME TO bank_expenses;
    CREATE INDEX bank_expenses_date ON bank_expenses(date);
    CREATE INDEX bank_expenses_position ON bank_expenses(position);
    UPDATE archive_metadata SET schemaVersion=12;
    PRAGMA user_version=5;
    COMMIT;
    PRAGMA foreign_keys=ON;
  `);
}

// Rebuilds a current archive as storage v2: no bank accounts, no accountId.
export function downgradeToStorageV2(db: DatabaseSync): void {
  downgradeToStorageV5(db);
  db.exec(`
    PRAGMA foreign_keys=OFF;
    BEGIN IMMEDIATE;
    DROP TABLE bank_accounts;
    CREATE TABLE bank_expenses_v2 (id TEXT PRIMARY KEY, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, position INTEGER NOT NULL, date TEXT NOT NULL, description TEXT NOT NULL, amount TEXT NOT NULL, excludedFromCalculations INTEGER, UNIQUE(date, description, amount)) STRICT;
    INSERT INTO bank_expenses_v2 SELECT id, createdAt, updatedAt, position, date, description, amount, excludedFromCalculations FROM bank_expenses;
    DROP TABLE bank_expenses;
    ALTER TABLE bank_expenses_v2 RENAME TO bank_expenses;
    CREATE INDEX bank_expenses_date ON bank_expenses(date);
    CREATE INDEX bank_expenses_position ON bank_expenses(position);
    PRAGMA user_version=2;
    COMMIT;
    PRAGMA foreign_keys=ON;
  `);
}
