import { describe, expect, it } from 'vitest';
import {
  applyBankImport,
  bankCoverageStatus,
  bankPeriodProblem,
  planBankImport,
  type BankReviewChoice,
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
    choices?: BankReviewChoice[];
    covered?: DateRange;
  } = {},
) {
  const { account = document.bankAccounts[0]!.id, choices } = options;
  const covered = 'covered' in options ? options.covered : statement.period;
  const plan = planBankImport(document.bankExpenses, account, statement.rows);
  const pending = Object.values(statement.skipped).reduce((a, b) => a + b, 0);
  const result = applyBankImport(
    document,
    account,
    plan,
    choices ?? plan.review.map(() => 'skip'),
    pending,
    covered,
  );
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
      expect(second.result).toMatchObject({ added: 0, linked: 0 });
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

describe('compatibilità con movimenti storici', () => {
  // As the old Fineco import stored them: Data_Valuta, debits only, no source.
  const legacyFineco = (accountId?: string): BankExpense[] =>
    [
      ['2025-02-08', 'NEGOZIO DEMO A', '-18.20'],
      ['2025-02-08', 'TRASFERIMENTO DEMO', '-250.00'],
      ['2025-01-31', 'NEGOZIO DEMO B', '-42.70'],
    ].map(([date, description, amount]) => ({
      ...meta(),
      date: date!,
      description: description!,
      amount: amount!,
      categoryIds: [],
      ...(accountId ? { accountId } : {}),
    }));

  it('Fineco: associa con certezza per data valuta senza cambiare data né classificazioni', () => {
    const document = archive('Fineco');
    const accountId = document.bankAccounts[0]!.id;
    const legacy = legacyFineco(accountId).slice(1);
    const category = { ...meta(), name: 'Banca' };
    document.bankExpenseCategories.push(category);
    legacy[0]!.categoryIds = [category.id];
    document.bankExpenses.push(...legacy);
    const { plan, result } = run(document, fineco.a());
    expect(result).toMatchObject({ added: 3, linked: 2 });
    expect(plan.review).toEqual([]);
    const transfer = document.bankExpenses.find(
      (expense) => expense.id === legacy[0]!.id,
    )!;
    expect(transfer).toMatchObject({
      date: '2025-02-08',
      categoryIds: [category.id],
      source: { date: '2025-02-08', amount: '-250.00' },
    });
    expect(
      document.bankExpenses.find((expense) => expense.id === legacy[1]!.id),
    ).toMatchObject({
      date: '2025-01-31',
      source: { date: '2025-02-02', description: 'NEGOZIO DEMO B' },
    });
    // Coverage never goes back to the legacy movements' dates.
    expect(document.bankAccounts[0]!.coverage).toEqual([
      { from: '2025-02-01', to: '2025-02-10' },
    ]);
    expect(run(document, fineco.a()).result.added).toBe(0);
  });

  it('Fineco: una spesa storica per due righe identiche va verificata, poi si risolve puntualmente', () => {
    const document = archive('Fineco');
    const accountId = document.bankAccounts[0]!.id;
    const [shop] = legacyFineco(accountId);
    document.bankExpenses.push(shop!);
    const { plan } = run(document, fineco.a(), {
      choices: [{ link: shop!.id }, 'add'],
    });
    expect(plan.review).toEqual([
      expect.objectContaining({ candidateIds: [shop!.id] }),
      expect.objectContaining({ candidateIds: [shop!.id] }),
    ]);
    expect(
      document.bankExpenses.filter(
        (e) => e.source?.description === 'NEGOZIO DEMO A',
      ),
    ).toHaveLength(2);
    expect(run(document, fineco.a()).result.added).toBe(0);
  });

  it('Revolut: associa per data di completamento, descrizione, importo e ora', async () => {
    const document = archive('Revolut');
    const accountId = document.bankAccounts[0]!.id;
    const legacy: BankExpense = {
      ...meta(),
      date: '2025-02-09',
      time: '08:35',
      description: 'NEGOZIO DEMO, CAFFE',
      amount: '-15.75',
      categoryIds: [],
      accountId,
    };
    const otherTime = {
      ...legacy,
      ...meta(),
      date: '2025-02-10',
      time: '12:00',
      description: 'NEGOZIO DEMO B',
      amount: '-10.00',
    };
    document.bankExpenses.push(legacy, otherTime);
    const { plan, result } = run(document, await revolut.a());
    expect(result.linked).toBe(1);
    // Same day and amount at another time: never certain.
    expect(plan.review).toEqual([
      expect.objectContaining({ candidateIds: [otherTime.id] }),
    ]);
  });

  it('candidati multipli o descrizione modificata vanno verificati; “più tardi” li ripropone', () => {
    const document = archive('Fineco');
    const accountId = document.bankAccounts[0]!.id;
    const [, transfer, shopB] = legacyFineco(accountId);
    const twin = { ...transfer!, ...meta() };
    shopB!.description = 'Spesa rinominata';
    document.bankExpenses.push(transfer!, twin, shopB!);
    const { plan } = run(document, fineco.a());
    expect(plan.review.map((item) => item.candidateIds)).toEqual([
      [transfer!.id, twin.id],
      [shopB!.id],
    ]);
    expect(run(document, fineco.a()).plan.review).toHaveLength(2);
  });

  it('archivio senza conti: i movimenti senza conto non sono mai associati da soli né duplicati', () => {
    const document = archive();
    document.bankExpenses.push(...legacyFineco());
    document.bankAccounts.push({ ...meta(), name: 'Fineco', bank: 'Fineco' });
    const { plan, result } = run(document, fineco.a());
    expect(result).toMatchObject({ added: 1, linked: 0, unresolved: 4 });
    expect(plan.review).toHaveLength(4);
    expect(document.bankExpenses).toHaveLength(4);
    // An explicit choice moves the movement into the account.
    const transfer = document.bankExpenses[1]!;
    const again = planBankImport(
      document.bankExpenses,
      document.bankAccounts[0]!.id,
      fineco.a().rows,
    );
    const choices = again.review.map((item): BankReviewChoice =>
      item.row.description === 'TRASFERIMENTO DEMO'
        ? { link: transfer.id }
        : 'skip',
    );
    run(document, fineco.a(), { choices });
    expect(transfer).toMatchObject({ accountId: document.bankAccounts[0]!.id });
  });

  it('rifiuta scelte che associano lo stesso movimento due volte o un movimento non proposto', () => {
    const document = archive('Fineco');
    const accountId = document.bankAccounts[0]!.id;
    const [shop] = legacyFineco(accountId);
    document.bankExpenses.push(shop!);
    const before = structuredClone(document);
    expect(() =>
      run(document, fineco.a(), {
        choices: [{ link: shop!.id }, { link: shop!.id }],
      }),
    ).toThrow('stesso movimento');
    expect(() =>
      run(document, fineco.a(), { choices: [{ link: meta().id }, 'skip'] }),
    ).toThrow('non tra quelli proposti');
    expect(document.bankExpenses).toEqual(before.bankExpenses);
  });

  it('un movimento a mano simile a due righe è proposto per entrambe, mai aggiunto in silenzio', async () => {
    const document = archive('Revolut');
    const manual: BankExpense = {
      ...meta(),
      date: '2025-02-10',
      description: 'Pranzo',
      amount: '-10.00',
      categoryIds: [],
    };
    document.bankExpenses.push(manual);
    const statement = unwrap(
      await parseRevolutCsv(
        `${revolutA}Pagamento,Attuale,2025-02-10 13:00:00,2025-02-10 13:00:01,NEGOZIO DEMO E,-10.00,0,EUR,COMPLETATO,1.00\n`,
        revolutAName,
      ),
    );
    const { plan } = run(document, statement);
    expect(plan.review.map((item) => item.candidateIds)).toEqual([
      [manual.id],
      [manual.id],
    ]);
    expect(plan.added).toHaveLength(3);
  });

  it('i movimenti di un altro conto non sono mai candidati', () => {
    const document = archive('Fineco', 'Fineco');
    document.bankExpenses.push(...legacyFineco(document.bankAccounts[1]!.id));
    const { plan } = run(document, fineco.a());
    expect(plan.review).toEqual([]);
    expect(plan.added).toHaveLength(5);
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
