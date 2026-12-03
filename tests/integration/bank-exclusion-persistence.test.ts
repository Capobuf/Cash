import { mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createEmptyDocument,
  createFiscalPreset2026,
  meta,
} from '../../src/domain/model';
import {
  createArchive,
  closeAllArchives,
  openArchive,
  restoreArchiveCopy,
  saveArchive,
} from '../../src/native/persistence';
import { listLocalCopies } from '../../src/native/safety-copies';
import { isBankExpenseExcluded } from '../../src/domain/bank-expenses';

function fixture() {
  const doc = createEmptyDocument();
  const category = { ...meta(), name: 'Servizi' };
  doc.bankExpenseCategories.push(category);
  doc.profiles = [createFiscalPreset2026()];
  doc.fiscalPaymentOverrides = [{ year: 2026, total: '500.00' }];
  doc.bankExpenses = [
    {
      ...meta(),
      date: '2026-10-04',
      description: 'Rinnovo',
      amount: '-1234.56',
      categoryIds: [category.id],
    },
  ];
  doc.bankExpenseRules = [
    { ...meta(), matchText: 'rinnovo', categoryId: category.id },
  ];
  doc.financialSnapshot = {
    source: 'fatture_in_cloud' as const,
    company: { id: '1', name: 'Studio' },
    acquiredAt: '2026-10-04T00:00:00Z',
    issuedDocuments: [],
    receivedDocuments: [],
  };
  return doc;
}

describe('persistenza delle esclusioni', () => {
  it('crea e riapre l’archivio conservando i dati senza introdurre esclusioni', async () => {
    const document = fixture();
    const path = join(
      await mkdtemp(join(tmpdir(), 'cash-schema11-')),
      'Cash.sqlite',
    );
    const created = await createArchive(path, document);
    if (!created.ok) throw new Error(created.error.message);
    expect(created.value.document).toEqual(document);
    expect(await openArchive(path)).toEqual(created);
    expect(
      created.value.document!.bankExpenses.every(
        (row) =>
          !isBankExpenseExcluded(
            row,
            document.bankExpenseCategories,
            document.bankExpenseRules,
          ),
      ),
    ).toBe(true);
    expect(created.value.document!.bankExpenses[0]).not.toHaveProperty(
      'excludedFromCalculations',
    );
    expect(
      created.value.document!.bankExpenseCategories.every(
        (category) => !Object.hasOwn(category, 'excludedFromCalculations'),
      ),
    ).toBe(true);
  });

  it('conserva flag diretti e categorie in salvataggio, riapertura e ripristino del backup', async () => {
    const doc = fixture();
    doc.bankExpenses[0]!.excludedFromCalculations = true;
    doc.bankExpenseCategories[1]!.excludedFromCalculations = true;
    const path = join(
      await mkdtemp(join(tmpdir(), 'cash-exclusions-')),
      'Cash.sqlite',
    );
    const created = await createArchive(path, doc);
    if (!created.ok) throw new Error(created.error.message);
    const reopened = await openArchive(path);
    expect(reopened).toMatchObject({ ok: true, value: { document: doc } });
    const changed = structuredClone(doc);
    changed.bankExpenses[0]!.excludedFromCalculations = false;
    changed.bankExpenseCategories[1]!.excludedFromCalculations = false;
    const saved = await saveArchive(path, changed, created.value.token);
    if (!saved.ok) throw new Error(saved.error.message);
    expect(await openArchive(path)).toEqual(saved);
    expect(
      saved.value.document!.bankExpenses[0]!.excludedFromCalculations,
    ).toBe(false);
    expect(
      saved.value.document!.bankExpenseCategories[1]!.excludedFromCalculations,
    ).toBe(false);
    // The session recovery point holds the state before the first save.
    const [recoveryPoint] = await listLocalCopies(path);
    const restored = await restoreArchiveCopy(recoveryPoint!.path, path, true);
    if (!restored.ok) throw new Error(restored.error.message);
    expect(
      restored.value.document!.bankExpenses[0]!.excludedFromCalculations,
    ).toBe(true);
    expect(
      restored.value.document!.bankExpenseCategories[1]!
        .excludedFromCalculations,
    ).toBe(true);
    expect(await openArchive(path)).toEqual(restored);
  });
});

afterEach(() => closeAllArchives());
