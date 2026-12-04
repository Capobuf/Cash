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
  calculateBreakEven,
  calculatePocket,
  calculateRealNeed,
} from '../../src/domain/real-need';
import { cashDocumentSchema } from '../../src/domain/schema';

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
      businessAnnual: undefined,
    });
  });

  it('non è calcolabile senza un mese completo dopo quello del primo movimento', () => {
    const { doc } = fixture();
    expect(calculateRealNeed(doc, '2026-09-30')).toBeUndefined();
    expect(
      calculateRealNeed(createEmptyDocument(), '2026-11-15'),
    ).toBeUndefined();
  });

  it('guarda al massimo dodici mesi', () => {
    const { doc } = fixture();
    expect(calculateRealNeed(doc, '2027-10-15')?.months).toBe(12);
    // September 2026 has left the window: October's 1,300 and November's 5,000 remain.
    expect(calculateRealNeed(doc, '2027-10-15')?.monthly).toBe('525.00');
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
    profile.revenueTarget = '40000.00';
    const planned = calculateProfile(profile, []);
    const real = calculateProfile(profile, [], need.businessAnnual);
    if (!planned.ok || !real.ok) throw new Error('profilo non calcolabile');
    expect(real.value.annualBusinessCosts).toBe('1200.00');
    expect(Number(planned.value.availableIncome)).toBe(
      Number(real.value.availableIncome) + 1200,
    );
    // The hourly target comes from the revenue target, never from the costs.
    expect(real.value.hourlyTarget).toBe(planned.value.hourlyTarget);
  });
});

describe('pareggio e netto in tasca', () => {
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

  it('il netto toglie spese, contributi e imposta e si misura in settimane di spese', () => {
    // 67% of 1,000 = 670; INPS 26.07% = 174.67; tax 15% of 495.33 = 74.30.
    expect(calculatePocket('1000.00', '50.00', fiscal, '1300.00')).toEqual({
      taxes: '248.97',
      net: '701.03',
      weeks: '2.3',
    });
    expect(
      calculatePocket('1000.00', undefined, fiscal)?.weeks,
    ).toBeUndefined();
  });

  it('i totali del preventivo mostrano pavimento, netto e copertura', () => {
    const value = calculateQuote(
      [{ ...meta(), name: 'Voce', subItems: [], chosenPrice: '400.00' }],
      '80.00',
    );
    const html = renderToStaticMarkup(
      createElement(Analysis, {
        totals: true,
        value,
        floor: '500.00',
        pocket: calculatePocket('400.00', undefined, fiscal, '1300.00'),
      }),
    );
    for (const text of [
      'Pavimento',
      'prezzo sotto il fabbisogno',
      'Contributi e imposta',
      'Netto in tasca',
      'settimane',
    ])
      expect(html).toContain(text);
    expect(
      renderToStaticMarkup(createElement(Analysis, { totals: true, value })),
    ).not.toContain('Pavimento');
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
