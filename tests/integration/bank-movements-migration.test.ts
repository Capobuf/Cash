import { mkdtemp, readFile, rm } from 'node:fs/promises';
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
  openArchive,
  saveArchive,
} from '../../src/native/persistence';
import { comprehensiveDocument } from '../fixtures/sqlite-document';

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
// Several accounts, manual and imported expenses, rules, exclusions and FIC data.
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
    { ...meta(), name: 'Conto Fineco', bank: 'Fineco' },
    { ...meta(), name: 'Carta', bank: 'Revolut' },
    { ...meta(), name: 'Altra banca', bank: 'Fineco' },
    { ...meta(), name: 'Conto vecchio', bank: 'Revolut' },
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
  it('rifiuta un archivio precedente a storage 7 senza modificarlo', async () => {
    const path = join(await directory(), 'Cash.sqlite');
    unwrap(await createArchive(path, mixedArchive()));
    closeArchive(path);
    const db = new DatabaseSync(path);
    try {
      db.exec('PRAGMA user_version=6');
    } finally {
      db.close();
    }
    const before = await readFile(path);
    expect(await openArchive(path)).toMatchObject({
      ok: false,
      error: { code: 'SCHEMA_UNSUPPORTED' },
    });
    expect(await readFile(path)).toEqual(before);
  });

  it('accetta movimenti identici su conti diversi e nello stesso conto', async () => {
    const path = join(await directory(), 'Cash.sqlite');
    unwrap(await createArchive(path, mixedArchive()));
    closeArchive(path);
    const opened = unwrap(await openArchive(path));
    const next = structuredClone(opened.document!);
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
    unwrap(await saveArchive(path, next, opened.token));
    closeArchive(path);
    const reopened = unwrap(await openArchive(path)).document!;
    expect(reopened.bankExpenses).toEqual(next.bankExpenses);
    expect(reopened.bankExpenses.at(-2)!.source).toEqual(row);
  });

  it('con i soli addebiti conserva riepilogo, Sankey, imposte pagate e margine', async () => {
    const path = join(await directory(), 'Cash.sqlite');
    unwrap(await createArchive(path, mixedArchive()));
    closeArchive(path);
    const document = unwrap(await openArchive(path)).document!;
    const overview = calculateFinancialOverview(document, 2026, '2026-12-31');
    // Included debits only.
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
});
