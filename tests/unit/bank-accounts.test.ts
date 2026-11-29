import { describe, expect, it } from 'vitest';
import {
  bankAccountDeletionError,
  bankAccountLabel,
  mergeCoverage,
  prepareBankAccount,
} from '../../src/domain/bank-accounts';
import {
  createEmptyDocument,
  meta,
  type BankAccount,
  type BankExpense,
} from '../../src/domain/model';
import { cashDocumentSchema } from '../../src/domain/schema';

const expense = (date: string, accountId?: string): BankExpense => ({
  ...meta(),
  date,
  description: `Spesa ${date}`,
  amount: '-10.00',
  categoryIds: [],
  ...(accountId ? { accountId } : {}),
});
function fixture() {
  const document = createEmptyDocument();
  const fineco: BankAccount = { ...meta(), name: 'Fineco', bank: 'Fineco' };
  document.bankAccounts = [fineco];
  return { document, fineco };
}

describe('conti bancari', () => {
  it('un conto per banca, chiamato come la banca, e modifica mantenendo l’id', () => {
    const { document, fineco } = fixture();
    expect(prepareBankAccount(document, undefined).ok).toBe(false);
    expect(prepareBankAccount(document, 'Fineco')).toMatchObject({
      ok: false,
      error: { message: 'Esiste già un conto Fineco.' },
    });
    expect(prepareBankAccount(document, 'Revolut')).toMatchObject({
      ok: true,
      value: { name: 'Revolut', bank: 'Revolut' },
    });
    // A legacy account with a custom name takes the bank's name when edited.
    fineco.name = 'Fineco Business';
    expect(prepareBankAccount(document, 'Fineco', fineco.id)).toMatchObject({
      ok: true,
      value: { id: fineco.id, name: 'Fineco', bank: 'Fineco' },
    });
    expect(bankAccountLabel(fineco)).toBe('Fineco');
    // A legacy account without a bank keeps its old name until one is chosen.
    const legacy = { ...meta(), name: 'Conto vecchio' };
    document.bankAccounts.push(legacy);
    expect(bankAccountLabel(legacy)).toBe('Conto vecchio');
    expect(prepareBankAccount(document, 'Fineco', legacy.id).ok).toBe(false);
    expect(prepareBankAccount(document, 'Revolut', legacy.id).ok).toBe(true);
  });

  it('la banca si sceglie per un conto storico, ma non cambia dopo il primo import', () => {
    const { document, fineco } = fixture();
    delete fineco.bank;
    document.bankExpenses = [expense('2026-11-21', fineco.id)];
    expect(prepareBankAccount(document, 'Revolut', fineco.id).ok).toBe(true);
    fineco.bank = 'Fineco';
    expect(prepareBankAccount(document, 'Revolut', fineco.id)).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining('primo import') },
    });
    document.bankExpenses = [];
    fineco.coverage = [{ from: '2026-11-01', to: '2026-11-02' }];
    expect(prepareBankAccount(document, 'Revolut', fineco.id).ok).toBe(false);
    delete fineco.coverage;
    expect(prepareBankAccount(document, 'Revolut', fineco.id).ok).toBe(true);
  });

  it('unisce periodi sovrapposti e adiacenti, anche fuori ordine e a cavallo di mese', () => {
    expect(
      mergeCoverage(
        [
          { from: '2025-01-01', to: '2025-01-31' },
          { from: '2025-03-01', to: '2025-03-10' },
        ],
        { from: '2025-02-01', to: '2025-02-28' },
      ),
    ).toEqual([{ from: '2025-01-01', to: '2025-03-10' }]);
    expect(
      mergeCoverage([{ from: '2025-02-10', to: '2025-02-20' }], {
        from: '2025-02-12',
        to: '2025-02-15',
      }),
    ).toEqual([{ from: '2025-02-10', to: '2025-02-20' }]);
    expect(
      mergeCoverage([{ from: '2025-02-10', to: '2025-02-20' }], {
        from: '2025-01-01',
        to: '2025-01-05',
      }),
    ).toEqual([
      { from: '2025-01-01', to: '2025-01-05' },
      { from: '2025-02-10', to: '2025-02-20' },
    ]);
  });

  it('lo schema rifiuta periodi invertiti, sovrapposti o non ordinati', () => {
    const { document, fineco } = fixture();
    for (const coverage of [
      [{ from: '2025-02-10', to: '2025-02-01' }],
      [
        { from: '2025-02-01', to: '2025-02-10' },
        { from: '2025-02-05', to: '2025-02-20' },
      ],
      [
        { from: '2025-03-01', to: '2025-03-10' },
        { from: '2025-02-01', to: '2025-02-10' },
      ],
    ]) {
      fineco.coverage = coverage;
      expect(cashDocumentSchema.safeParse(document).success).toBe(false);
    }
    fineco.coverage = [{ from: '2025-02-01', to: '2025-02-10' }];
    fineco.lastImport = { at: new Date().toISOString(), pending: 2 };
    expect(cashDocumentSchema.safeParse(document).success).toBe(true);
  });

  it('impedisce di eliminare un conto con movimenti e rifiuta spese con conto inesistente', () => {
    const { document, fineco } = fixture();
    expect(bankAccountDeletionError(document, fineco.id)).toBeUndefined();
    document.bankExpenses = [expense('2026-11-21', fineco.id)];
    expect(bankAccountDeletionError(document, fineco.id)).toContain(
      '1 movimenti',
    );
    document.bankExpenses[0]!.accountId = meta().id;
    expect(cashDocumentSchema.safeParse(document).success).toBe(false);
  });
});
