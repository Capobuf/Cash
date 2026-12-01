import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createEmptyDocument,
  err,
  meta,
  ok,
  type BankStatement,
  type CashDocument,
  type Result,
} from '../../src/domain/model';
import type { ArchiveSession } from '../../src/shared/archive';
import { AppState } from '../../src/renderer/state';
import { toast } from '../../src/renderer/components/ui/toast';
import {
  changeBankManualCategories,
  deleteBankExpenses,
} from '../../src/domain/bank-expense-editing';

const session = (
  document: CashDocument,
  path = 'C:\\cash.sqlite',
): ArchiveSession => ({
  path,
  document,
  readOnly: false,
  token: {
    documentId: document.documentId,
    revision: document.revision,
  },
});
const period = { from: '2026-09-01', to: '2026-09-30' };
const statement: BankStatement = {
  bank: 'Fineco',
  fileName: 'movimenti.xlsx',
  rows: [
    {
      date: '2026-09-30',
      legacyDate: '2026-09-29',
      description: 'Servizio',
      amount: '-10.00',
    },
  ],
  period,
  skipped: { Autorizzato: 2 },
};
const account = { ...meta(), name: 'Fineco', bank: 'Fineco' as const };
const withAccount = () => {
  const document = createEmptyDocument();
  document.bankAccounts.push(structuredClone(account));
  return document;
};
function setup() {
  const importFile = vi.fn<(bank: unknown) => Promise<Result<BankStatement>>>(
    async () => ok(structuredClone(statement)),
  );
  const save = vi.fn(async (_path: string, document: CashDocument) =>
    ok(session({ ...document, revision: document.revision + 1 })),
  );
  vi.stubGlobal('window', {
    cash: {
      bankExpenses: { importFile },
      archive: { save },
      setDirty: vi.fn(),
    },
    setTimeout,
    clearTimeout,
  });
  const state = new AppState();
  state.acceptNativeSession(session(withAccount()));
  const importAndConfirm = async (covered = period) => {
    await state.importBankExpenses(account.id);
    return state.confirmBankImport(
      state.bankImportPreview?.plan.review.map(() => 'skip') ?? [],
      covered,
    );
  };
  return { state, importFile, save, importAndConfirm };
}
const deferredStatement = (
  importFile: ReturnType<typeof setup>['importFile'],
) => {
  let complete!: (value: Result<BankStatement>) => void;
  importFile.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  return (value: Result<BankStatement> = ok(structuredClone(statement))) =>
    complete(value);
};

describe('import con riepilogo e autosalvataggio dei movimenti', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('autosalva operazioni di massa in un solo passaggio e respinge mutazioni invalide o in sola lettura', async () => {
    const { state, save, importAndConfirm } = setup();
    await importAndConfirm();
    await vi.runAllTimersAsync();
    const category = { ...meta(), name: 'Software' };
    state.mutate((document) => {
      document.bankExpenseCategories.push(category);
      document.bankExpenses.push({
        ...meta(),
        date: '2026-01-01',
        description: 'Altra',
        amount: '-5.00',
        categoryIds: [],
      });
    });
    await vi.runAllTimersAsync();
    save.mockClear();
    const ids = state.document!.bankExpenses.map((expense) => expense.id);
    expect(
      state.mutate((document) =>
        changeBankManualCategories(document, ids, [category.id], 'add'),
      ),
    ).toBe(true);
    await vi.runAllTimersAsync();
    expect(save).toHaveBeenCalledTimes(1);
    const before = structuredClone(state.document);
    expect(
      state.mutate((document) =>
        changeBankManualCategories(document, ids, [meta().id], 'replace'),
      ),
    ).toBe(false);
    expect(state.document).toEqual(before);
    state.session!.readOnly = true;
    expect(state.mutate((document) => deleteBankExpenses(document, ids))).toBe(
      false,
    );
    state.session!.readOnly = false;
    state.status = 'Conflitto esterno';
    expect(state.mutate((document) => deleteBankExpenses(document, ids))).toBe(
      false,
    );
    expect(state.document).toEqual(before);
    state.status = 'Salvato';
    save.mockClear();
    expect(state.mutate((document) => deleteBankExpenses(document, ids))).toBe(
      true,
    );
    await vi.runAllTimersAsync();
    expect(save).toHaveBeenCalledTimes(1);
    expect(state.document!.bankExpenses).toEqual([]);
  });

  it('la lettura del file prepara il riepilogo senza mutare; la conferma applica movimenti e copertura in una sola mutazione', async () => {
    const { state, save, importFile } = setup();
    const mutate = vi.spyOn(state, 'mutate');
    const add = vi.spyOn(toast, 'add');
    await state.importBankExpenses(account.id);
    expect(importFile).toHaveBeenCalledWith('Fineco');
    expect(mutate).not.toHaveBeenCalled();
    expect(state.bankImportPreview?.plan.added).toHaveLength(1);
    expect(await state.confirmBankImport([], period)).toBe(true);
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(state.bankImportPreview).toBeNull();
    expect(state.bankExpenseImportSummary).toEqual({
      status: 'saved',
      accountName: 'Fineco',
      added: 1,
      addedIds: [state.document!.bankExpenses[0]!.id],
      linked: 0,
      present: 0,
      unresolved: 0,
      skipped: { Autorizzato: 2 },
      covered: period,
    });
    expect(add).toHaveBeenCalledExactlyOnceWith({
      type: 'success',
      title: 'Importazione completata · Fineco',
      description: '1 movimenti importati · 0 già presenti · 2 non definitivi.',
    });
    await vi.runAllTimersAsync();
    expect(save).toHaveBeenCalledTimes(1);
    const saved = save.mock.calls[0]![1];
    expect(saved.bankExpenses).toHaveLength(1);
    expect(saved.bankAccounts[0]).toMatchObject({
      coverage: [period],
      lastImport: { pending: 2 },
    });
    expect(state.status).toBe('Salvato');
  });

  it('il reimport conserva movimenti e categorie e non aggiunge nulla', async () => {
    const { state, importAndConfirm } = setup();
    await importAndConfirm();
    state.mutate((document) => {
      const category = { ...meta(), name: 'Software' };
      document.bankExpenseCategories.push(category);
      document.bankExpenses[0]!.categoryIds = [category.id];
      document.bankExpenses[0]!.description = 'Personalizzata';
    });
    await vi.runAllTimersAsync();
    const before = structuredClone(state.document!.bankExpenses);
    expect(await importAndConfirm()).toBe(true);
    expect(state.bankExpenseImportSummary).toMatchObject({
      added: 0,
      present: 1,
    });
    expect(state.document!.bankExpenses).toEqual(before);
  });

  it('annullare il riepilogo non cambia nulla', async () => {
    const { state, save } = setup();
    const before = structuredClone(state.document);
    const add = vi.spyOn(toast, 'add');
    await state.importBankExpenses(account.id);
    state.cancelBankImport();
    expect(add).toHaveBeenCalledExactlyOnceWith({
      type: 'info',
      title: 'Importazione annullata · Fineco',
      description: 'Nessun movimento importato.',
    });
    expect(state.bankExpenseImportSummary).toEqual({
      status: 'cancelled',
      accountName: 'Fineco',
    });
    expect(await state.confirmBankImport([], period)).toBe(false);
    await vi.runAllTimersAsync();
    expect(state.document).toEqual(before);
    expect(save).not.toHaveBeenCalled();
  });

  it.each(['CANCELLED', 'SOURCE_INVALID'] as const)(
    'per %s non prepara riepiloghi né muta copertura',
    async (code) => {
      const { state, importFile, save } = setup();
      const before = structuredClone(state.document);
      importFile.mockResolvedValueOnce(err({ code, message: 'Errore file' }));
      await state.importBankExpenses(account.id);
      await vi.runAllTimersAsync();
      expect(state.bankImportPreview).toBeNull();
      expect(state.document).toEqual(before);
      expect(save).not.toHaveBeenCalled();
      expect(state.error?.code).toBe(code === 'CANCELLED' ? undefined : code);
    },
  );

  it('valida tutte le righe ricevute e la banca del file prima del riepilogo', async () => {
    const { state, importFile } = setup();
    importFile.mockResolvedValueOnce(
      ok({
        ...statement,
        rows: [
          ...statement.rows,
          { date: '2026-02-30', description: 'Errore', amount: '-1.00' },
        ],
      }),
    );
    await state.importBankExpenses(account.id);
    expect(state.bankImportPreview).toBeNull();
    expect(state.error?.code).toBe('VALIDATION');
    importFile.mockResolvedValueOnce(ok({ ...statement, bank: 'Revolut' }));
    await state.importBankExpenses(account.id);
    expect(state.bankImportPreview).toBeNull();
    expect(state.error?.message).toContain('Fineco');
  });

  it('un periodo non valido alla conferma non muta nulla', async () => {
    const { state } = setup();
    const before = structuredClone(state.document);
    await state.importBankExpenses(account.id);
    expect(
      await state.confirmBankImport([], {
        from: '2026-09-30',
        to: '2026-09-01',
      }),
    ).toBe(false);
    expect(state.error?.code).toBe('VALIDATION');
    expect(state.document).toEqual(before);
  });

  it('blocca import concorrenti e scarta il file dopo un cambio archivio durante il dialog', async () => {
    const { state, importFile } = setup();
    const complete = deferredStatement(importFile);
    const pending = state.importBankExpenses(account.id);
    await state.importBankExpenses(account.id);
    expect(importFile).toHaveBeenCalledTimes(1);
    state.acceptNativeSession(session(withAccount(), 'C:\\altro.sqlite'));
    complete();
    await pending;
    expect(state.bankImportPreview).toBeNull();
    expect(state.error?.code).toBe('CONFLICT');
  });

  it('perdita di contesto tra riepilogo e conferma: nessuna mutazione', async () => {
    const { state, save } = setup();
    await state.importBankExpenses(account.id);
    const preview = state.bankImportPreview!;
    const other = withAccount();
    state.acceptNativeSession(session(other, 'C:\\altro.sqlite'));
    expect(state.bankImportPreview).toBeNull();
    // Even a stale summary kept by the UI cannot write into another archive.
    state.bankImportPreview = preview;
    expect(await state.confirmBankImport([], period)).toBe(false);
    expect(state.error?.code).toBe('CONFLICT');
    expect(state.document).toEqual(other);
    await vi.runAllTimersAsync();
    expect(save).not.toHaveBeenCalled();
  });

  it('se i movimenti cambiano durante il riepilogo, il piano è invalidato', async () => {
    const { state } = setup();
    await state.importBankExpenses(account.id);
    state.mutate((document) => {
      document.bankExpenses.push({
        ...meta(),
        date: '2026-09-29',
        description: 'Servizio',
        amount: '-10.00',
        categoryIds: [],
        accountId: account.id,
      });
    });
    const before = structuredClone(state.document);
    expect(await state.confirmBankImport([], period)).toBe(false);
    expect(state.error?.code).toBe('CONFLICT');
    expect(state.document).toEqual(before);
  });

  it('salvataggio fallito: movimenti e copertura restano insieme, non salvati', async () => {
    const { state, save } = setup();
    save.mockResolvedValueOnce(
      err({ code: 'IO', source: 'archive', message: 'Disco pieno' }),
    );
    const add = vi.spyOn(toast, 'add');
    await state.importBankExpenses(account.id);
    // No success is reported for an import that never reached the disk.
    expect(await state.confirmBankImport([], period)).toBe(false);
    expect(state.bankExpenseImportSummary?.status).toBe('unsaved');
    expect(add).toHaveBeenCalledExactlyOnceWith({
      type: 'error',
      title: 'Importazione non salvata · Fineco',
      description:
        '1 movimenti importati · 0 già presenti · 2 non definitivi. Risolvi l’errore di salvataggio prima di chiudere l’archivio.',
    });
    await vi.runAllTimersAsync();
    expect(state.status).toBe('Errore di salvataggio');
    expect(state.document!.bankExpenses).toHaveLength(1);
    expect(state.document!.bankAccounts[0]!.coverage).toEqual([period]);
    // Both went to disk in the same save attempt, never one without the other.
    expect(save).toHaveBeenCalledTimes(1);
    const attempted = save.mock.calls[0]![1];
    expect(attempted.bankExpenses).toHaveLength(1);
    expect(attempted.bankAccounts[0]!.coverage).toEqual([period]);
  });

  it('un cambio archivio durante il salvataggio non mostra alcun esito', async () => {
    const { state, save } = setup();
    let finish!: () => void;
    save.mockImplementationOnce(
      (_path, document) =>
        new Promise((resolve) => {
          finish = () =>
            resolve(
              ok(session({ ...document, revision: document.revision + 1 })),
            );
        }),
    );
    await state.importBankExpenses(account.id);
    const confirming = state.confirmBankImport([], period);
    await vi.waitFor(() => expect(save).toHaveBeenCalled());
    state.acceptNativeSession(session(withAccount(), 'C:\\altro.sqlite'));
    const add = vi.spyOn(toast, 'add');
    finish();
    expect(await confirming).toBe(false);
    expect(state.bankExpenseImportSummary).toBeNull();
    expect(add).not.toHaveBeenCalled();
  });

  it('non importa in sola lettura, durante un conflitto o da un conto senza banca', async () => {
    const { state, importFile } = setup();
    state.session!.readOnly = true;
    await state.importBankExpenses(account.id);
    state.session!.readOnly = false;
    state.status = 'Conflitto esterno';
    await state.importBankExpenses(account.id);
    state.status = 'Salvato';
    expect(importFile).not.toHaveBeenCalled();
    const complete = deferredStatement(importFile);
    const pending = state.importBankExpenses(account.id);
    state.status = 'Conflitto esterno';
    complete();
    await pending;
    expect(state.bankImportPreview).toBeNull();
    state.status = 'Salvato';
    importFile.mockClear();
    state.mutate((document) => {
      delete document.bankAccounts[0]!.bank;
    });
    await state.importBankExpenses(account.id);
    await state.importBankExpenses(meta().id);
    expect(importFile).not.toHaveBeenCalled();
    expect(state.error?.code).toBe('VALIDATION');
  });

  it('confronta con l’archivio corrente senza perdere modifiche fatte durante il dialog', async () => {
    const { state, importFile } = setup();
    const complete = deferredStatement(importFile);
    const pending = state.importBankExpenses(account.id);
    state.mutate((document) => {
      document.bankExpenseCategories.push({
        ...meta(),
        name: 'Durante import',
      });
    });
    await vi.runAllTimersAsync();
    complete();
    await pending;
    expect(await state.confirmBankImport([], period)).toBe(true);
    expect(
      state.document?.bankExpenseCategories.some(
        (category) => category.name === 'Durante import',
      ),
    ).toBe(true);
    expect(state.document?.bankExpenses).toHaveLength(1);
  });
});
