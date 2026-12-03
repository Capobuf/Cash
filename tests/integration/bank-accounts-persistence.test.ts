import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { createEmptyDocument, meta, type Result } from '../../src/domain/model';
import {
  closeAllArchives,
  closeArchive,
  createArchive,
  openArchive,
  saveArchive,
} from '../../src/native/persistence';
import {
  downgradeToStorageV2,
  downgradeToStorageV5,
  downgradeToStorageV6,
} from '../fixtures/storage-v2';

const directories: string[] = [];
afterEach(async () => {
  closeAllArchives();
  for (const path of directories.splice(0))
    await rm(path, { recursive: true, force: true });
});
async function archivePath() {
  const directory = await mkdtemp(join(tmpdir(), 'cash-bank-accounts-'));
  directories.push(directory);
  return join(directory, 'Cash.sqlite');
}
function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}
function documentWithExpense() {
  const document = createEmptyDocument();
  document.bankExpenses = [
    {
      ...meta(),
      date: '2026-11-21',
      description: 'Negozio',
      amount: '-57.03',
      categoryIds: [],
    },
  ];
  return document;
}

describe('conti bancari nell’archivio SQLite', () => {
  it('salva e rilegge conti, banca, copertura, ultimo import e conto della spesa', async () => {
    const path = await archivePath();
    const document = documentWithExpense();
    const account = {
      ...meta(),
      name: 'Fineco',
      bank: 'Fineco' as const,
      coverage: [
        { from: '2026-10-01', to: '2026-10-10' },
        { from: '2026-10-15', to: '2026-11-21' },
      ],
      lastImport: { at: new Date().toISOString(), pending: 3 },
    };
    document.bankAccounts = [account];
    document.bankExpenses[0]!.accountId = account.id;
    unwrap(await createArchive(path, document));
    closeArchive(path);
    const reopened = unwrap(await openArchive(path)).document!;
    expect(reopened.bankAccounts).toEqual([account]);
    expect(reopened.bankExpenses[0]!.accountId).toBe(account.id);
  });

  it('migra un archivio senza conti conservando le spese, poi accetta i conti', async () => {
    const path = await archivePath();
    const created = unwrap(await createArchive(path, documentWithExpense()));
    closeArchive(path);
    const db = new DatabaseSync(path);
    try {
      downgradeToStorageV2(db);
    } finally {
      db.close();
    }
    const migrated = unwrap(await openArchive(path));
    expect(migrated.storageVersion).toBe(7);
    expect(migrated.document!.bankAccounts).toEqual([]);
    expect(migrated.document!.bankExpenses).toEqual(
      created.document!.bankExpenses,
    );
    const next = structuredClone(migrated.document!);
    const account = { ...meta(), name: 'Revolut' };
    next.bankAccounts.push(account);
    next.bankExpenses[0]!.accountId = account.id;
    const saved = unwrap(await saveArchive(path, next, migrated.token));
    closeArchive(path);
    const reopened = unwrap(await openArchive(path)).document!;
    expect(reopened.revision).toBe(saved.token.revision);
    expect(reopened.bankExpenses[0]!.accountId).toBe(account.id);
  });

  it('migra la v6 togliendo regole di import e data dei movimenti in attesa, senza inventare copertura', async () => {
    const path = await archivePath();
    const document = documentWithExpense();
    const account = { ...meta(), name: 'Fineco', bank: 'Fineco' as const };
    document.bankAccounts = [account];
    unwrap(await createArchive(path, document));
    closeArchive(path);
    const db = new DatabaseSync(path);
    try {
      downgradeToStorageV6(db);
      db.exec(
        `UPDATE bank_accounts SET importConfig='{"headers":["x"]}', pendingSince='2026-11-01'`,
      );
    } finally {
      db.close();
    }
    const migrated = unwrap(await openArchive(path));
    expect(migrated.storageVersion).toBe(7);
    expect(migrated.document!.bankAccounts).toEqual([account]);
    expect(migrated.document!.bankExpenses).toEqual(document.bankExpenses);
  });

  it('migra la v3 senza formato di import né ora e poi salva banca, ora e copertura', async () => {
    const path = await archivePath();
    const document = documentWithExpense();
    const account = { ...meta(), name: 'Fineco' };
    document.bankAccounts = [account];
    unwrap(await createArchive(path, document));
    closeArchive(path);
    const db = new DatabaseSync(path);
    try {
      downgradeToStorageV5(db);
      db.exec(
        'ALTER TABLE bank_accounts DROP COLUMN importConfig; ALTER TABLE bank_expenses DROP COLUMN time; PRAGMA user_version=3',
      );
    } finally {
      db.close();
    }
    const migrated = unwrap(await openArchive(path));
    expect(migrated.storageVersion).toBe(7);
    expect(migrated.document!.bankAccounts).toEqual([account]);
    const next = structuredClone(migrated.document!);
    next.bankAccounts[0]!.bank = 'Revolut';
    next.bankAccounts[0]!.coverage = [{ from: '2026-11-01', to: '2026-11-21' }];
    next.bankExpenses[0]!.time = '13:27';
    unwrap(await saveArchive(path, next, migrated.token));
    closeArchive(path);
    const reopened = unwrap(await openArchive(path)).document!;
    expect(reopened.bankAccounts[0]).toMatchObject({
      bank: 'Revolut',
      coverage: [{ from: '2026-11-01', to: '2026-11-21' }],
    });
    expect(reopened.bankExpenses[0]!.time).toBe('13:27');
  });
});
