import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { buildBankExpenseFlow } from '../../src/domain/bank-expense-flow';
import { calculateFinancialOverview } from '../../src/domain/financial-overview';
import {
  meta,
  type BankAccount,
  type BankExpense,
  type CashDocument,
  type Result,
} from '../../src/domain/model';
import {
  closeAllArchives,
  closeArchive,
  createArchive,
  importJsonArchive,
  openArchive,
  saveArchive,
} from '../../src/native/persistence';
import { comprehensiveDocument } from '../fixtures/sqlite-document';
import { downgradeToStorageV5 } from '../fixtures/storage-v2';
import { presetsV5 } from '../../src/native/sqlite-migrations';
import { listLocalCopies } from '../../src/native/safety-copies';

const directories: string[] = [];
afterEach(async () => {
  closeAllArchives();
  for (const path of directories.splice(0))
    await rm(path, { recursive: true, force: true });
});
async function directory() {
  const path = await mkdtemp(join(tmpdir(), 'cash-movements-'));
  directories.push(path);
  return path;
}
function unwrap<T>(result: Result<T>): T {
  if (!result.ok)
    throw new Error(
      `${result.error.message} ${result.error.details?.join(' ') ?? ''}`,
    );
  return result.value;
}
// Storage v5 kept each account's import rules and pending-since date.
const v5Accounts: Record<string, [string, string?]> = {
  'Conto Fineco': [presetsV5.Fineco],
  Carta: [presetsV5.Revolut, '2026-03-30'],
  'Altra banca': [
    JSON.stringify({
      ...JSON.parse(presetsV5.Fineco),
      date: 'Data_Operazione',
    }),
  ],
};
function downgrade(path: string) {
  const db = new DatabaseSync(path);
  try {
    downgradeToStorageV5(db);
    const update = db.prepare(
      'UPDATE bank_accounts SET importConfig=?, pendingSince=? WHERE name=?',
    );
    for (const [name, [config, pending]] of Object.entries(v5Accounts))
      update.run(config, pending ?? null, name);
  } finally {
    db.close();
  }
}
const migrationCopies = async (path: string) =>
  (await listLocalCopies(path))
    .filter((copy) => copy.reason === 'migration')
    .map((copy) => copy.path);
const amounts = (path: string) => {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return db
      .prepare('SELECT amount FROM bank_expenses ORDER BY position')
      .all()
      .map((row) => row.amount);
  } finally {
    db.close();
  }
};

// A schema 12 archive as Cash wrote it: preset, custom and unconfigured
// accounts, manual and imported expenses, rules, exclusions and FIC data.
function mixedArchive(): CashDocument {
  const document = comprehensiveDocument();
  document.revision = 1;
  const [parent, child] = document.bankExpenseCategories.slice(-2) as [
    (typeof document.bankExpenseCategories)[number],
    (typeof document.bankExpenseCategories)[number],
  ];
  const tax = document.bankExpenseCategories.find(
    (category) => category.systemRole === 'vat_taxes',
  )!;
  const accounts: BankAccount[] = [
    { ...meta(), name: 'Conto Fineco' },
    { ...meta(), name: 'Carta' },
    { ...meta(), name: 'Altra banca' },
    { ...meta(), name: 'Conto vecchio' },
  ];
  const expense = (
    fields: Partial<BankExpense> & Pick<BankExpense, 'amount' | 'date'>,
  ): BankExpense => ({
    ...meta(),
    description: 'Movimento',
    categoryIds: [],
    ...fields,
  });
  document.bankAccounts = accounts;
  document.bankExpenses.push(
    expense({
      date: '2026-03-02',
      description: 'Pagamento carta NEGOZIO A',
      amount: '-18.20',
      accountId: accounts[0]!.id,
      categoryIds: [parent.id],
    }),
    expense({
      date: '2026-03-03',
      description: 'NEGOZIO DEMO, CAFFE',
      amount: '-15.75',
      time: '08:35',
      accountId: accounts[1]!.id,
      categoryIds: [tax.id, parent.id],
    }),
    expense({
      date: '2026-03-04',
      description: 'F24 imposte',
      amount: '-1200.00',
      accountId: accounts[2]!.id,
      categoryIds: [tax.id],
    }),
    expense({
      date: '2026-03-05',
      description: 'Spesa a mano',
      amount: '-42.70',
      excludedFromCalculations: true,
    }),
    expense({ date: '2026-03-06', description: 'Licenza', amount: '-9.99' }),
    expense({
      date: '2026-03-07',
      description: 'Sottocategoria',
      amount: '-3.00',
      accountId: accounts[3]!.id,
      categoryIds: [child.id],
    }),
  );
  return document;
}

describe('registro unico dei movimenti (storage v6, schema 13)', () => {
  it('migra un archivio misto una sola volta: segni, conti, banche, categorie e FIC conservati', async () => {
    const dir = await directory();
    const path = join(dir, 'Cash.sqlite');
    const document = mixedArchive();
    unwrap(await createArchive(path, document));
    closeArchive(path);
    downgrade(path);
    expect(amounts(path)).toEqual(
      document.bankExpenses.map((expense) => expense.amount.slice(1)),
    );

    const migrated = unwrap(await openArchive(path));
    expect(migrated.storageVersion).toBe(7);
    const { bankAccounts, ...rest } = migrated.document!;
    const { bankAccounts: expected, ...original } = document;
    expect(rest).toEqual(original);
    // Only an exact preset names the bank; the rest is left to the user.
    // Import rules and pending dates are gone, and no coverage is inferred.
    expect(bankAccounts).toEqual([
      { ...expected[0], bank: 'Fineco' },
      { ...expected[1], bank: 'Revolut' },
      expected[2],
      expected[3],
    ]);
    const backups = await migrationCopies(path);
    expect(backups).toHaveLength(1);
    expect(amounts(backups[0]!)).toEqual(
      document.bankExpenses.map((expense) => expense.amount.slice(1)),
    );

    // Reopening and saving never flips the sign again.
    closeArchive(path);
    const reopened = unwrap(await openArchive(path));
    expect(reopened.document!.bankExpenses).toEqual(document.bankExpenses);
    unwrap(await saveArchive(path, reopened.document!, reopened.token));
    closeArchive(path);
    expect(amounts(path)).toEqual(
      document.bankExpenses.map((expense) => expense.amount),
    );
    expect(await migrationCopies(path)).toEqual(backups);
  });

  it('rifiuta di riapplicare la conversione a un archivio già con segno', async () => {
    const dir = await directory();
    const path = join(dir, 'Cash.sqlite');
    const document = mixedArchive();
    unwrap(await createArchive(path, document));
    closeArchive(path);
    const db = new DatabaseSync(path);
    try {
      // A wrong version stamp must not invert the debits a second time.
      db.exec(
        'ALTER TABLE bank_accounts DROP COLUMN bank; PRAGMA user_version=5',
      );
    } finally {
      db.close();
    }
    expect((await openArchive(path)).ok).toBe(false);
    expect(amounts(path)).toEqual(
      document.bankExpenses.map((expense) => expense.amount),
    );
  });

  it('dopo la migrazione accetta movimenti identici su conti diversi e nello stesso conto', async () => {
    const path = join(await directory(), 'Cash.sqlite');
    unwrap(await createArchive(path, mixedArchive()));
    closeArchive(path);
    downgrade(path);
    const migrated = unwrap(await openArchive(path));
    const next = structuredClone(migrated.document!);
    const [fineco, revolut] = next.bankAccounts;
    const row = {
      date: '2026-04-10',
      description: 'NEGOZIO DEMO A',
      amount: '-18.20',
    };
    const imported = (accountId: string): BankExpense => ({
      ...meta(),
      ...row,
      categoryIds: [],
      accountId,
      source: { ...row },
    });
    next.bankExpenses.push(
      imported(fineco!.id),
      imported(fineco!.id),
      imported(revolut!.id),
      { ...meta(), ...row, categoryIds: [] },
    );
    // Customizing what is shown leaves the import identity untouched.
    next.bankExpenses.at(-2)!.description = 'Colazione';
    unwrap(await saveArchive(path, next, migrated.token));
    closeArchive(path);
    const reopened = unwrap(await openArchive(path)).document!;
    expect(reopened.bankExpenses).toEqual(next.bankExpenses);
    expect(reopened.bankExpenses.at(-2)!.source).toEqual(row);
  });

  it('con i soli movimenti storici conserva riepilogo, Sankey, imposte pagate e margine', async () => {
    const path = join(await directory(), 'Cash.sqlite');
    unwrap(await createArchive(path, mixedArchive()));
    closeArchive(path);
    downgrade(path);
    const document = unwrap(await openArchive(path)).document!;
    const overview = calculateFinancialOverview(document, 2026, '2026-12-31');
    // Values the positive schema 12 expenses produced: included ones only.
    expect(overview.bankExpenses).toBe('1233.95');
    expect(overview.fiscalSituation.paid).toBe('1215.75');
    expect(overview.bankSummary.monthly[2]!.amount).toBe('1233.95');
    expect(buildBankExpenseFlow(document, 2026).nodes[0]).toMatchObject({
      name: 'Totale spese',
      amount: '1233.95',
    });
    const before = {
      overview: JSON.stringify(overview),
      flow: buildBankExpenseFlow(document, 2026),
    };

    // A credit, even in Imposte P.IVA, is kept but changes none of them.
    const tax = document.bankExpenseCategories.find(
      (category) => category.systemRole === 'vat_taxes',
    )!;
    document.bankExpenses.push({
      ...meta(),
      date: '2026-03-08',
      description: 'Rimborso imposte',
      amount: '500.00',
      categoryIds: [tax.id],
      accountId: document.bankAccounts[0]!.id,
    });
    expect(
      JSON.stringify(calculateFinancialOverview(document, 2026, '2026-12-31')),
    ).toBe(before.overview);
    expect(buildBankExpenseFlow(document, 2026)).toEqual(before.flow);
  });

  it('importa un JSON schema 12 convertendo le spese in addebiti', async () => {
    const dir = await directory();
    const source = join(dir, 'Cash.json');
    const document = mixedArchive();
    await writeFile(
      source,
      JSON.stringify({
        ...document,
        schemaVersion: 12,
        bankExpenses: document.bankExpenses.map((expense) => ({
          ...expense,
          amount: expense.amount.slice(1),
        })),
      }),
    );
    const imported = unwrap(
      await importJsonArchive(source, join(dir, 'Cash.sqlite')),
    );
    expect(imported.document).toEqual(document);

    await writeFile(source, JSON.stringify({ ...document, schemaVersion: 12 }));
    expect(
      (await importJsonArchive(source, join(dir, 'signed.sqlite'))).ok,
    ).toBe(false);
  });
});
