import { d, money } from './decimal';
import {
  type BankExpense,
  type BankExpenseCategory,
  type BankExpenseRule,
  type Vehicle,
} from './model';

export const normalizeBankDescription = (value: string): string =>
  value.trim().replace(/\s+/g, ' ');
// Rule matching is independent from the normalization used for import identity.
export const normalizeBankRuleText = (value: string): string =>
  value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

export function bankRuleMatches(
  description: string,
  matchText: string,
): boolean {
  const key = normalizeBankRuleText(matchText);
  return key.length > 0 && normalizeBankRuleText(description).includes(key);
}

/** Every rule whose text appears in the description: rules are additive. */
export function matchingBankRules(
  expense: Pick<BankExpense, 'description'>,
  rules: BankExpenseRule[],
): BankExpenseRule[] {
  const description = normalizeBankRuleText(expense.description);
  return rules.filter((rule) => {
    const key = normalizeBankRuleText(rule.matchText);
    return key.length > 0 && description.includes(key);
  });
}

export function automaticCategoryIds(
  expense: Pick<BankExpense, 'description'>,
  rules: BankExpenseRule[],
): string[] {
  return [
    ...new Set(
      matchingBankRules(expense, rules).map((rule) => rule.categoryId),
    ),
  ];
}

export function effectiveCategoryIds(
  expense: BankExpense,
  rules: BankExpenseRule[],
): string[] {
  return [
    ...new Set([
      ...expense.categoryIds,
      ...automaticCategoryIds(expense, rules),
    ]),
  ];
}

export const isBankDebit = (expense: Pick<BankExpense, 'amount'>): boolean =>
  expense.amount.startsWith('-');
/** What a debit costs, as the positive amount the expense views and totals use. */
export const bankDebitAmount = (expense: Pick<BankExpense, 'amount'>): string =>
  money(d(expense.amount).neg());

export function isBankExpenseExcluded(
  expense: BankExpense,
  categories: BankExpenseCategory[],
  rules: BankExpenseRule[] = [],
): boolean {
  if (expense.excludedFromCalculations) return true;
  return effectiveCategoryIds(expense, rules).some((id) => {
    const category = categories.find((item) => item.id === id);
    return Boolean(
      category?.excludedFromCalculations ||
      (category?.parentId &&
        categories.find((item) => item.id === category.parentId)
          ?.excludedFromCalculations),
    );
  });
}

const italianAmount = new Intl.NumberFormat('it-IT', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  useGrouping: 'always',
});
const italianDate = new Intl.DateTimeFormat('it-IT', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

function bankExpenseSearchText(
  expense: BankExpense,
  categories: BankExpenseCategory[],
  rules: BankExpenseRule[],
): string {
  const [year, month, day] = expense.date.split('-');
  return [
    expense.description,
    expense.amount,
    expense.amount.replace('.', ','),
    `${italianAmount.format(Number(expense.amount))} €`,
    expense.date,
    `${day}/${month}/${year}`,
    italianDate.format(new Date(`${expense.date}T00:00:00Z`)),
    ...effectiveCategoryIds(expense, rules).map((id) =>
      bankCategoryLabel(categories, id),
    ),
    isBankExpenseExcluded(expense, categories, rules)
      ? 'Esclusa dai conteggi Ignora nei conteggi'
      : 'Inclusa nei conteggi',
  ]
    .join(' ')
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase('it');
}

export function bankCategoryLabel(
  categories: BankExpenseCategory[],
  id: string,
): string {
  const category = categories.find((item) => item.id === id);
  const parent = categories.find((item) => item.id === category?.parentId);
  const label = parent
    ? `${parent.name} → ${category!.name}`
    : (category?.name ?? '');
  return category?.systemRole === 'vat_taxes'
    ? `${label} (sistema · Imposte P.IVA)`
    : label;
}
export function bankCategoryTree(categories: BankExpenseCategory[]) {
  const sorted = [...categories].sort((a, b) =>
    a.name.localeCompare(b.name, 'it'),
  );
  return sorted
    .filter((category) => !category.parentId)
    .map((category) => ({
      ...category,
      children: sorted.filter((child) => child.parentId === category.id),
    }));
}

export function filterBankCategoryTree(
  categories: BankExpenseCategory[],
  query: string,
) {
  const needle = query.trim().toLocaleLowerCase('it');
  return bankCategoryTree(categories).flatMap((category) => {
    if (category.name.toLocaleLowerCase('it').includes(needle))
      return [category];
    const children = category.children.filter((child) =>
      child.name.toLocaleLowerCase('it').includes(needle),
    );
    return children.length ? [{ ...category, children }] : [];
  });
}

export function bankCategoryDeletionBlocker(
  categories: BankExpenseCategory[],
  expenses: BankExpense[],
  id: string,
  rules: BankExpenseRule[] = [],
  vehicles: Pick<Vehicle, 'name' | 'categoryId'>[] = [],
): string | undefined {
  if (
    categories.some(
      (category) => category.id === id && category.systemRole === 'vat_taxes',
    )
  )
    return 'La categoria di sistema non può essere eliminata.';
  const vehicle = vehicles.find((item) => item.categoryId === id);
  if (vehicle)
    return `La categoria è del veicolo ${vehicle.name}: elimina prima il veicolo.`;
  if (categories.some((category) => category.parentId === id))
    return 'La categoria contiene sottocategorie.';
  if (expenses.some((expense) => expense.categoryIds.includes(id)))
    return 'La categoria è assegnata manualmente ad almeno un movimento.';
  if (rules.some((rule) => rule.categoryId === id))
    return 'La categoria è utilizzata da almeno una regola automatica.';
  return undefined;
}

export function filterBankExpenses(
  expenses: BankExpense[],
  categories: BankExpenseCategory[],
  year: number | undefined,
  query = '',
  category = 'all',
  uncategorizedOnly = false,
  rules: BankExpenseRule[] = [],
  /** account: an account id, or 'none' for movements without one. */
  {
    account,
    direction,
  }: { account?: string; direction?: 'debit' | 'credit' } = {},
): BankExpense[] {
  const categoryIds = new Set([
    category,
    ...categories
      .filter((item) => item.parentId === category)
      .map((item) => item.id),
  ]);
  const needle = query.trim().toLocaleLowerCase('it').replace(/\s+/g, ' ');
  return expenses
    .filter((expense) => {
      if (
        expense.date.slice(0, 4) !== String(year) ||
        (account && (expense.accountId ?? 'none') !== account) ||
        (direction && isBankDebit(expense) !== (direction === 'debit')) ||
        (needle &&
          !bankExpenseSearchText(expense, categories, rules).includes(needle))
      )
        return false;
      const effective = effectiveCategoryIds(expense, rules);
      return uncategorizedOnly || category === 'none'
        ? effective.length === 0
        : category === 'all' || effective.some((id) => categoryIds.has(id));
    })
    .sort((a, b) => b.date.localeCompare(a.date));
}

/** The year's expenses: included debits only, each with its positive amount.
 * Credits are kept in the register but never count as expenses. */
export function includedBankExpenses(
  expenses: BankExpense[],
  categories: BankExpenseCategory[],
  year: number | undefined,
  rules: BankExpenseRule[] = [],
): BankExpense[] {
  return expenses
    .filter(
      (expense) =>
        isBankDebit(expense) &&
        expense.date.slice(0, 4) === String(year) &&
        !isBankExpenseExcluded(expense, categories, rules),
    )
    .map((expense) => ({ ...expense, amount: bankDebitAmount(expense) }));
}

export function summarizeBankExpenses(
  expenses: BankExpense[],
  categories: BankExpenseCategory[],
  year: number | undefined,
  rules: BankExpenseRule[] = [],
) {
  const annual = includedBankExpenses(expenses, categories, year, rules);
  const total = annual.reduce((sum, expense) => sum.plus(expense.amount), d(0));
  const percentage = (amount: string) =>
    total.isZero() ? '0.0' : d(amount).div(total).mul(100).toFixed(1);
  const aggregate = (rows: BankExpense[]) => {
    const amount = money(
      rows.reduce((sum, expense) => sum.plus(expense.amount), d(0)),
    );
    return { count: rows.length, amount, percentage: percentage(amount) };
  };
  const direct = new Map<string, BankExpense[]>();
  for (const expense of annual) {
    const effective = effectiveCategoryIds(expense, rules);
    for (const key of effective.length ? effective : ['']) {
      const bucket = direct.get(key) ?? [];
      bucket.push(expense);
      direct.set(key, bucket);
    }
  }
  const uncategorized = direct.get('') ?? [];
  const uncategorizedIds = new Set(uncategorized.map((expense) => expense.id));
  return {
    total: money(total),
    count: annual.length,
    categorized: aggregate(
      annual.filter((expense) => !uncategorizedIds.has(expense.id)),
    ),
    uncategorized: aggregate(uncategorized),
    monthly: Array.from({ length: 12 }, (_, index) => ({
      month: index + 1,
      ...aggregate(
        annual.filter(
          (expense) => Number(expense.date.slice(5, 7)) === index + 1,
        ),
      ),
    })),
    categories: bankCategoryTree(categories).map((category) => ({
      id: category.id,
      name: category.name,
      ...aggregate([
        ...new Set([
          ...(direct.get(category.id) ?? []),
          ...category.children.flatMap((child) => direct.get(child.id) ?? []),
        ]),
      ]),
      children: category.children.map((child) => ({
        id: child.id,
        name: child.name,
        ...aggregate(direct.get(child.id) ?? []),
      })),
    })),
  };
}
