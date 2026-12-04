import {
  effectiveCategoryIds,
  isBankDebit,
  isBankExpenseExcluded,
} from './bank-expenses';
import { calculateFiscalProjection } from './calculations';
import { d, money } from './decimal';
import type { CashDocument, FiscalParameters } from './model';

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
 * over the complete months before `today` (twelve at most).
 */
export function calculateRealNeed(
  doc: Pick<
    CashDocument,
    'bankExpenses' | 'bankExpenseCategories' | 'bankExpenseRules'
  >,
  today: string,
) {
  const first = doc.bankExpenses
    .reduce((min, expense) => (expense.date < min ? expense.date : min), '9')
    .slice(0, 7);
  // shortcut: only the month of the first movement is dropped as partial; a later
  // partial month (a bank change) lowers the average until it leaves the window.
  const months = new Set(
    Array.from({ length: 12 }, (_, index) =>
      monthsBack(today.slice(0, 7), index + 1),
    ).filter((month) => month > first),
  );
  if (!months.size) return undefined;
  const categories = new Map(
    doc.bankExpenseCategories.map((category) => [category.id, category]),
  );
  const isBusiness = (id: string) => {
    const category = categories.get(id);
    return Boolean(
      category?.business ||
      (category?.parentId && categories.get(category.parentId)?.business),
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
    /** Only once a category is marked as work: until then the planned costs stand. */
    businessAnnual: doc.bankExpenseCategories.some(
      (category) => category.business,
    )
      ? money(business.div(months.size).mul(12))
      : undefined,
  };
}

export type RealNeed = NonNullable<ReturnType<typeof calculateRealNeed>>;

/** The revenue that leaves `annualNeed` after contributions and tax, and its rate over the client time. */
export function calculateBreakEven(
  annualNeed: string,
  fiscal: FiscalParameters,
  clientMinutes: number,
) {
  if (clientMinutes <= 0) return undefined;
  let revenue = d(annualNeed);
  // Taxes grow slower than revenue, so need + taxes(revenue) converges.
  for (let step = 0; step < 40; step++) {
    const projection = calculateFiscalProjection(money(revenue), fiscal);
    if (!projection.ok) return undefined;
    revenue = d(annualNeed).plus(projection.value.totalToReserve);
  }
  return {
    revenue: money(revenue),
    hourly: money(revenue.div(clientMinutes).mul(60)),
  };
}

/** What a price leaves in the pocket: after its own expenses, contributions and tax. */
export function calculatePocket(
  price: string,
  expenses: string | undefined,
  fiscal: FiscalParameters,
  monthlyNeed?: string,
) {
  const projection = calculateFiscalProjection(price, fiscal);
  if (!projection.ok) return undefined;
  const net = d(price)
    .minus(projection.value.totalToReserve)
    .minus(expenses ?? 0);
  return {
    taxes: projection.value.totalToReserve,
    net: money(net),
    /** Weeks of real need the net covers. */
    weeks:
      monthlyNeed && d(monthlyNeed).gt(0)
        ? net.div(d(monthlyNeed).mul(12).div(52)).toFixed(1)
        : undefined,
  };
}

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
