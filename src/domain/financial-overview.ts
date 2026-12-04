import {
  effectiveCategoryIds,
  includedBankExpenses,
  summarizeBankExpenses,
} from './bank-expenses';
import {
  aggregateCollectionsByClient,
  annualPlannedBusinessCosts,
  calculateFinancialAnalysis,
} from './financial-analysis';
import { d, money, percentOut, sumMoney } from './decimal';
import type { CashDocument } from './model';
import { accountBalances, calculateRealNeed } from './real-need';

export function calculateFiscalReserve(
  total: string | undefined,
  paid = '0.00',
) {
  const remaining =
    total === undefined
      ? undefined
      : money(d(total).minus(paid).clamp(0, Infinity));
  const excess =
    total === undefined
      ? undefined
      : money(d(paid).minus(total).clamp(0, Infinity));
  return { total, paid, remaining, excess };
}

export function calculateFinancialOverview(
  doc: CashDocument,
  year: number,
  today: string,
) {
  const analysis = doc.financialSnapshot
    ? calculateFinancialAnalysis(
        doc.financialSnapshot,
        year,
        doc.profiles.find((profile) => profile.year === year),
        doc.businessCosts,
        today,
        doc.profiles.find((profile) => profile.year === year + 1),
        doc.settings.fic.company?.id === doc.financialSnapshot.company.id
          ? doc.settings.fic.taxProfile
          : undefined,
      )
    : undefined;
  const bankSummary = summarizeBankExpenses(
    doc.bankExpenses,
    doc.bankExpenseCategories,
    year,
    doc.bankExpenseRules,
  );
  const collectedRevenue = analysis?.collectedRevenue;
  const marginAfterOutflows =
    collectedRevenue === undefined
      ? undefined
      : money(d(collectedRevenue).minus(bankSummary.total));
  const taxCategoryId = doc.bankExpenseCategories.find(
    (category) => category.systemRole === 'vat_taxes',
  )?.id;
  const accounts = new Map(
    doc.bankAccounts.map((account) => [account.id, account.bank]),
  );
  // Same rows as bankSummary.total: drill-downs reconcile with the KPI.
  const outflows = includedBankExpenses(
    doc.bankExpenses,
    doc.bankExpenseCategories,
    year,
    doc.bankExpenseRules,
  ).map((expense) => {
    const categoryIds = effectiveCategoryIds(expense, doc.bankExpenseRules);
    return {
      id: expense.id,
      date: expense.date,
      description: expense.description,
      amount: expense.amount,
      accountId: expense.accountId,
      categoryIds,
      account: expense.accountId
        ? (accounts.get(expense.accountId) ?? 'Conto non più presente')
        : 'Senza conto',
      categories: categoryIds.flatMap((id) => {
        const name = doc.bankExpenseCategories.find(
          (category) => category.id === id,
        )?.name;
        return name ? [name] : [];
      }),
      // Only included debits pay taxes: a credit in the category is not a payment.
      isTax: taxCategoryId !== undefined && categoryIds.includes(taxCategoryId),
    };
  });
  const paidTaxes = sumMoney(
    outflows.filter((row) => row.isTax).map((row) => row.amount),
  );
  const fiscalPaymentOverride = doc.fiscalPaymentOverrides?.find(
    (entry) => entry.year === year,
  )?.total;
  const fiscalSituation = calculateFiscalReserve(
    fiscalPaymentOverride,
    paidTaxes,
  );
  // All bank expenses include taxes already paid; subtract only the fiscal remainder.
  const estimatedAvailability =
    marginAfterOutflows === undefined || fiscalSituation.remaining === undefined
      ? undefined
      : money(d(marginAfterOutflows).minus(fiscalSituation.remaining));
  const balances = accountBalances(doc);
  const liquidity = balances.length
    ? sumMoney(balances.map((row) => row.amount))
    : undefined;
  const share = (amount: string | undefined) =>
    amount !== undefined &&
    collectedRevenue !== undefined &&
    d(collectedRevenue).gt(0)
      ? percentOut(d(amount).div(collectedRevenue).mul(100))
      : undefined;
  return {
    year,
    today,
    // Kept for month-range views (Sankey clients); never mutated.
    snapshot: doc.financialSnapshot,
    analysis,
    bankSummary,
    outflows,
    issuedRevenue: analysis?.issuedRevenue,
    collectedRevenue,
    outstandingRevenue: analysis?.outstandingRevenue,
    overdueRevenue: analysis?.overdueRevenue,
    bankExpenses: bankSummary.total,
    marginAfterOutflows,
    fiscalSituation,
    fiscalReserve: fiscalSituation.remaining,
    fiscalPaymentOverride,
    fiscalPaymentUnavailableReason:
      fiscalPaymentOverride === undefined
        ? `Manca il totale annuale dei versamenti ${year} del commercialista; ancora da versare e disponibilità stimata non sono determinabili.`
        : undefined,
    fiscalUnavailableReason:
      analysis?.fiscalUnavailableReason ??
      (!analysis
        ? 'Nessuno snapshot Fatture in Cloud disponibile.'
        : undefined),
    estimatedAvailability,
    /** Today's figures, whatever the overview year. */
    balances,
    accountsWithoutBalance: doc.bankAccounts
      .filter((account) => !account.balance)
      .map((account) => account.bank),
    liquidity,
    // What the accounts hold beyond the taxes still to pay this year.
    freeCash:
      liquidity === undefined || fiscalSituation.remaining === undefined
        ? undefined
        : money(d(liquidity).minus(fiscalSituation.remaining)),
    need: calculateRealNeed(doc, today),
    bankExpenseShareOfCollections: share(bankSummary.total),
    monthly: bankSummary.monthly.map((bankMonth, index) => {
      const collected = analysis?.monthly[index]?.collectedRevenue;
      return {
        month: bankMonth.month,
        collectedRevenue: collected,
        bankExpenses: bankMonth.amount,
        paidTaxes: sumMoney(
          outflows
            .filter(
              (row) =>
                row.isTax && Number(row.date.slice(5, 7)) === bankMonth.month,
            )
            .map((row) => row.amount),
        ),
        marginAfterOutflows:
          collected === undefined
            ? undefined
            : money(d(collected).minus(bankMonth.amount)),
      };
    }),
    collectionsByClient: doc.financialSnapshot
      ? aggregateCollectionsByClient(doc.financialSnapshot, year)
      : [],
    plannedBusinessCosts:
      analysis?.plannedBusinessCosts ??
      annualPlannedBusinessCosts(doc.businessCosts),
    documentedCosts: analysis?.documentedCosts,
    ficPaidCosts: analysis?.paidCosts,
  };
}

export type FinancialOverview = ReturnType<typeof calculateFinancialOverview>;

/** Inclusive month range of the overview year; undefined means the whole year. */
export interface MonthRange {
  from: number;
  to: number;
}

export const inMonthRange = (date: string | undefined, range?: MonthRange) => {
  if (!range) return true;
  const month = Number(date?.slice(5, 7));
  return month >= range.from && month <= range.to;
};

/** Flow totals of a month range, summed from the monthly rows; the whole year matches the annual KPIs. */
export function periodTotals(overview: FinancialOverview, range?: MonthRange) {
  const from = range?.from ?? 1;
  const to = range?.to ?? 12;
  const months = overview.monthly.slice(from - 1, to);
  const fic = overview.analysis?.monthly.slice(from - 1, to);
  const bankExpenses = sumMoney(months.map((month) => month.bankExpenses));
  const collectedRevenue = fic
    ? sumMoney(fic.map((month) => month.collectedRevenue))
    : undefined;
  const marginAfterOutflows =
    collectedRevenue === undefined
      ? undefined
      : money(d(collectedRevenue).minus(bankExpenses));
  // Taxes still to pay are an annual figure: a month range never subtracts them.
  const taxesToPay = range ? undefined : overview.fiscalReserve;
  return {
    issuedRevenue: fic
      ? sumMoney(fic.map((month) => month.issuedRevenue))
      : undefined,
    collectedRevenue,
    bankExpenses,
    paidTaxes: sumMoney(months.map((month) => month.paidTaxes)),
    marginAfterOutflows,
    taxesToPay,
    /** What is left: after outflows and, for the whole year, the taxes still to pay. */
    net:
      marginAfterOutflows === undefined
        ? undefined
        : taxesToPay === undefined
          ? marginAfterOutflows
          : money(d(marginAfterOutflows).minus(taxesToPay)),
  };
}

type Outflow = FinancialOverview['outflows'][number];

/** Top-level category totals, largest first: a parent counts each movement once, children
 * included. A movement with several categories counts in each, so totals are not summable. */
export function outflowsByCategory(
  categories: FinancialOverview['bankSummary']['categories'],
  rows: Outflow[],
) {
  return [
    ...categories.map((category) => {
      const ids = new Set([
        category.id,
        ...category.children.map((child) => child.id),
      ]);
      return {
        key: category.id,
        name: category.name,
        amount: sumMoney(
          rows
            .filter((row) => row.categoryIds.some((id) => ids.has(id)))
            .map((row) => row.amount),
        ),
      };
    }),
    {
      key: 'uncategorized',
      name: 'Senza categoria',
      amount: sumMoney(
        rows.filter((row) => !row.categoryIds.length).map((row) => row.amount),
      ),
    },
  ]
    .filter((row) => d(row.amount).gt(0))
    .sort((a, b) => d(b.amount).cmp(a.amount));
}

export interface OverviewFlow {
  nodes: { key: string; name: string; amount: string }[];
  links: { source: number; target: number; value: number }[];
  message?: string;
}

// Monetary arithmetic stays decimal; only positive chart link values become numbers.
// Zero branches are omitted to avoid isolated nodes and zero-height Sankey layouts.
export function buildFinancialOverviewFlow(
  overview: FinancialOverview,
  range?: MonthRange,
): OverviewFlow {
  const {
    collectedRevenue: collected,
    bankExpenses,
    paidTaxes: paid,
    marginAfterOutflows: margin,
    taxesToPay: reserve,
    net: available,
  } = periodTotals(overview, range);
  const flow: OverviewFlow = { nodes: [], links: [] };
  if (collected === undefined || margin === undefined)
    return {
      ...flow,
      message: 'Flusso non disponibile senza uno snapshot Fatture in Cloud.',
    };
  if (d(margin).lt(0))
    return {
      ...flow,
      message:
        'Nel periodo le uscite superano l’incassato: nessuna ripartizione positiva da rappresentare.',
    };
  if (d(collected).isZero())
    return { ...flow, message: 'Nessun incasso nel periodo selezionato.' };
  const node = (key: string, name: string, amount: string) =>
    flow.nodes.push({ key, name, amount }) - 1;
  const link = (source: number, target: number, amount: string) =>
    flow.links.push({ source, target, value: Number(amount) });
  const collectedNode = node('collected', 'Incassato', collected);
  const byClient =
    range && overview.snapshot
      ? aggregateCollectionsByClient(overview.snapshot, overview.year, range)
      : overview.collectionsByClient;
  const clients = byClient.slice(0, 5);
  const others = byClient.slice(5);
  for (const client of clients)
    link(
      node(client.key, client.name, client.amount),
      collectedNode,
      client.amount,
    );
  if (others.length) {
    const amount = sumMoney(others.map((client) => client.amount));
    link(node('other-clients', 'Altri clienti', amount), collectedNode, amount);
  }
  if (d(bankExpenses).gt(0)) {
    const bankNode = node('bank', 'Uscite dai conti', bankExpenses);
    link(collectedNode, bankNode, bankExpenses);
    // Effective tax categories identify a partition; ordinary categories may overlap.
    const otherOutflows = money(d(bankExpenses).minus(paid));
    if (d(paid).gt(0))
      link(bankNode, node('paid-taxes', 'Imposte versate', paid), paid);
    if (d(otherOutflows).gt(0))
      link(
        bankNode,
        node('other-outflows', 'Altre uscite', otherOutflows),
        otherOutflows,
      );
  }
  if (d(margin).gt(0)) {
    const marginNode = node('margin', 'Dopo le uscite', margin);
    link(collectedNode, marginNode, margin);
    if (
      reserve !== undefined &&
      available !== undefined &&
      d(available).gte(0)
    ) {
      if (d(reserve).gt(0))
        link(
          marginNode,
          node('fiscal', 'Imposte da versare', reserve),
          reserve,
        );
      if (d(available).gt(0))
        link(
          marginNode,
          node('available', 'Netto disponibile', available),
          available,
        );
    }
  }
  if (!range && reserve === undefined)
    flow.message = overview.fiscalPaymentUnavailableReason;
  else if (available !== undefined && d(available).lt(0))
    flow.message =
      'Le imposte da versare superano quanto resta dopo le uscite: il netto disponibile è negativo.';
  return flow;
}
