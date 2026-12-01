import { describe, expect, it } from 'vitest';
import {
  applyBankImport,
  bankCoverageStatus,
  bankPeriodProblem,
  planBankImport,
} from '../../src/domain/bank-accounts';
import {
  createEmptyDocument,
  meta,
  type BankExpense,
  type BankName,
  type BankStatement,
  type CashDocument,
  type DateRange,
} from '../../src/domain/model';
import { cashDocumentSchema } from '../../src/domain/schema';
import {
  parseFinecoWorkbook,
  parseRevolutCsv,
} from '../../src/native/bank-expense-import';
import {
  finecoA,
  finecoB,
  finecoWorkbook,
  revolutA,
  revolutAName,
  revolutB,
  revolutBName,
  revolutHeader,
} from '../fixtures/bank-statements';

const unwrap = <T>(result: { ok: true; value: T } | { ok: false }): T => {
  if (!result.ok) throw new Error('parse failed');
  return result.value;
};
const fineco = {
  a: () => unwrap(parseFinecoWorkbook(finecoA(), 'a.xlsx')),
  b: (copies?: number) =>
    unwrap(parseFinecoWorkbook(finecoB(copies), 'b.xlsx')),
};
const revolut = {
  a: async () => unwrap(await parseRevolutCsv(revolutA, revolutAName)),
  b: async () => unwrap(await parseRevolutCsv(revolutB, revolutBName)),
};
const empty = (bank: BankName, period: DateRange): BankStatement => ({
  bank,
  fileName: 'vuoto',
  rows: [],
  period,
  skipped: {},
});

function archive(...banks: BankName[]) {
  const document = createEmptyDocument();
  document.bankAccounts = banks.map((bank, index) => ({
    ...meta(),
    name: `Conto ${index + 1}`,
    bank,
  }));
  return document;
}
function run(
  document: CashDocument,
  statement: BankStatement,
  options: {
    account?: string;
    covered?: DateRange;
  } = {},
) {
  const { account = document.bankAccounts[0]!.id } = options;
  const covered = 'covered' in options ? options.covered : statement.period;
  const plan = planBankImport(document.bankExpenses, account, statement.rows);
  const pending = Object.values(statement.skipped).reduce((a, b) => a + b, 0);
  const result = applyBankImport(document, account, plan, pending, covered);
  const valid = cashDocumentSchema.safeParse(document);
  if (!valid.success) throw valid.error;
  return { plan, result };
}
const sources = (document: CashDocument) =>
  document.bankExpenses.map((expense) => JSON.stringify(expense.source)).sort();

describe('deduplicazione per conto e multiplicità', () => {
  it.each([
    ['Fineco', () => fineco.a()],
    ['Revolut', () => revolut.a()],
  ] as const)(
    '%s: il file A due volte non aggiunge nulla la seconda',
    async (bank, a) => {
      const document = archive(bank);
      const first = run(document, await a());
      expect(first.result.added).toBe(bank === 'Fineco' ? 5 : 4);
      const second = run(document, await a());
      expect(second.result.added).toBe(0);
      expect(second.plan.present).toBe(bank === 'Fineco' ? 5 : 4);
    },
  );

  it('Fineco A poi B: due nuovi, tre presenti, nessun doppione del non definitivo, copertura 01–20', () => {
    const document = archive('Fineco');
    run(document, fineco.a());
    const { plan } = run(document, fineco.b());
    expect(plan.present).toBe(3);
    expect(plan.added.map((row) => row.description)).toEqual([
      'NEGOZIO DEMO IN ATTESA',
      'NEGOZIO DEMO C',
    ]);
    expect(document.bankExpenses).toHaveLength(7);
    expect(document.bankAccounts[0]!.coverage).toEqual([
      { from: '2025-02-01', to: '2025-02-20' },
    ]);
  });

  it('Revolut A poi B: una sola nuova uscita netta −7,00, copertura fino al 20 anche se l’ultimo movimento è del 15', async () => {
    const document = archive('Revolut');
    run(document, await revolut.a());
    const { plan } = run(document, await revolut.b());
    expect(plan.present).toBe(3);
    expect(plan.added).toEqual([
      expect.objectContaining({ amount: '-7.00', date: '2025-02-15' }),
    ]);
    expect(bankCoverageStatus(document.bankAccounts[0]!)).toEqual({
      ranges: [{ from: '2025-02-01', to: '2025-02-20' }],
      gaps: [],
      downloadFrom: '2025-02-20',
    });
  });

  it('B poi A dà la stessa unione di A poi B', async () => {
    for (const [a, b] of [
      [fineco.a, fineco.b],
      [revolut.a, revolut.b],
    ] as const) {
      const forward = archive((await a()).bank);
      run(forward, await a());
      run(forward, await b());
      const backward = archive((await a()).bank);
      run(backward, await b());
      run(backward, await a());
      expect(sources(backward)).toEqual(sources(forward));
      expect(backward.bankAccounts[0]!.coverage).toEqual(
        forward.bankAccounts[0]!.coverage,
      );
    }
  });

  it('due conti con righe uguali le conservano entrambe', () => {
    const document = archive('Fineco', 'Fineco');
    const [first, second] = document.bankAccounts;
    run(document, fineco.a(), { account: first!.id });
    const { result } = run(document, fineco.a(), { account: second!.id });
    expect(result.added).toBe(5);
    expect(document.bankExpenses).toHaveLength(10);
  });

  it('due righe identiche legittime restano due, una terza si aggiunge una sola volta', () => {
    const document = archive('Fineco');
    run(document, fineco.a());
    const shopA = () =>
      document.bankExpenses.filter(
        (expense) => expense.source?.description === 'NEGOZIO DEMO A',
      );
    expect(shopA()).toHaveLength(2);
    run(document, fineco.b(3));
    expect(shopA()).toHaveLength(3);
    run(document, fineco.b(3));
    run(document, fineco.a());
    expect(shopA()).toHaveLength(3);
  });

  it('i reimport conservano UUID, categorie, descrizioni personalizzate ed esclusioni', () => {
    const document = archive('Fineco');
    run(document, fineco.a());
    const category = { ...meta(), name: 'Negozi' };
    document.bankExpenseCategories.push(category);
    const [first, second] = document.bankExpenses as [BankExpense, BankExpense];
    first.categoryIds = [category.id];
    first.description = 'Spesa personalizzata';
    first.date = '2025-02-11';
    second.excludedFromCalculations = true;
    const before = structuredClone(document.bankExpenses);
    const { result } = run(document, fineco.a());
    expect(result.added).toBe(0);
    expect(document.bankExpenses).toEqual(before);
  });
});

describe('copertura temporale', () => {
  it('01–10 e 15–20 mostrano il buco 11–14; un estratto vuoto 11–14 lo chiude', () => {
    const document = archive('Revolut');
    run(document, empty('Revolut', { from: '2025-02-01', to: '2025-02-10' }));
    run(document, empty('Revolut', { from: '2025-02-15', to: '2025-02-20' }));
    expect(bankCoverageStatus(document.bankAccounts[0]!)).toEqual({
      ranges: [
        { from: '2025-02-01', to: '2025-02-10' },
        { from: '2025-02-15', to: '2025-02-20' },
      ],
      gaps: [{ from: '2025-02-11', to: '2025-02-14' }],
      downloadFrom: '2025-02-11',
    });
    run(document, empty('Revolut', { from: '2025-02-11', to: '2025-02-14' }));
    expect(document.bankAccounts[0]!.coverage).toEqual([
      { from: '2025-02-01', to: '2025-02-20' },
    ]);
  });

  it('un import sovrapposto acquisisce anche nuovi movimenti di giorni già coperti', async () => {
    const document = archive('Revolut');
    run(document, await revolut.a());
    const later = unwrap(
      await parseRevolutCsv(
        `${revolutA}Pagamento,Attuale,2025-02-05 09:00:00,2025-02-05 09:00:01,NEGOZIO DEMO D,-3.00,0,EUR,COMPLETATO,1.00\n`,
        revolutAName,
      ),
    );
    const { plan } = run(document, later);
    expect(plan.added).toEqual([
      expect.objectContaining({ description: 'NEGOZIO DEMO D' }),
    ]);
  });

  it('prima del primo periodo lo storico è sconosciuto, e senza conferma nessun periodo è coperto', async () => {
    const document = archive('Revolut');
    expect(bankCoverageStatus(document.bankAccounts[0]!)).toEqual({
      ranges: [],
      gaps: [],
      downloadFrom: undefined,
    });
    run(document, await revolut.a(), { covered: undefined });
    expect(document.bankAccounts[0]!.coverage).toBeUndefined();
    expect(document.bankExpenses).toHaveLength(4);
  });

  it('il periodo dichiarato va controllato: estremi, futuro e movimenti fuori periodo', async () => {
    const rows = (await revolut.b()).rows;
    const today = '2025-03-01';
    expect(bankPeriodProblem(rows, {}, today)).toContain('Indica');
    expect(
      bankPeriodProblem(rows, { from: '2025-02-20', to: '2025-02-08' }, today),
    ).toContain('non è valido');
    expect(
      bankPeriodProblem(rows, { from: '2025-02-08', to: '2025-03-02' }, today),
    ).toContain('dopo oggi');
    expect(
      bankPeriodProblem(rows, { from: '2025-02-10', to: '2025-02-20' }, today),
    ).toContain('2 movimenti');
    expect(
      bankPeriodProblem(rows, { from: '2025-02-08', to: '2025-02-20' }, today),
    ).toBeUndefined();
    // Fineco: a value date before the period is not a discrepancy.
    expect(
      bankPeriodProblem(fineco.a().rows, fineco.a().period!, today),
    ).toBeUndefined();
  });

  it('ricorda l’ultimo import e i non definitivi esclusi', () => {
    const document = archive('Fineco');
    run(document, fineco.a());
    expect(document.bankAccounts[0]!.lastImport).toEqual({
      at: expect.any(String),
      pending: 1,
    });
  });
});

describe('movimenti senza riferimento al file', () => {
  it('non sono mai confrontati: il file aggiunge tutte le sue righe e non li tocca', () => {
    const document = archive('Fineco');
    const accountId = document.bankAccounts[0]!.id;
    // As the old Fineco import or a manual entry stored them: no source.
    const older: BankExpense[] = [
      ['2025-02-08', 'NEGOZIO DEMO A', '-18.20', accountId],
      ['2025-02-08', 'TRASFERIMENTO DEMO', '-250.00', undefined],
    ].map(([date, description, amount, account]) => ({
      ...meta(),
      date: date!,
      description: description!,
      amount: amount!,
      categoryIds: [],
      ...(account ? { accountId: account } : {}),
    }));
    document.bankExpenses.push(...older);
    const before = structuredClone(older);
    const { plan, result } = run(document, fineco.a());
    expect(plan.present).toBe(0);
    expect(result.added).toBe(5);
    expect(document.bankExpenses.slice(0, 2)).toEqual(before);
  });

  it('un file con sole intestazioni conta come periodo coperto senza movimenti', () => {
    const document = archive('Fineco');
    const statement = unwrap(
      parseFinecoWorkbook(
        finecoWorkbook('Periodo Dal: 11/02/2025 Al: 14/02/2025', []),
        'vuoto.xlsx',
      ),
    );
    run(document, statement);
    expect(document.bankAccounts[0]!.coverage).toEqual([
      { from: '2025-02-11', to: '2025-02-14' },
    ]);
    expect(revolutHeader).toContain('State');
  });
});
