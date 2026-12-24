import {
  effectiveCategoryIds,
  isBankDebit,
  isBankExpenseExcluded,
} from './bank-expenses';
import {
  calculateFiscalProjection,
  revenueForNet,
  snapshotRates,
  type Rates,
} from './calculations';
import { d, decimalHours, money } from './decimal';
import type { CashDocument, FiscalParameters, ProfileSnapshot } from './model';

const monthsBack = (month: string, back: number): string =>
  new Date(
    Date.UTC(
      Number(month.slice(0, 4)),
      Number(month.slice(5, 7)) - 1 - back,
      1,
    ),
  )
    .toISOString()
    .slice(0, 7);

/**
 * What life and work really cost: the included debits, taxes apart, averaged
 * over the complete months before `today` (twelve at most). The fixed work
 * costs leave the vehicles out: quotes charge them per km.
 */
export function calculateRealNeed(
  doc: Pick<
    CashDocument,
    'bankExpenses' | 'bankExpenseCategories' | 'bankExpenseRules' | 'vehicles'
  >,
  today: string,
) {
  let first = '9';
  let last = '';
  for (const { date } of doc.bankExpenses) {
    if (date < first) first = date;
    if (date > last) last = date;
  }
  // Complete months lie between the first and the last movement: the months
  // of both may be partial, and nothing was imported after the last one.
  // shortcut: a partial month in between (a bank change) still lowers the
  // average until it leaves the window.
  const months = new Set(
    Array.from({ length: 12 }, (_, index) =>
      monthsBack(today.slice(0, 7), index + 1),
    ).filter((month) => month > first.slice(0, 7) && month < last.slice(0, 7)),
  );
  if (!months.size) return undefined;
  const categories = new Map(
    doc.bankExpenseCategories.map((category) => [category.id, category]),
  );
  const vehicleCategories = new Set(
    doc.vehicles.flatMap((vehicle) => vehicle.categoryId ?? []),
  );
  const isBusiness = (id: string) => {
    const category = categories.get(id);
    const parent = category?.parentId
      ? categories.get(category.parentId)
      : undefined;
    return Boolean(
      (category?.business || parent?.business) &&
      !vehicleCategories.has(id) &&
      !(parent && vehicleCategories.has(parent.id)),
    );
  };
  let total = d(0);
  let business = d(0);
  for (const expense of doc.bankExpenses) {
    if (
      !months.has(expense.date.slice(0, 7)) ||
      !isBankDebit(expense) ||
      isBankExpenseExcluded(
        expense,
        doc.bankExpenseCategories,
        doc.bankExpenseRules,
      )
    )
      continue;
    const ids = effectiveCategoryIds(expense, doc.bankExpenseRules);
    if (ids.some((id) => categories.get(id)?.systemRole === 'vat_taxes'))
      continue;
    total = total.minus(expense.amount);
    if (ids.some(isBusiness)) business = business.minus(expense.amount);
  }
  return {
    months: months.size,
    monthly: money(total.div(months.size)),
    annual: money(total.div(months.size).mul(12)),
    businessMonthly: money(business.div(months.size)),
    businessAnnual: money(business.div(months.size).mul(12)),
  };
}

/** The fixed work costs of a year, from the accounts; none without a complete month. */
export const fixedWorkCosts = (
  doc: Parameters<typeof calculateRealNeed>[0],
  today: string,
): string => calculateRealNeed(doc, today)?.businessAnnual ?? '0.00';

export type RealNeed = NonNullable<ReturnType<typeof calculateRealNeed>>;

/** The revenue that leaves `annualNeed` after contributions and tax, and its rate over the client time. */
export function calculateBreakEven(
  annualNeed: string,
  fiscal: FiscalParameters,
  clientMinutes: number,
) {
  if (clientMinutes <= 0) return undefined;
  const revenue = revenueForNet(annualNeed, fiscal);
  if (!revenue.ok) return undefined;
  return {
    revenue: revenue.value,
    hourly: money(d(revenue.value).div(clientMinutes).mul(60)),
  };
}

/** The rates that only cover the real need, the floor under every price; none
 * while the accounts hold no complete month. */
export function breakEvenRates(
  snapshot:
    | Pick<
        ProfileSnapshot,
        'hourlyTarget' | 'fiscal' | 'availableClientMinutes'
      >
    | undefined,
  need: RealNeed | undefined,
): Rates | undefined {
  const breakEven =
    snapshot &&
    need &&
    calculateBreakEven(
      need.annual,
      snapshot.fiscal,
      snapshot.availableClientMinutes,
    );
  return breakEven ? snapshotRates(snapshot, breakEven.hourly) : undefined;
}

/** Where a price goes: contributions, tax, the job's own expenses, its hours'
 * share of the fixed work costs and what is left, against the desired net. */
export function priceBreakdown(
  price: string,
  expenses: string | undefined,
  minutes: number | undefined,
  snapshot: Pick<ProfileSnapshot, 'fiscal' | 'netHourly' | 'fixedCostsHourly'>,
) {
  const projection = calculateFiscalProjection(price, snapshot.fiscal);
  if (!projection.ok) return undefined;
  const hours = decimalHours(minutes ?? 0);
  const fixedCosts = money(hours.mul(snapshot.fixedCostsHourly));
  return {
    price,
    minutes: minutes ?? 0,
    // How each part is reached, for the reader who asks.
    profitabilityCoefficient: snapshot.fiscal.profitabilityCoefficient,
    forfaitIncome: projection.value.forfaitIncome,
    contributionRate: snapshot.fiscal.contributionRate,
    taxBase: projection.value.taxBase,
    effectiveTaxRate: projection.value.effectiveTaxRate,
    fixedCostsHourly: snapshot.fixedCostsHourly,
    netHourly: snapshot.netHourly,
    contributions: projection.value.contributions,
    substituteTax: projection.value.substituteTax,
    expenses: money(expenses ?? 0),
    fixedCosts,
    left: money(
      d(price)
        .minus(projection.value.totalToReserve)
        .minus(expenses ?? 0)
        .minus(fixedCosts),
    ),
    target: money(hours.mul(snapshot.netHourly)),
  };
}

export type PriceBreakdown = NonNullable<ReturnType<typeof priceBreakdown>>;

/** Each declared balance plus every movement booked on the account after its day. */
export function accountBalances(
  doc: Pick<CashDocument, 'bankAccounts' | 'bankExpenses'>,
) {
  return doc.bankAccounts.flatMap((account) => {
    const { balance } = account;
    if (!balance) return [];
    return [
      {
        bank: account.bank,
        date: balance.date,
        amount: money(
          doc.bankExpenses.reduce(
            (sum, expense) =>
              expense.accountId === account.id && expense.date > balance.date
                ? sum.plus(expense.amount)
                : sum,
            d(balance.amount),
          ),
        ),
      },
    ];
  });
}
