import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FinancialOverviewDashboard } from '../../src/renderer/components/FinancialOverviewDashboard';
import {
  FinancialDetails,
  type DetailTarget,
} from '../../src/renderer/components/FinancialDetails';
import { DataTable } from '../../src/renderer/components/ui/data-table';
import { aggregateCollectionsByClient } from '../../src/domain/financial-analysis';
import { buildBankExpenseFlow } from '../../src/domain/bank-expense-flow';
import {
  buildFinancialOverviewFlow,
  calculateFinancialOverview,
  calculateFiscalReserve,
  inMonthRange,
  outflowsByCategory,
  periodTotals,
} from '../../src/domain/financial-overview';
import { d, money, sumMoney } from '../../src/domain/decimal';
import {
  createEmptyDocument,
  createFiscalPreset2026,
  meta,
  type FicIssuedDocument,
} from '../../src/domain/model';

const invoice = (
  amount: string,
  overrides: Partial<FicIssuedDocument> = {},
): FicIssuedDocument => ({
  id: meta().id,
  type: 'invoice',
  date: '2026-01-01',
  amountGross: amount,
  numeration: 'PA',
  stampDuty: '0.00',
  entityId: 'client',
  entityName: 'Cliente',
  payments: [{ amount, status: 'paid', paidDate: '2026-02-01' }],
  ...overrides,
});
function fixture(collected = '40000.00', spent = '10000.00') {
  const doc = createEmptyDocument();
  const profile = createFiscalPreset2026();
  profile.confirmed = true;
  // Deliberate fixture: 4,000 INPS + 2,400 tax + 5,600 advances at 40,000 receipts.
  Object.assign(profile.fiscal, {
    profitabilityCoefficient: '50',
    contributionRate: '20',
  });
  doc.profiles = [profile];
  doc.financialSnapshot = {
    source: 'fatture_in_cloud',
    company: { id: '1', name: 'Studio' },
    acquiredAt: '2026-10-01T10:00:00Z',
    issuedDocuments: [invoice(collected)],
    receivedDocuments: [],
  };
  doc.bankExpenses = [
    {
      ...meta(),
      amount: `-${spent}`,
      date: '2026-02-03',
      description: 'Spesa',
      categoryIds: [],
    },
  ];
  return doc;
}
const overview = (doc = fixture(), year = 2026) =>
  calculateFinancialOverview(doc, year, '2026-10-01');
const htmlFor = (result: ReturnType<typeof overview>) =>
  renderToStaticMarkup(
    createElement(FinancialOverviewDashboard, { overview: result }),
  );
// Details are on demand (DEV-21): render the drill-down tab directly.
const detailsFor = (
  result: ReturnType<typeof overview>,
  tab: DetailTarget['tab'] = 'fiscal',
) =>
  renderToStaticMarkup(
    createElement(FinancialDetails, {
      overview: result,
      target: { tab },
      onOpen: () => {},
    }),
  );

function expectConservativeFlow(
  flow: ReturnType<typeof buildFinancialOverviewFlow>,
) {
  expect(
    flow.links.every((link) => Number.isFinite(link.value) && link.value > 0),
  ).toBe(true);
  flow.nodes.forEach((node, index) => {
    const incoming = flow.links.filter((link) => link.target === index);
    const outgoing = flow.links.filter((link) => link.source === index);
    expect(incoming.length + outgoing.length).toBeGreaterThan(0);
    if (incoming.length)
      expect(sumMoney(incoming.map((link) => link.value))).toBe(node.amount);
    if (outgoing.length)
      expect(sumMoney(outgoing.map((link) => link.value))).toBe(node.amount);
    if (incoming.length && outgoing.length)
      expect(sumMoney(incoming.map((link) => link.value))).toBe(
        sumMoney(outgoing.map((link) => link.value)),
      );
  });
}

describe('panoramica finanziaria unificata', () => {
  it('distinguishes invoice counters, including zero, without changing amounts', () => {
    const doc = fixture();
    doc.financialSnapshot!.issuedDocuments.push(
      invoice('2500.00', {
        payments: [
          { amount: '2500.00', status: 'not_paid', dueDate: '2026-09-01' },
        ],
      }),
      invoice('4000.00', {
        payments: [
          { amount: '4000.00', status: 'not_paid', dueDate: '2026-12-01' },
        ],
      }),
    );
    const result = overview(doc);
    expect(result).toMatchObject({
      outstandingRevenue: '6500.00',
      overdueRevenue: '2500.00',
    });
    expect(result.analysis).toMatchObject({
      outstandingInvoiceCount: 2,
      overdueInvoiceCount: 1,
    });
    // The Incassato cell carries the open balance; overdue count opens the same detail.
    const cell = (html: string) =>
      html.split('>Incassato<')[1]!.split('Uscite dai Conti')[0]!;
    const card = cell(htmlFor(result));
    expect(card).toContain('Da incassare');
    expect(card).toContain('6.500,00');
    expect(card).toContain('1 scaduta');
    const zero = cell(htmlFor(overview(fixture())));
    expect(zero).toContain('0,00');
    expect(zero).toContain('Nessuna scaduta');
    expect(zero).not.toContain('text-destructive');
    const missing = cell(htmlFor(overview(createEmptyDocument())));
    expect(missing).toContain('Non disponibile');
    expect(missing).toContain('Conteggi fatture non disponibili');
    expect(missing).not.toContain('Nessuna scaduta');
  });

  it('usa il totale del commercialista sottraendo il pagato una sola volta e preserva la stima', () => {
    const doc = fixture();
    const automatic = overview(doc).analysis?.fiscalProjection;
    doc.fiscalPaymentOverrides = [{ year: 2026, total: '12582.66' }];
    doc.bankExpenses.push({
      ...meta(),
      date: '2026-06-30',
      amount: '-8433.33',
      description: 'F24',
      categoryIds: [doc.bankExpenseCategories[0]!.id],
    });
    const result = overview(doc);
    expect(result).toMatchObject({
      fiscalPaymentOverride: '12582.66',
      bankExpenses: '18433.33',
      fiscalReserve: '4149.33',
      estimatedAvailability: '17417.34',
    });
    expect(result.analysis?.fiscalProjection).toEqual(automatic);
    expectConservativeFlow(buildFinancialOverviewFlow(result));
    const html = htmlFor(result);
    expect(html).toContain('Imposte da Versare');
    expect(html).toContain('4.149,33');
    expect(detailsFor(result)).toContain('Stima anno e acconti sono distinti');
    expect(html).toContain('Netto Disponibile');
    expect(html).toContain('17.417,34');
    expect(html).toContain('Netto Disponibile');
    expect(overview(doc, 2027).fiscalPaymentOverride).toBeUndefined();
    delete doc.fiscalPaymentOverrides;
    expect(overview(doc)).toMatchObject({
      fiscalSituation: { total: undefined, remaining: undefined },
      estimatedAvailability: undefined,
    });
  });

  it('accetta zero esplicito, eccedenza e correzione anche senza una stima fiscale valida', () => {
    const doc = fixture();
    doc.profiles = [];
    doc.bankExpenses[0]!.categoryIds = [doc.bankExpenseCategories[0]!.id];
    doc.fiscalPaymentOverrides = [{ year: 2026, total: '0.00' }];
    expect(overview(doc)).toMatchObject({
      fiscalPaymentOverride: '0.00',
      fiscalSituation: { total: '0.00', remaining: '0.00', excess: '10000.00' },
      estimatedAvailability: '30000.00',
    });
    const zeroFlow = buildFinancialOverviewFlow(overview(doc));
    expect(
      zeroFlow.nodes.find((node) => node.key === 'available')?.amount,
    ).toBe('30000.00');
    expect(zeroFlow.nodes.some((node) => node.key === 'fiscal')).toBe(false);
    expectConservativeFlow(zeroFlow);
    doc.fiscalPaymentOverrides[0]!.total = '15000.00';
    expect(overview(doc)).toMatchObject({
      fiscalReserve: '5000.00',
      estimatedAvailability: '25000.00',
    });
  });
  it('mantiene la stima FIC forfettaria separata dai versamenti senza totale annuale', () => {
    const doc = fixture();
    doc.settings.fic.taxProfile = {
      acquiredAt: '2026-09-30T17:24:53.927Z',
      companyType: 'independent_contractor',
      regime: 'forfettario_15',
    };
    doc.financialSnapshot!.issuedDocuments[0]!.numeration = '/A';
    const result = overview(doc);
    expect(result.fiscalUnavailableReason).toBeUndefined();
    expect(result.fiscalSituation).toMatchObject({
      total: undefined,
      remaining: undefined,
    });
    expect(result.analysis?.fiscalProjection).toMatchObject({
      annualTotal: '6402.00',
      totalAdvances: '5600.00',
    });
    expect(result.estimatedAvailability).toBeUndefined();
    expect(result.fiscalPaymentUnavailableReason).toContain('totale annuale');
    expect(htmlFor(result)).not.toContain('Stima automatica non disponibile');
  });

  it('presenta anno, acconti ed eccedenza senza i controlli fiscali manuali', () => {
    const doc = fixture();
    doc.bankExpenses[0]!.amount = '-14000.00';
    doc.bankExpenses[0]!.categoryIds = [doc.bankExpenseCategories[0]!.id];
    doc.fiscalPaymentOverrides = [{ year: 2026, total: '12000.00' }];
    const html = renderToStaticMarkup(
      createElement(FinancialOverviewDashboard, { overview: overview(doc) }),
    );
    const details = detailsFor(overview(doc));
    for (const label of [
      'di cui imposte',
      'Imposte da Versare',
      'Versato oltre il totale previsto',
      'Netto Disponibile',
    ])
      expect(html).toContain(label);
    for (const label of [
      'Previsione Fiscale',
      'Stima anno',
      'Acconti stimati',
      'Contributi INPS stimati',
      'Base sostitutiva stimata',
      'Bollo',
      '62.20.10',
    ])
      expect(details).toContain(label);
    expect(html).not.toMatch(
      /Già coperto|Integrazioni manuali|Aggiungi integrazione|Modifica situazione/,
    );
    expect(html).not.toMatch(
      /Saldo bancario di riferimento|Modifica saldo bancario|Disponibilità effettiva|Inserisci il saldo reale|Spese bancarie/,
    );
    expect(details).toContain('Ordina per Voce');
    expect(details).toContain('Configura colonne');
    expect(html).not.toContain('<details');
    for (const label of [
      'Uscite dai Conti',
      'Netto Disponibile',
      'Uscite Bancarie per Categoria',
      'Uscite per Conto',
    ])
      expect(html).toContain(label);
    // FIC costs are not booked by the user: no FIC cost charts (DEV-21).
    expect(html).not.toMatch(/Costi mensili FIC|Costi per categoria FIC/);
  });
  it.each([
    ['0.00', '10000.00', '0.00'],
    ['4000.00', '6000.00', '0.00'],
    ['10000.00', '0.00', '0.00'],
    ['12000.00', '0.00', '2000.00'],
  ])(
    'totale annuale 10000, pagato %s: residuo %s, eccedenza %s',
    (paid, remaining, excess) => {
      expect(calculateFiscalReserve('10000.00', paid)).toEqual({
        total: '10000.00',
        paid,
        remaining,
        excess,
      });
    },
  );

  it('mantiene il pagato senza inventare il totale quando la previsione è indisponibile', () => {
    expect(calculateFiscalReserve(undefined, '7000.00')).toEqual({
      total: undefined,
      paid: '7000.00',
      remaining: undefined,
      excess: undefined,
    });
  });

  it.each(['manual', 'rule', 'both'])(
    'correla la categoria di sistema rinominata via %s senza doppio conteggio',
    (mode) => {
      const doc = fixture('50000.00', '10000.00');
      doc.fiscalPaymentOverrides = [{ year: 2026, total: '12000.00' }];
      doc.profiles[0]!.fiscal.profitabilityCoefficient = '40';
      const category = doc.bankExpenseCategories[0]!;
      category.name = 'Versamenti rinominati';
      doc.bankExpenses.push({
        ...meta(),
        date: '2026-06-01',
        description: 'F24',
        amount: '-7000.00',
        categoryIds: mode === 'rule' ? [] : [category.id],
      });
      if (mode !== 'manual')
        doc.bankExpenseRules = [
          { ...meta(), matchText: 'F24', categoryId: category.id },
        ];
      doc.bankExpenses.push({
        ...meta(),
        date: '2025-06-01',
        description: 'F24 precedente',
        amount: '-900.00',
        categoryIds: [category.id],
      });
      const result = overview(doc);
      expect(result).toMatchObject({
        collectedRevenue: '50000.00',
        bankExpenses: '17000.00',
        marginAfterOutflows: '33000.00',
        fiscalSituation: {
          total: '12000.00',
          paid: '7000.00',
          remaining: '5000.00',
          excess: '0.00',
        },
        estimatedAvailability: '28000.00',
      });
      expect(result.bankSummary.total).toBe('17000.00');
      const flow = buildFinancialOverviewFlow(result);
      expect(flow.nodes.find((node) => node.key === 'fiscal')?.amount).toBe(
        '5000.00',
      );
      expect(flow.nodes.find((node) => node.key === 'bank')?.amount).toBe(
        '17000.00',
      );
      expect(
        Object.fromEntries(flow.nodes.map((node) => [node.key, node.amount])),
      ).toMatchObject({
        collected: '50000.00',
        bank: '17000.00',
        'paid-taxes': '7000.00',
        'other-outflows': '10000.00',
        margin: '33000.00',
        fiscal: '5000.00',
        available: '28000.00',
      });
      for (const child of ['paid-taxes', 'other-outflows']) {
        expect(
          flow.links.find((link) => flow.nodes[link.target]?.key === child),
        ).toMatchObject({
          source: flow.nodes.findIndex((node) => node.key === 'bank'),
        });
      }
      expectConservativeFlow(flow);
      expect(htmlFor(result)).toContain('28.000,00');
      expect(result.estimatedAvailability).not.toBe('21000.00');
    },
  );

  it('limita il residuo a zero con imposte superiori al totale annuale, senza riporti', () => {
    const doc = fixture();
    doc.bankExpenses[0]!.amount = '-14000.00';
    doc.bankExpenses[0]!.categoryIds = [doc.bankExpenseCategories[0]!.id];
    doc.fiscalPaymentOverrides = [{ year: 2026, total: '12000.00' }];
    const result = overview(doc);
    expect(result).toMatchObject({
      fiscalReserve: '0.00',
      fiscalSituation: { paid: '14000.00', excess: '2000.00' },
      estimatedAvailability: '26000.00',
    });
    const flow = buildFinancialOverviewFlow(result);
    expect(
      flow.nodes.some(
        (node) => node.key === 'fiscal' || node.key === 'other-outflows',
      ),
    ).toBe(false);
    expect(flow.nodes.find((node) => node.key === 'available')?.amount).toBe(
      '26000.00',
    );
    expectConservativeFlow(flow);
    expect(overview(doc, 2027)).toMatchObject({
      estimatedAvailability: undefined,
      fiscalSituation: { paid: '0.00' },
    });
  });

  it('mostra margine e stime separate senza inventare il disponibile o rami fiscali', () => {
    const result = overview();
    expect(result).toMatchObject({
      collectedRevenue: '40000.00',
      bankExpenses: '10000.00',
      marginAfterOutflows: '30000.00',
      fiscalReserve: undefined,
      estimatedAvailability: undefined,
      bankExpenseShareOfCollections: '25.00',
    });
    expect(result.analysis?.fiscalProjection).toMatchObject({
      annualTotal: '6400.00',
      totalAdvances: '5600.00',
    });
    const html = htmlFor(result);
    expect(html).toContain('Netto Disponibile');
    expect(html).toContain('Non disponibile');
    expect(html).toContain('Netto Disponibile');
    expect(html).toContain('30.000,00');
    expect(html).toContain('Imposte da Versare');
    const details = detailsFor(result);
    expect(details).toContain('Totale anno');
    expect(details).toContain('6.400,00');
    expect(details).toContain('Totale acconti');
    expect(details).toContain('5.600,00');
    const flow = buildFinancialOverviewFlow(result);
    expect(
      flow.nodes.some((node) => ['fiscal', 'available'].includes(node.key)),
    ).toBe(false);
    expect(
      flow.links.some((link) => flow.nodes[link.source]?.key === 'margin'),
    ).toBe(false);
    expect(flow.message).toContain('totale annuale');
    expectConservativeFlow(flow);
  });

  it('mantiene i versamenti bancari nelle uscite senza sottrarli dalle stime automatiche', () => {
    const doc = fixture();
    const automatic = overview(doc).analysis?.fiscalProjection;
    doc.bankExpenses.push({
      ...meta(),
      date: '2026-06-30',
      amount: '-7000.03',
      description: 'F24 saldo e acconti',
      categoryIds: [doc.bankExpenseCategories[0]!.id],
    });
    const result = overview(doc);
    expect(result).toMatchObject({
      bankExpenses: '17000.03',
      marginAfterOutflows: '22999.97',
      fiscalSituation: {
        total: undefined,
        paid: '7000.03',
        remaining: undefined,
        excess: undefined,
      },
      fiscalReserve: undefined,
      estimatedAvailability: undefined,
    });
    expect(result.analysis?.fiscalProjection).toEqual(automatic);
    const flow = buildFinancialOverviewFlow(result);
    expect(flow.nodes.find((node) => node.key === 'paid-taxes')?.amount).toBe(
      '7000.03',
    );
    expect(
      flow.nodes.some((node) => ['fiscal', 'available'].includes(node.key)),
    ).toBe(false);
    expect(
      flow.links.some((link) => flow.nodes[link.source]?.key === 'margin'),
    ).toBe(false);
    expectConservativeFlow(flow);
    const html = htmlFor(result);
    expect(html).toContain('di cui imposte');
    expect(html).toContain('7.000,03');
    expect(html).not.toContain('Versato oltre il totale previsto');
  });

  it.each(['missing', 'unconfirmed', 'other-year'] as const)(
    'mantiene il margine senza inventare fiscalità: %s',
    (mode) => {
      const doc = fixture();
      if (mode === 'missing') doc.profiles = [];
      if (mode === 'unconfirmed') doc.profiles[0]!.confirmed = false;
      if (mode === 'other-year') doc.profiles[0]!.year = 2025;
      expect(overview(doc)).toMatchObject({
        marginAfterOutflows: '30000.00',
        fiscalReserve: undefined,
        estimatedAvailability: undefined,
      });
      expect(overview(doc).fiscalUnavailableReason).toBeTruthy();
      expect(detailsFor(overview(doc))).toContain(
        overview(doc).fiscalUnavailableReason,
      );
      expect(
        buildFinancialOverviewFlow(overview(doc)).nodes.some(
          (node) => node.key === 'margin',
        ),
      ).toBe(true);
    },
  );

  it('preserva il disavanzo e non crea un flusso incoerente', () => {
    const doc = fixture('10000.00', '12000.00');
    doc.fiscalPaymentOverrides = [{ year: 2026, total: '3000.00' }];
    const result = overview(doc);
    expect(result.marginAfterOutflows).toBe('-2000.00');
    expect(result.estimatedAvailability).toBe('-5000.00');
    expect(htmlFor(result)).toContain('Netto Disponibile');
    expect(htmlFor(result)).toContain('Disavanzo');
    expect(htmlFor(result)).toContain('nessuna ripartizione positiva');
    expect(htmlFor(result)).toContain('-5.000,00');
    expect(buildFinancialOverviewFlow(result)).toMatchObject({
      nodes: [],
      links: [],
      message: expect.stringContaining('superano'),
    });
  });

  it('mostra il margine negativo senza chiamarlo disponibilità quando manca il totale annuale', () => {
    const result = overview(fixture('10000.00', '12000.00'));
    expect(result.marginAfterOutflows).toBe('-2000.00');
    expect(result.estimatedAvailability).toBeUndefined();
    const html = htmlFor(result);
    expect(html).toContain('Netto Disponibile');
    expect(html).toContain('Non disponibile');
    expect(html).toContain('Netto Disponibile');
    expect(html).toContain('-2.000,00');
    expect(buildFinancialOverviewFlow(result)).toMatchObject({
      nodes: [],
      links: [],
    });
  });

  it('tiene separati costi FIC, pianificati e banca; preserva le note di credito', () => {
    const doc = fixture('10000.00', '1000.00');
    doc.businessCosts = [
      {
        ...meta(),
        category: 'Software',
        description: 'Piano',
        monthlyAmount: '500.00',
      },
    ];
    doc.financialSnapshot!.receivedDocuments = [
      {
        id: 'cost',
        type: 'expense',
        date: '2026-02-01',
        amountGross: '1000.00',
        payments: [
          { status: 'paid', amount: '1000.00', paidDate: '2026-02-03' },
        ],
      },
      {
        id: 'credit',
        type: 'passive_credit_note',
        date: '2026-02-01',
        amountGross: '50.00',
        payments: [],
      },
    ];
    doc.financialSnapshot!.issuedDocuments.push(
      invoice('100.00', { type: 'credit_note' }),
    );
    expect(overview(doc)).toMatchObject({
      collectedRevenue: '10000.00',
      issuedRevenue: '10000.00',
      bankExpenses: '1000.00',
      documentedCosts: '1000.00',
      ficPaidCosts: '1000.00',
      plannedBusinessCosts: '6000.00',
      marginAfterOutflows: '9000.00',
      analysis: { issuedCreditNotes: '100.00', receivedCreditNotes: '50.00' },
    });
  });

  it('raggruppa gli incassi per paidDate su tutte le fatture senza perdere controparti sconosciute', () => {
    const doc = fixture();
    doc.financialSnapshot!.issuedDocuments = [
      invoice('0.10', { date: '2025-12-20', entityName: ' ACME  srl ' }),
      invoice('0.20', { entityId: undefined, entityName: 'acme srl' }),
      invoice('7.31', { entityId: undefined, entityName: undefined }),
      invoice('100.00', {
        payments: [
          { amount: '5.00', status: 'paid', paidDate: '2025-01-01' },
          { amount: '6.00', status: 'reversed', paidDate: '2026-01-01' },
          { amount: '7.00', status: 'not_paid', dueDate: '2026-01-01' },
          { amount: '8.00', status: 'paid' },
        ],
      }),
      invoice('100.00', { type: 'credit_note' }),
    ];
    const result = overview(doc);
    expect(
      result.collectionsByClient.map((client) => [client.name, client.amount]),
    ).toEqual([
      ['Controparte non disponibile', '7.31'],
      ['ACME srl', '0.30'],
    ]);
    expect(
      sumMoney(result.collectionsByClient.map((client) => client.amount)),
    ).toBe(result.collectedRevenue);
    expect(
      aggregateCollectionsByClient(doc.financialSnapshot!, 2025)[0]?.amount,
    ).toBe('5.00');
  });

  it('non fonde omonimi con ID diversi o identità ambigue senza ID', () => {
    const doc = fixture();
    doc.financialSnapshot!.issuedDocuments = [
      invoice('1.00', { entityId: 'a' }),
      invoice('2.00', { entityId: 'b' }),
      invoice('3.00', { entityId: undefined }),
    ];
    expect(
      overview(doc).collectionsByClient.map((client) => client.amount),
    ).toEqual(['3.00', '2.00', '1.00']);
  });

  it('unisce dodici mesi per data pagamento FIC e data movimento bancario', () => {
    const doc = fixture();
    doc.financialSnapshot!.issuedDocuments[0]!.date = '2025-12-31';
    doc.bankExpenses[0]!.date = '2026-03-01';
    doc.bankExpenses.push({
      ...doc.bankExpenses[0]!,
      ...meta(),
      date: '2025-03-01',
    });
    const result = overview(doc);
    expect(result.monthly).toHaveLength(12);
    for (const month of result.monthly)
      expect(month.marginAfterOutflows).toBe(
        money(d(month.collectedRevenue!).minus(month.bankExpenses)),
      );
    expect(result.monthly[1]?.marginAfterOutflows).toBe('40000.00');
    expect(result.monthly[2]?.marginAfterOutflows).toBe('-10000.00');
    expect(
      sumMoney(result.monthly.map((month) => month.marginAfterOutflows!)),
    ).toBe(result.marginAfterOutflows);
  });

  it('conta la spesa una volta ma include categorie multiple, sottocategorie e regole', () => {
    const doc = fixture();
    doc.bankExpenseCategories = [
      { ...meta(), id: 'online', name: 'Pagamenti online' },
      { ...meta(), id: 'software', name: 'Software' },
      { ...meta(), id: 'suite', name: 'Suite', parentId: 'software' },
    ];
    doc.bankExpenses[0]!.categoryIds = ['online', 'software', 'suite'];
    doc.bankExpenseRules = [
      { ...meta(), categoryId: 'software', matchText: 'Spesa' },
    ];
    expect(overview(doc).bankExpenses).toBe('10000.00');
    expect(
      overview(doc).bankSummary.categories.map((category) => category.amount),
    ).toEqual(['10000.00', '10000.00']);
    expect(overview(doc).bankSummary.categories[1]?.children[0]?.amount).toBe(
      '10000.00',
    );
    const flow = buildFinancialOverviewFlow(overview(doc));
    expect(
      flow.nodes.find((node) => node.key === 'other-outflows')?.amount,
    ).toBe('10000.00');
    expect(
      flow.nodes.some((node) =>
        ['online', 'software', 'suite'].includes(node.key),
      ),
    ).toBe(false);
    expectConservativeFlow(flow);
  });

  it('riepilogo spese: ranking categorie con figli, ogni movimento una volta per categoria', () => {
    const doc = fixture();
    const tax = doc.bankExpenseCategories[0]!.id;
    doc.bankExpenseCategories.push(
      { ...meta(), id: 'software', name: 'Software' },
      { ...meta(), id: 'suite', name: 'Suite', parentId: 'software' },
    );
    const spend = (amount: string, categoryIds: string[]) => ({
      ...meta(),
      amount: `-${amount}`,
      date: '2026-03-01',
      description: 'Movimento',
      categoryIds,
    });
    doc.bankExpenses.push(
      spend('300.00', [tax, 'software']),
      spend('20.00', ['suite']),
      spend('5.00', ['software', 'suite']),
    );
    const o = overview(doc);
    expect(
      outflowsByCategory(o.bankSummary.categories, o.outflows).map((row) => [
        row.key,
        row.amount,
      ]),
    ).toEqual([
      ['uncategorized', '10000.00'],
      ['software', '325.00'],
      [tax, '300.00'],
    ]);
  });

  it('distingue snapshot assente, raccolte vuote e incassato zero', () => {
    const doc = fixture();
    delete doc.financialSnapshot;
    const absent = overview(doc);
    expect(absent).toMatchObject({
      bankExpenses: '10000.00',
      issuedRevenue: undefined,
      collectedRevenue: undefined,
      marginAfterOutflows: undefined,
      fiscalReserve: undefined,
      estimatedAvailability: undefined,
      documentedCosts: undefined,
    });
    expect(
      absent.monthly.every(
        (month) =>
          month.collectedRevenue === undefined &&
          month.marginAfterOutflows === undefined,
      ),
    ).toBe(true);
    expect(buildFinancialOverviewFlow(absent).links).toEqual([]);
    doc.fiscalPaymentOverrides = [{ year: 2026, total: '5000.00' }];
    expect(overview(doc)).toMatchObject({
      fiscalReserve: '5000.00',
      collectedRevenue: undefined,
      marginAfterOutflows: undefined,
      estimatedAvailability: undefined,
    });
    expect(buildFinancialOverviewFlow(overview(doc)).links).toEqual([]);
    const empty = fixture();
    empty.bankExpenses = [];
    empty.financialSnapshot!.issuedDocuments = [];
    expect(overview(empty)).toMatchObject({
      bankExpenses: '0.00',
      collectedRevenue: '0.00',
      marginAfterOutflows: '0.00',
      estimatedAvailability: undefined,
      bankExpenseShareOfCollections: undefined,
    });
    expect(buildFinancialOverviewFlow(overview(empty)).links).toEqual([]);
    expect(overview(fixture(), 2027)).toMatchObject({
      bankExpenses: '0.00',
      collectedRevenue: '0.00',
      fiscalReserve: undefined,
    });
  });

  it('conserva gli importi del Sankey, inclusi top 5 e resto esatto', () => {
    const doc = fixture('40000.00', '10000.00');
    doc.fiscalPaymentOverrides = [{ year: 2026, total: '12000.00' }];
    doc.financialSnapshot!.issuedDocuments = Array.from({ length: 8 }, (_, i) =>
      invoice('5000.00', { entityId: String(i), entityName: `Cliente ${i}` }),
    );
    const result = overview(doc);
    const flow = buildFinancialOverviewFlow(result);
    const index = (key: string) =>
      flow.nodes.findIndex((node) => node.key === key);
    const incoming = (key: string) =>
      sumMoney(
        flow.links
          .filter((link) => link.target === index(key))
          .map((link) => link.value),
      );
    const outgoing = (key: string) =>
      sumMoney(
        flow.links
          .filter((link) => link.source === index(key))
          .map((link) => link.value),
      );
    expect(
      flow.nodes.find((node) => node.key === 'other-clients')?.amount,
    ).toBe('15000.00');
    expect(incoming('collected')).toBe(result.collectedRevenue);
    expect(outgoing('collected')).toBe(result.collectedRevenue);
    expect(incoming('margin')).toBe(result.marginAfterOutflows);
    expect(outgoing('margin')).toBe(result.marginAfterOutflows);
    expect(flow.links.every((link) => link.value > 0)).toBe(true);
    expectConservativeFlow(flow);
  });

  it.each(['10000.00', '8000.00', '7750.00', '7000.00', '0.00'])(
    'gestisce i confini del Sankey con uscite %s',
    (spent) => {
      const doc = fixture('10000.00', spent);
      doc.fiscalPaymentOverrides = [{ year: 2026, total: '3000.00' }];
      const result = overview(doc);
      const flow = buildFinancialOverviewFlow(result);
      expect(flow.links.every((link) => link.value > 0)).toBe(true);
      expect(
        flow.nodes.every((_, index) =>
          flow.links.some(
            (link) => link.source === index || link.target === index,
          ),
        ),
      ).toBe(true);
      if (d(result.estimatedAvailability!).lt(0)) {
        expect(
          flow.nodes.some(
            (node) => node.key === 'fiscal' || node.key === 'available',
          ),
        ).toBe(false);
        expect(flow.message).toContain('negativo');
        expect(htmlFor(result)).toContain('Disavanzo');
      }
      expectConservativeFlow(flow);
    },
  );

  it('non conta le entrate bancarie, nemmeno in Imposte P.IVA, in spese, Sankey, imposte pagate e margine', () => {
    const doc = fixture();
    const taxId = doc.bankExpenseCategories[0]!.id;
    doc.fiscalPaymentOverrides = [{ year: 2026, total: '12000.00' }];
    doc.bankExpenses.push({
      ...meta(),
      date: '2026-06-30',
      description: 'F24',
      amount: '-3000.00',
      categoryIds: [taxId],
    });
    const before = overview(doc);
    const beforeFlow = buildBankExpenseFlow(doc, 2026);
    doc.bankExpenses.push(
      {
        ...meta(),
        date: '2026-07-01',
        description: 'Rimborso F24',
        amount: '2500.00',
        categoryIds: [taxId],
      },
      {
        ...meta(),
        date: '2026-07-02',
        description: 'Bonifico ricevuto',
        amount: '800.00',
        categoryIds: [],
      },
    );
    const after = overview(doc);
    expect(after).toMatchObject({
      collectedRevenue: '40000.00',
      bankExpenses: '13000.00',
      marginAfterOutflows: '27000.00',
      fiscalSituation: { paid: '3000.00', remaining: '9000.00' },
    });
    expect(after.bankSummary).toEqual(before.bankSummary);
    expect(after.monthly).toEqual(before.monthly);
    expect(buildFinancialOverviewFlow(after)).toEqual(
      buildFinancialOverviewFlow(before),
    );
    expect(buildBankExpenseFlow(doc, 2026)).toEqual(beforeFlow);
  });

  it('conserva anche i centesimi in ogni partizione del Sankey', () => {
    const doc = fixture('40000.13', '10000.07');
    doc.fiscalPaymentOverrides = [{ year: 2026, total: '12000.11' }];
    doc.bankExpenses.push({
      ...meta(),
      date: '2026-06-01',
      description: 'F24',
      amount: '-7000.03',
      categoryIds: [doc.bankExpenseCategories[0]!.id],
    });
    const result = overview(doc);
    expect(result).toMatchObject({
      bankExpenses: '17000.10',
      marginAfterOutflows: '23000.03',
      fiscalSituation: { paid: '7000.03', remaining: '5000.08' },
      estimatedAvailability: '17999.95',
    });
    expectConservativeFlow(buildFinancialOverviewFlow(result));
  });

  it('include il bollo nella stima anno e non nel flusso senza totale annuale', () => {
    const doc = fixture();
    delete doc.financialSnapshot!.issuedDocuments[0]!.stampDuty;
    doc.financialSnapshot!.issuedDocuments[0]!.numeration = '/A';
    const result = overview(doc);
    expect(result.analysis?.fiscalProjection?.stampDuty).toBe('2.00');
    expect(result.analysis?.fiscalProjection?.annualTotal).toBe('6402.00');
    expect(result.fiscalSituation.total).toBeUndefined();
    expect(result.estimatedAvailability).toBeUndefined();
    expect(result.fiscalUnavailableReason).toBeUndefined();
    expect(detailsFor(result)).toContain('6.402,00');
    const flow = buildFinancialOverviewFlow(result);
    expect(
      flow.nodes.some((node) => ['fiscal', 'available'].includes(node.key)),
    ).toBe(false);
    expectConservativeFlow(flow);
  });

  it.each(['40000.00', '20000.00'])(
    'mostra emesso %s e incassato 30000 con perimetri indipendenti',
    (issued) => {
      const doc = fixture('30000.00', '1000.00');
      doc.financialSnapshot!.issuedDocuments = [
        invoice(issued, {
          payments: [
            { amount: '20000.00', status: 'paid', paidDate: '2026-02-01' },
            { amount: '1234.56', status: 'not_paid', dueDate: '2026-12-01' },
          ],
        }),
        invoice('10000.00', { date: '2025-12-01', entityId: 'old-client' }),
      ];
      const result = overview(doc);
      expect(result).toMatchObject({
        issuedRevenue: issued,
        collectedRevenue: '30000.00',
        outstandingRevenue: '1234.56',
      });
      const html = htmlFor(result);
      expect(html).not.toContain('Contesto economico');
      expect(html).not.toContain('Margine dei flussi annuali');
      for (const value of [
        'Fatturato',
        'Incassato',
        'Da incassare',
        issued === '40000.00' ? '40.000,00' : '20.000,00',
        '30.000,00',
        '1.234,56',
      ])
        expect(html).toContain(value);
      expect(html).not.toMatch(/Incassato \/ Fatturato/);
      const flow = buildFinancialOverviewFlow(result);
      expect(flow.message).toContain('totale annuale');
      expect(
        flow.nodes.some((node) => /fatturato|emesso/i.test(node.name)),
      ).toBe(false);
      expectConservativeFlow(flow);
    },
  );

  it('drill-down: mese, uscite per conto e composizione riconciliano con i KPI', () => {
    const doc = fixture('40000.00', '10000.00');
    doc.fiscalPaymentOverrides = [{ year: 2026, total: '3000.00' }];
    doc.bankExpenses.push({
      ...meta(),
      date: '2026-03-10',
      amount: '-1200.00',
      description: 'F24',
      categoryIds: [doc.bankExpenseCategories[0]!.id],
    });
    const result = overview(doc);
    expect(result.outflows).toHaveLength(2);
    expect(sumMoney(result.outflows.map((row) => row.amount))).toBe(
      result.bankExpenses,
    );
    expect(result.outflows.find((row) => row.isTax)).toMatchObject({
      amount: '1200.00',
      account: 'Senza conto',
    });
    expect(result.monthly[2]).toMatchObject({
      bankExpenses: '1200.00',
      paidTaxes: '1200.00',
    });
    expect(sumMoney(result.monthly.map((row) => row.paidTaxes))).toBe(
      result.fiscalSituation.paid,
    );
    // The whole year equals the annual KPIs; a range sums its months only.
    expect(periodTotals(result)).toEqual({
      issuedRevenue: result.issuedRevenue,
      collectedRevenue: result.collectedRevenue,
      bankExpenses: result.bankExpenses,
      paidTaxes: result.fiscalSituation.paid,
      marginAfterOutflows: result.marginAfterOutflows,
      taxesToPay: result.fiscalReserve,
      net: result.estimatedAvailability,
    });
    expect(periodTotals(result, { from: 2, to: 3 })).toEqual({
      issuedRevenue: '0.00',
      collectedRevenue: '40000.00',
      bankExpenses: '11200.00',
      paidTaxes: '1200.00',
      marginAfterOutflows: '28800.00',
      // A range never subtracts the annual taxes still to pay.
      taxesToPay: undefined,
      net: '28800.00',
    });
    expect(periodTotals(result, { from: 3, to: 3 })).toMatchObject({
      collectedRevenue: '0.00',
      marginAfterOutflows: '-1200.00',
    });
    expect(inMonthRange('2026-03-10', { from: 2, to: 3 })).toBe(true);
    expect(inMonthRange('2026-04-01', { from: 2, to: 3 })).toBe(false);
    expect(inMonthRange('2026-04-01')).toBe(true);
    const composition = detailsFor(result, 'composition');
    for (const value of ['40.000,00', '11.200,00', '1.800,00', '27.000,00'])
      expect(composition).toContain(value);
    const outflows = detailsFor(result, 'outflows');
    expect(outflows).toContain('Totale 11.200,00');
  });

  it('non ripete riepiloghi numerici né controlli mostra/nascondi', () => {
    const html = htmlFor(overview());
    expect(html).not.toContain('Contesto economico');
    expect(html).not.toContain('Margine dei flussi annuali');
    expect(html).not.toMatch(/mostra \/ nascondi/i);
  });

  it('abilita ricerca, filtro e paginazione configurabile oltre venti righe', () => {
    type Row = { id: string; name: string; amount: number };
    const rows: Row[] = Array.from({ length: 21 }, (_, index) => ({
      id: String(index),
      name: `Voce ${index + 1}`,
      amount: index + 1,
    }));
    const html = renderToStaticMarkup(
      createElement(DataTable<Row>, {
        preferencesKey: 'test-financial',
        data: rows,
        columns: [
          { id: 'name', header: 'Nome', value: (row) => row.name },
          { id: 'amount', header: 'Importo', value: (row) => row.amount },
        ],
        getRowKey: (row) => row.id,
        emptyMessage: 'Nessuna riga.',
      }),
    );
    expect(html).toContain('aria-label="Ordina per Nome"');
    expect(html).toContain('Configura colonne');
    expect(html).toContain('Cerca nella tabella');
    expect(html).toContain('Filtra la ricerca per colonna');
    expect(html).toContain('Righe per pagina');
    expect(html).toMatch(/data-slot="select-value"[^>]*>20<\/span>/);
    expect(html).toContain('aria-label="Pagina successiva"');
  });
});
