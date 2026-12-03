import {
  err,
  meta,
  nowIso,
  ok,
  touch,
  type BankAccount,
  type BankExpense,
  type BankExpenseRow,
  type BankName,
  type BankStatementRow,
  type CashDocument,
  type DateRange,
  type Result,
} from './model';
import { dateRangeSchema } from './schema';

/** An account is its bank; only legacy accounts without one keep showing their old name. */
export const bankAccountLabel = (account: Pick<BankAccount, 'name' | 'bank'>) =>
  account.bank ?? account.name;

/** One account per bank, named after it: there are no custom names. */
export function prepareBankAccount(
  document: Pick<CashDocument, 'bankAccounts' | 'bankExpenses'>,
  bank: BankName | undefined,
  id?: string,
): Result<BankAccount> {
  const accounts = document.bankAccounts;
  const existing = id
    ? accounts.find((account) => account.id === id)
    : undefined;
  if (id && !existing)
    return err({
      code: 'VALIDATION',
      message: 'Il conto non è più presente nell’archivio.',
    });
  if (!bank) return err({ code: 'VALIDATION', message: 'Scegli la banca.' });
  // The stored name is the bank, so the archive's unique-name rule also means one account per bank.
  const name: string = bank;
  if (
    accounts.some(
      (account) =>
        account.id !== id &&
        (account.bank === bank ||
          account.name.trim().toLocaleLowerCase('it') ===
            name.toLocaleLowerCase('it')),
    )
  )
    return err({
      code: 'VALIDATION',
      message: `Esiste già un conto ${bank}.`,
    });
  // The import identity depends on the bank's file: it cannot change under imported movements.
  if (
    existing?.bank &&
    existing.bank !== bank &&
    (existing.coverage?.length ||
      document.bankExpenses.some((expense) => expense.accountId === id))
  )
    return err({
      code: 'VALIDATION',
      message: 'La banca non si può cambiare dopo il primo import.',
    });
  return ok(
    existing
      ? { ...existing, name, bank, updatedAt: nowIso() }
      : { ...meta(), name, bank },
  );
}

export function bankAccountDeletionError(
  document: CashDocument,
  id: string,
): string | undefined {
  const used = document.bankExpenses.filter(
    (expense) => expense.accountId === id,
  ).length;
  return used
    ? `Il conto ha ${used} movimenti importati: eliminali prima di eliminare il conto.`
    : undefined;
}

const shiftDay = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000)
    .toISOString()
    .slice(0, 10);

/** Adds a period to sorted coverage, merging overlapping and adjacent ones. */
export function mergeCoverage(
  ranges: DateRange[],
  added: DateRange,
): DateRange[] {
  const merged: DateRange[] = [];
  for (const range of [...ranges, added].sort((a, b) =>
    a.from.localeCompare(b.from),
  )) {
    const last = merged.at(-1);
    if (last && range.from <= shiftDay(last.to, 1)) {
      if (range.to > last.to) last.to = range.to;
    } else merged.push({ ...range });
  }
  return merged;
}

/** Imported periods, the holes between them and where the next file should start. */
export function bankCoverageStatus(account: BankAccount) {
  const ranges = account.coverage ?? [];
  const gaps = ranges.slice(1).map((range, index) => ({
    from: shiftDay(ranges[index]!.to, 1),
    to: shiftDay(range.from, -1),
  }));
  // The last imported day may have been incomplete when exported: start again from it.
  return { ranges, gaps, downloadFrom: gaps[0]?.from ?? ranges.at(-1)?.to };
}

/** Why a period cannot be declared covered by this statement, if any. */
export function bankPeriodProblem(
  rows: BankStatementRow[],
  period: Partial<DateRange>,
  today: string,
): string | undefined {
  if (!period.from || !period.to)
    return 'Indica la data di inizio e di fine del periodo esportato.';
  if (!dateRangeSchema.safeParse(period).success)
    return 'Il periodo non è valido: la data di inizio deve precedere quella di fine.';
  if (period.to > today) return 'Il periodo non può terminare dopo oggi.';
  const outside = rows.filter(
    (row) => row.date < period.from! || row.date > period.to!,
  ).length;
  return outside
    ? `${outside} movimenti hanno una data fuori dal periodo: controlla le date o il file.`
    : undefined;
}

// A tuple avoids collisions when bank descriptions contain separators.
const identity = (row: BankExpenseRow) =>
  JSON.stringify([row.date, row.time ?? null, row.description, row.amount]);
const sourceOf = (row: BankStatementRow): BankExpenseRow => ({
  date: row.date,
  description: row.description,
  amount: row.amount,
  ...(row.time ? { time: row.time } : {}),
});

export interface BankImportPlan {
  /** Rows not yet imported into this account: they become new movements. */
  added: BankStatementRow[];
  /** Rows already imported into this account. */
  present: number;
}

/**
 * Compares a complete statement with the rows already imported into the same
 * account only; manual movements and other accounts are never compared.
 * Identical rows are a multiset: n in the file and m already imported add
 * max(0, n − m), and fewer rows in the file never remove any.
 */
export function planBankImport(
  expenses: BankExpense[],
  accountId: string,
  rows: BankStatementRow[],
): BankImportPlan {
  const imported = new Map<string, number>();
  for (const expense of expenses)
    if (expense.accountId === accountId && expense.source) {
      const key = identity(expense.source);
      imported.set(key, (imported.get(key) ?? 0) + 1);
    }
  const seen = new Map<string, number>();
  const plan: BankImportPlan = { added: [], present: 0 };
  for (const row of rows) {
    const key = identity(row);
    const occurrence = (seen.get(key) ?? 0) + 1;
    seen.set(key, occurrence);
    if (occurrence <= (imported.get(key) ?? 0)) plan.present++;
    else plan.added.push(row);
  }
  return plan;
}

/**
 * Adds the new movements and records coverage and the import, all in the one
 * mutation the caller persists.
 */
export function applyBankImport(
  document: CashDocument,
  accountId: string,
  plan: BankImportPlan,
  pending: number,
  covered?: DateRange,
) {
  const account = document.bankAccounts.find((entry) => entry.id === accountId);
  if (!account) throw new Error('Il conto non è più presente nell’archivio.');
  const movements = plan.added.map((row) => ({
    ...meta(),
    ...sourceOf(row),
    categoryIds: [],
    accountId,
    source: sourceOf(row),
  }));
  document.bankExpenses.push(...movements);
  if (covered)
    account.coverage = mergeCoverage(account.coverage ?? [], covered);
  account.lastImport = { at: nowIso(), pending };
  touch(account);
  return {
    added: movements.length,
    addedIds: movements.map((movement) => movement.id),
  };
}
