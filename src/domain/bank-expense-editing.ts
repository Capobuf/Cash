import { isBankDebit, normalizeBankDescription } from './bank-expenses';
import { d, money, parseDecimalInput } from './decimal';
import {
  err,
  meta,
  nowIso,
  ok,
  type BankExpense,
  type BankExpenseCategory,
  type CashDocument,
  type Result,
} from './model';
import { bankExpenseRowSchema } from './schema';

export interface BankExpenseDraft {
  date: string;
  description: string;
  amount: string;
  categoryIds: string[];
}
export type BankCategoryAction = 'add' | 'remove' | 'replace' | 'clear';

export function prepareBankExpenseCategory(
  categories: BankExpenseCategory[],
  nameInput: string,
  parentId?: string,
  id?: string,
  excludedFromCalculations?: boolean,
  business?: boolean,
  /** `null` takes the icon away; left out, it stays as it is. */
  icon?: string | null,
): Result<BankExpenseCategory> {
  const existing = id
    ? categories.find((category) => category.id === id)
    : undefined;
  if (id && !existing)
    return err({
      code: 'VALIDATION',
      message: 'La categoria non è più presente nell’archivio.',
    });
  const name = nameInput.trim();
  if (!name) return err({ code: 'VALIDATION', message: 'Inserisci un nome.' });
  if (parentId && existing?.systemRole === 'vat_taxes')
    return err({
      code: 'VALIDATION',
      message: 'La categoria di sistema deve restare una categoria principale.',
    });
  if (parentId && id && categories.some((category) => category.parentId === id))
    return err({
      code: 'VALIDATION',
      message:
        'La categoria contiene sottocategorie e deve restare una categoria principale.',
    });
  if (
    parentId &&
    !categories.some(
      (category) =>
        category.id === parentId &&
        category.id !== id &&
        !category.parentId &&
        category.systemRole !== 'vat_taxes',
    )
  )
    return err({
      code: 'VALIDATION',
      message: 'Scegli una categoria principale esistente.',
    });
  if (
    categories.some(
      (category) =>
        category.id !== id &&
        category.parentId === parentId &&
        category.name.trim().toLocaleLowerCase('it') ===
          name.toLocaleLowerCase('it'),
    )
  )
    return err({
      code: 'VALIDATION',
      message:
        'Esiste già una categoria con questo nome nello stesso livello. Selezionala dall’elenco.',
    });
  const value: BankExpenseCategory = {
    ...(existing ?? meta()),
    name,
    updatedAt: nowIso(),
  };
  if (parentId) value.parentId = parentId;
  else delete value.parentId;
  if (excludedFromCalculations !== undefined)
    value.excludedFromCalculations = excludedFromCalculations;
  if (business !== undefined) value.business = business;
  if (icon) value.icon = icon;
  else if (icon === null) delete value.icon;
  return ok(value);
}

/** A vehicle's principal category, named after it: its own, renamed; else the
 * principal category with that name no other vehicle has; else a new one. */
export function prepareVehicleCategory(
  document: Pick<CashDocument, 'bankExpenseCategories' | 'vehicles'>,
  vehicleId: string,
  nameInput: string,
): Result<BankExpenseCategory> {
  const categories = document.bankExpenseCategories;
  const own = categories.find(
    (category) =>
      category.id ===
      document.vehicles.find((vehicle) => vehicle.id === vehicleId)?.categoryId,
  );
  const name = nameInput.trim();
  if (own)
    return own.name === name
      ? ok(own)
      : prepareBankExpenseCategory(categories, name, undefined, own.id);
  const key = name.toLocaleLowerCase('it');
  const same = categories.find(
    (category) =>
      !category.parentId &&
      !category.systemRole &&
      category.name.trim().toLocaleLowerCase('it') === key,
  );
  if (!same) return prepareBankExpenseCategory(categories, name);
  const holder = document.vehicles.find(
    (vehicle) => vehicle.categoryId === same.id,
  );
  return holder
    ? err({
        code: 'VALIDATION',
        message: `La categoria «${same.name}» è già del veicolo ${holder.name}.`,
        action: 'Dai al veicolo un nome diverso.',
      })
    : ok(same);
}

/** Puts the prepared category in the document and links it to the vehicle, already there. */
export function linkVehicleCategory(
  document: CashDocument,
  vehicleId: string,
  category: BankExpenseCategory,
): void {
  const categories = document.bankExpenseCategories;
  const index = categories.findIndex((item) => item.id === category.id);
  if (index === -1) categories.push(category);
  else categories[index] = category;
  document.vehicles.find((vehicle) => vehicle.id === vehicleId)!.categoryId =
    category.id;
}

export function prepareBankExpense(
  document: CashDocument,
  draft: BankExpenseDraft,
  id?: string,
): Result<BankExpense> {
  const existing = id
    ? document.bankExpenses.find((expense) => expense.id === id)
    : undefined;
  if (id && !existing)
    return err({
      code: 'VALIDATION',
      message: 'La spesa non è più presente nell’archivio.',
    });
  const amount = parseDecimalInput(draft.amount, 2);
  if (!amount.ok || d(amount.value).lte(0))
    return err({
      code: 'VALIDATION',
      message:
        'Inserisci un importo positivo con massimo due decimali, ad esempio 34,90.',
    });
  // The form asks for the size; a new registration is an expense (debit) and
  // an edited movement keeps its direction.
  const credit = existing !== undefined && !isBankDebit(existing);
  const row = bankExpenseRowSchema.safeParse({
    date: draft.date,
    description: normalizeBankDescription(draft.description),
    amount: money(credit ? amount.value : d(amount.value).neg()),
  });
  if (!row.success)
    return err({
      code: 'VALIDATION',
      message: 'Inserisci una data valida e una descrizione non vuota.',
    });
  const categoryIds = [...new Set(draft.categoryIds)];
  if (
    categoryIds.some(
      (categoryId) =>
        !document.bankExpenseCategories.some(
          (category) => category.id === categoryId,
        ),
    )
  )
    return err({
      code: 'VALIDATION',
      message: 'Una delle categorie selezionate non è più disponibile.',
    });
  // Identical movements are legitimate, and the import source stays as it was.
  return ok({
    ...(existing ?? meta()),
    ...row.data,
    categoryIds,
    updatedAt: nowIso(),
  });
}

export function changeBankManualCategories(
  document: CashDocument,
  expenseIds: string[],
  categoryIds: string[],
  action: BankCategoryAction,
): void {
  const targets = new Set(expenseIds);
  const selected = new Set(categoryIds);
  const updatedAt = nowIso();
  for (const expense of document.bankExpenses) {
    if (!targets.has(expense.id)) continue;
    const next =
      action === 'clear'
        ? []
        : action === 'replace'
          ? [...selected]
          : action === 'add'
            ? [...new Set([...expense.categoryIds, ...selected])]
            : expense.categoryIds.filter((id) => !selected.has(id));
    if (
      next.length === expense.categoryIds.length &&
      next.every((id) => expense.categoryIds.includes(id))
    )
      continue;
    expense.categoryIds = next;
    expense.updatedAt = updatedAt;
  }
}

export function deleteBankExpenses(
  document: CashDocument,
  expenseIds: string[],
): void {
  const targets = new Set(expenseIds);
  document.bankExpenses = document.bankExpenses.filter(
    (expense) => !targets.has(expense.id),
  );
}
