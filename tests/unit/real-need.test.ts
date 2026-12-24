import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Analysis } from '../../src/renderer/components/Analysis';
import { FinancialOverviewDashboard } from '../../src/renderer/components/FinancialOverviewDashboard';
import { applyBankImport } from '../../src/domain/bank-accounts';
import { prepareBankExpenseCategory } from '../../src/domain/bank-expense-editing';
import {
  calculateFiscalProjection,
  calculateProfile,
  calculateQuote,
  expenseLines,
  snapshotRates,
} from '../../src/domain/calculations';
import { calculateFinancialOverview } from '../../src/domain/financial-overview';
import {
  createEmptyDocument,
  createFiscalPreset2026,
  meta,
  type BankExpense,
} from '../../src/domain/model';
import {
  accountBalances,
  breakEvenRates,
  calculateBreakEven,
  calculateRealNeed,
  fixedWorkCosts,
  priceBreakdown,
} from '../../src/domain/real-need';
import { cashDocumentSchema } from '../../src/domain/schema';

const months2027 = (count: number) =>
  Array.from(
    { length: count },
    (_, index) => `2027-${String(index + 1).padStart(2, '0')}`,
  );
const movement = (
  date: string,
  amount: string,
  overrides: Partial<BankExpense> = {},
): BankExpense => ({
  ...meta(),
  date,
  description: 'Movimento',
  amount,
  categoryIds: [],
  ...overrides,
});

function fixture() {
  const doc = createEmptyDocument();
  const tax = doc.bankExpenseCategories[0]!;
  const work = { ...meta(), name: 'Lavoro' };
  const hosting = { ...meta(), name: 'Hosting', parentId: work.id };
  const ignored = {
    ...meta(),
    name: 'Giroconti',
    excludedFromCalculations: true,
  };
  doc.bankExpenseCategories.push(work, hosting, ignored);
  doc.bankExpenses = [
    // First month: partial by construction, never averaged.
    movement('2026-08-20', '-900.00'),
    movement('2026-09-05', '-1000.00'),
    movement('2026-09-10', '-200.00', { categoryIds: [hosting.id] }),
    movement('2026-09-16', '-1400.00', { categoryIds: [tax.id] }),
    movement('2026-09-20', '-500.00', { categoryIds: [ignored.id] }),
    movement('2026-09-25', '3000.00'),
    movement('2026-10-05', '-1300.00'),
    movement('2026-10-06', '-70.00', { excludedFromCalculations: true }),
    // Current month: incomplete, never averaged.
    movement('2026-11-02', '-5000.00'),
  ];
  return { doc, work, hosting };
}

describe('fabbisogno reale', () => {
  it('media le uscite dei mesi completi, senza imposte, entrate ed esclusi', () => {
    const { doc } = fixture();
    expect(calculateRealNeed(doc, '2026-11-15')).toEqual({
      months: 2,
      monthly: '1250.00',
      annual: '15000.00',
      businessMonthly: '0.00',
      businessAnnual: '0.00',
    });
  });

  it('non è calcolabile senza un mese completo dopo quello del primo movimento', () => {
    const { doc } = fixture();
    expect(calculateRealNeed(doc, '2026-09-30')).toBeUndefined();
    expect(
      calculateRealNeed(createEmptyDocument(), '2026-11-15'),
    ).toBeUndefined();
    expect(fixedWorkCosts(createEmptyDocument(), '2026-11-15')).toBe('0.00');
  });

  it('guarda al massimo dodici mesi', () => {
    const { doc } = fixture();
    for (const month of ['2026-12', ...months2027(10)])
      doc.bankExpenses.push(movement(`${month}-10`, '-600.00'));
    expect(calculateRealNeed(doc, '2027-10-15')?.months).toBe(12);
    // September 2026 has left the window: October's 1,300, November's 5,000
    // and ten months at 600 remain.
    expect(calculateRealNeed(doc, '2027-10-15')?.monthly).toBe('1025.00');
  });

  it('i mesi dopo l’ultimo movimento non contano come mesi a spesa zero', () => {
    const { doc } = fixture();
    // Nothing imported since November 2026, its month partial like the first.
    expect(calculateRealNeed(doc, '2027-03-15')).toMatchObject({
      months: 2,
      monthly: '1250.00',
    });
    expect(calculateRealNeed(doc, '2028-03-15')).toBeUndefined();
  });

  it('senza fabbisogno non c’è una tariffa minima', () => {
    const snapshot = {
      hourlyTarget: '60.00',
      fiscal: createFiscalPreset2026().fiscal,
      availableClientMinutes: 60_000,
    };
    expect(breakEvenRates(snapshot, undefined)).toBeUndefined();
    expect(breakEvenRates(undefined, undefined)).toBeUndefined();
    const { doc } = fixture();
    const need = calculateRealNeed(doc, '2026-11-15')!;
    const rates = breakEvenRates(snapshot, need)!;
    expect(rates.hourly).toBe(
      calculateBreakEven(need.annual, snapshot.fiscal, 60_000)!.hourly,
    );
    expect(rates.hourly).not.toBe(snapshot.hourlyTarget);
  });

  it('il costo di lavoro si eredita dalla categoria principale e alimenta il profilo', () => {
    const { doc, work } = fixture();
    const flagged = prepareBankExpenseCategory(
      doc.bankExpenseCategories,
      work.name,
      undefined,
      work.id,
      false,
      true,
    );
    if (!flagged.ok) throw new Error(flagged.error.message);
    doc.bankExpenseCategories[1] = flagged.value;
    expect(cashDocumentSchema.safeParse(doc).success).toBe(true);
    const need = calculateRealNeed(doc, '2026-11-15')!;
    expect(need.businessMonthly).toBe('100.00');
    expect(need.businessAnnual).toBe('1200.00');

    const profile = createFiscalPreset2026();
    profile.confirmed = true;
    profile.desiredMonthlyNet = '3000.00';
    const none = calculateProfile(profile, '0.00');
    const real = calculateProfile(profile, fixedWorkCosts(doc, '2026-11-15'));
    if (!none.ok || !real.ok) throw new Error('profilo non calcolabile');
    expect(real.value.annualFixedCosts).toBe('1200.00');
    // The fixed costs raise the revenue and the rate, never the net.
    expect(real.value.netHourly).toBe(none.value.netHourly);
    expect(Number(real.value.revenueTarget)).toBeGreaterThan(
      Number(none.value.revenueTarget) + 1200,
    );
    expect(Number(real.value.hourlyTarget)).toBeGreaterThan(
      Number(none.value.hourlyTarget),
    );
  });

  it('le categorie dei veicoli restano fuori dai costi fissi: i preventivi le addebitano a km', () => {
    const { doc, work, hosting } = fixture();
    doc.bankExpenseCategories[1] = { ...work, business: true };
    doc.vehicles = [
      {
        ...meta(),
        name: 'Auto',
        fuel: 'Benzina',
        consumption: '15',
        consumptionUnit: 'km/l',
        annualKm: '10000',
        annualInsurance: '0.00',
        annualTax: '0.00',
        annualMaintenance: '0.00',
        categoryId: work.id,
      },
    ];
    const need = calculateRealNeed(doc, '2026-11-15')!;
    // Hosting is a subcategory of the vehicle's category: out with it.
    expect(hosting.parentId).toBe(work.id);
    expect(need.businessAnnual).toBe('0.00');
    // It still counts in what the accounts spend.
    expect(need.monthly).toBe('1250.00');
  });

  it('un veicolo senza categoria non toglie i costi di lavoro delle categorie principali', () => {
    const { doc, work } = fixture();
    doc.bankExpenseCategories[1] = { ...work, business: true };
    doc.bankExpenses.push(
      movement('2026-10-12', '-300.00', { categoryIds: [work.id] }),
    );
    const withoutVehicles = calculateRealNeed(doc, '2026-11-15')!;
    expect(withoutVehicles.businessAnnual).toBe('3000.00');
    doc.vehicles = [
      {
        ...meta(),
        name: 'Auto',
        fuel: 'Benzina',
        consumption: '15',
        consumptionUnit: 'km/l',
        annualKm: '10000',
        annualInsurance: '0.00',
        annualTax: '0.00',
        annualMaintenance: '0.00',
      },
    ];
    expect(cashDocumentSchema.safeParse(doc).success).toBe(true);
    expect(calculateRealNeed(doc, '2026-11-15')).toEqual(withoutVehicles);
  });
});

describe('pareggio e scomposizione del prezzo', () => {
  const { fiscal } = createFiscalPreset2026();

  it('l’incasso di pareggio lascia esattamente il fabbisogno dopo contributi e imposta', () => {
    const breakEven = calculateBreakEven('15000.00', fiscal, 60000)!;
    const projection = calculateFiscalProjection(breakEven.revenue, fiscal);
    if (!projection.ok) throw new Error(projection.error.message);
    expect(Number(projection.value.fiscalNet)).toBeCloseTo(15000, 1);
    expect(breakEven.hourly).toBe(
      (Number(breakEven.revenue) / 1000).toFixed(2),
    );
    expect(calculateBreakEven('15000.00', fiscal, 0)).toBeUndefined();
  });

  it('il prezzo si divide in contributi, imposta, spese, costi fissi e quel che resta', () => {
    // 67% of 1,000 = 670; INPS 26.07% = 174.67; tax 15% of 495.33 = 74.30.
    expect(
      priceBreakdown('1000.00', '50.00', 600, {
        fiscal,
        netHourly: '50.00',
        fixedCostsHourly: '5.00',
      }),
    ).toEqual({
      price: '1000.00',
      minutes: 600,
      profitabilityCoefficient: '67',
      forfaitIncome: '670.00',
      contributionRate: '26.07',
      taxBase: '495.33',
      effectiveTaxRate: '15',
      fixedCostsHourly: '5.00',
      netHourly: '50.00',
      contributions: '174.67',
      substituteTax: '74.30',
      expenses: '50.00',
      fixedCosts: '50.00',
      left: '651.03',
      target: '500.00',
    });
  });

  it('elenca le spese del preventivo, le trasferte con km e costo al km', () => {
    expect(
      expenseLines([
        {
          ...meta(),
          name: 'Sopralluogo',
          subItems: [
            { ...meta(), kind: 'expense', description: '', amount: '12.5' },
            { ...meta(), kind: 'expense', description: 'Da stimare' },
            {
              ...meta(),
              kind: 'travel',
              description: 'Studio → Cliente',
              roundTrip: true,
              occurrences: 1,
              totalDistanceKm: '120.0',
              vehicleCostPerKm: '0.350000',
              vehicleName: 'Auto',
              totalCost: '42.00',
            },
          ],
        },
      ]),
    ).toMatchObject([
      { description: 'Sopralluogo', amount: '12.50' },
      {
        description: 'Studio → Cliente',
        amount: '42.00',
        km: '120.0',
        perKm: '0.350000',
        vehicle: 'Auto',
      },
    ]);
  });

  it('le spese del preventivo includono contributi e imposta che generano', () => {
    const rates = snapshotRates({ hourlyTarget: '60.00', fiscal })!;
    const value = calculateQuote(
      [
        {
          ...meta(),
          name: 'Voce',
          subItems: [
            { ...meta(), kind: 'time', description: 'Lavoro', minutes: 60 },
            {
              ...meta(),
              kind: 'expense',
              description: 'Pezzo',
              amount: '100.00',
            },
          ],
        },
      ],
      rates,
    );
    expect(value.expenses).toBe('100.00');
    expect(value.theoreticalValue).toBe('193.15');
    // What the client pays for the expense leaves it whole after taxes.
    const projection = calculateFiscalProjection('133.15', fiscal);
    if (!projection.ok) throw new Error(projection.error.message);
    expect(Number(projection.value.fiscalNet)).toBeCloseTo(100, 1);
  });

  it('i totali del preventivo mostrano minimo, consigliato e dove va il prezzo', () => {
    const value = calculateQuote(
      [{ ...meta(), name: 'Voce', subItems: [], chosenPrice: '400.00' }],
      snapshotRates({ hourlyTarget: '80.00', fiscal }),
    );
    const html = renderToStaticMarkup(
      createElement(Analysis, {
        value,
        floor: '500.00',
        breakdown: priceBreakdown('400.00', undefined, 0, {
          fiscal,
          netHourly: '50.00',
          fixedCostsHourly: '5.00',
        }),
      }),
    );
    for (const text of [
      'Prezzo minimo',
      'Il prezzo scelto è sotto',
      'Prezzo consigliato',
      'Contributi INPS',
      'Imposta',
      'Costi fissi',
      'Resta a te',
    ])
      expect(html).toContain(text);
    expect(
      renderToStaticMarkup(createElement(Analysis, { value })),
    ).not.toContain('Resta a te');
  });
});

describe('saldo dei conti e soldi liberi', () => {
  it('aggiorna il saldo dichiarato con i movimenti successivi dello stesso conto', () => {
    const doc = createEmptyDocument();
    const fineco = { ...meta(), name: 'Fineco', bank: 'Fineco' as const };
    const revolut = { ...meta(), name: 'Revolut', bank: 'Revolut' as const };
    doc.bankAccounts = [fineco, revolut];
    doc.bankExpenses = [
      movement('2026-10-01', '-999.00', { accountId: fineco.id }),
      movement('2026-10-02', '-100.00', { accountId: fineco.id }),
      movement('2026-10-03', '250.00', {
        accountId: fineco.id,
        excludedFromCalculations: true,
      }),
      movement('2026-10-03', '-40.00', { accountId: revolut.id }),
    ];
    applyBankImport(doc, fineco.id, { added: [], present: 0 }, 0, undefined, {
      date: '2026-10-01',
      amount: '5000.00',
    });
    expect(cashDocumentSchema.safeParse(doc).success).toBe(true);
    expect(accountBalances(doc)).toEqual([
      { bank: 'Fineco', date: '2026-10-01', amount: '5150.00' },
    ]);

    const overview = calculateFinancialOverview(doc, 2026, '2026-11-15');
    expect(overview.liquidity).toBe('5150.00');
    expect(overview.accountsWithoutBalance).toEqual(['Revolut']);
    // Without the accountant's annual total the taxes to pay are unknown.
    expect(overview.freeCash).toBeUndefined();
    doc.fiscalPaymentOverrides = [{ year: 2026, total: '1150.00' }];
    const withTotal = calculateFinancialOverview(doc, 2026, '2026-11-15');
    expect(withTotal.freeCash).toBe('4000.00');
    const html = renderToStaticMarkup(
      createElement(FinancialOverviewDashboard, { overview: withTotal }),
    );
    for (const text of [
      'Conti e liquidità',
      'Liquidità Netta',
      'Saldo a oggi',
      'Non indicato',
      'Fabbisogno Mensile',
    ])
      expect(html).toContain(text);
    // Today's figures make no sense on a past year's overview.
    expect(
      renderToStaticMarkup(
        createElement(FinancialOverviewDashboard, {
          overview: calculateFinancialOverview(doc, 2025, '2026-11-15'),
        }),
      ),
    ).not.toContain('Conti e liquidità');
  });
});
