import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createEmptyDocument, meta, type Result } from '../../src/domain/model';
import {
  closeAllArchives,
  closeArchive,
  createArchive,
  openArchive,
} from '../../src/native/persistence';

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
});
