import { legacyDocument } from '../fixtures/sqlite-document';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createEmptyDocument, meta } from '../../src/domain/model';
import {
  createArchive,
  importJsonArchive,
  closeAllArchives,
  openArchive,
  saveArchive,
} from '../../src/native/persistence';
import { previewMigration } from '../../src/native/legacy-import';

const dirs: string[] = [];
async function directory() {
  const dir = await mkdtemp(join(tmpdir(), 'cash-bank-'));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  closeAllArchives();
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe('spese bancarie nell’archivio corrente', () => {
  it('migra v5 con backup byte per byte, conserva integralmente FIC e salva categorie e movimenti', async () => {
    const document = createEmptyDocument();
    document.financialSnapshot = {
      source: 'fatture_in_cloud',
      company: { id: '1', name: 'Studio' },
      acquiredAt: new Date().toISOString(),
      issuedDocuments: [
        {
          id: '1',
          type: 'invoice',
          date: '2026-01-01',
          amountGross: '100.00',
          payments: [
            { amount: '100.00', status: 'paid', paidDate: '2026-02-01' },
          ],
        },
      ],
      receivedDocuments: [],
      pendingReceivedDocuments: [],
    };
    const legacy: Record<string, unknown> = { ...legacyDocument(document, 5) };
    delete legacy.bankExpenses;
    delete legacy.bankExpenseCategories;
    delete legacy.bankExpenseRules;
    const path = join(await directory(), 'cash.json');
    const bytes = JSON.stringify(legacy, null, 2);
    await writeFile(path, bytes);
    expect(await openArchive(path)).toMatchObject({
      ok: false,
      error: { code: 'MIGRATION_REQUIRED' },
    });
    expect(await previewMigration(path)).toMatchObject({
      ok: true,
      value: { fromVersion: 5, toVersion: 13, blockers: [] },
    });
    const migrated = await importJsonArchive(path, `${path}.sqlite`);
    if (!migrated.ok) throw new Error(migrated.error.message);
    expect(migrated.value.document).toEqual({
      ...document,
      bankExpenseCategories: migrated.value.document!.bankExpenseCategories,
    });
    expect(migrated.value.document!.bankExpenseCategories).toMatchObject([
      { name: 'Imposte P.IVA', systemRole: 'vat_taxes' },
    ]);
    expect(await readFile(path, 'utf8')).toBe(bytes);
    const updated = structuredClone(migrated.value.document!);
    const category = { ...meta(), name: 'Software' };
    updated.bankExpenseCategories.push(category);
    updated.bankExpenses.push({
      ...meta(),
      date: '2026-01-01',
      description: 'Licenza',
      amount: '-25.00',
      categoryIds: [category.id],
    });
    updated.bankExpenseRules.push({
      ...meta(),
      matchText: 'licenza',
      categoryId: category.id,
    });
    const saved = await saveArchive(
      `${path}.sqlite`,
      updated,
      migrated.value.token,
    );
    expect(saved.ok).toBe(true);
    expect(await openArchive(`${path}.sqlite`)).toMatchObject({
      ok: true,
      value: {
        document: {
          bankExpenses: updated.bankExpenses,
          bankExpenseCategories: updated.bankExpenseCategories,
          bankExpenseRules: updated.bankExpenseRules,
          financialSnapshot: document.financialSnapshot,
          revision: 2,
        },
      },
    });
    expect(
      await saveArchive(`${path}.sqlite`, updated, migrated.value.token),
    ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
  });

  it('gli archivi con schema futuro restano in sola lettura', async () => {
    const path = join(await directory(), 'future.json');
    await writeFile(
      path,
      JSON.stringify({ ...createEmptyDocument(), schemaVersion: 99 }),
    );
    expect(await importJsonArchive(path, `${path}.sqlite`)).toMatchObject({
      ok: false,
      error: { code: 'SCHEMA_NEWER' },
    });
    expect(
      (
        await createArchive(
          join(await directory(), 'empty.sqlite'),
          createEmptyDocument(),
        )
      ).ok,
    ).toBe(true);
  });

  it('apre lo schema corrente con raccolte bancarie assenti senza riscriverlo e le salva con backup dei byte originali', async () => {
    const document = createEmptyDocument();
    document.bankExpenseCategories.push({ ...meta(), name: 'Esistente' });
    const legacy: Record<string, unknown> = { ...document };
    delete legacy.bankExpenses;
    delete legacy.bankExpenseRules;
    const path = join(await directory(), 'partial-v6.json');
    const bytes = JSON.stringify(legacy, null, 2);
    await writeFile(path, bytes);
    const opened = await importJsonArchive(path, `${path}.sqlite`);
    if (!opened.ok) throw new Error(opened.error.message);
    expect(opened.value.document).toEqual(document);
    expect(await readFile(path, 'utf8')).toBe(bytes);
    const saved = await saveArchive(
      `${path}.sqlite`,
      opened.value.document!,
      opened.value.token,
    );
    expect(saved.ok).toBe(true);
    expect(await readFile(path, 'utf8')).toBe(bytes);
    expect(await openArchive(`${path}.sqlite`)).toMatchObject({
      ok: true,
      value: {
        document: {
          bankExpenses: [],
          bankExpenseRules: [],
          bankExpenseCategories: document.bankExpenseCategories,
        },
      },
    });
  });

  it('conserva categorie singole legacy come manuali e persiste solo il modello canonico', async () => {
    const document = createEmptyDocument();
    const category = { ...meta(), name: 'Software' };
    document.bankExpenseCategories.push(category);
    const rows = [
      {
        ...meta(),
        date: '2026-01-01',
        description: 'Con categoria',
        amount: '-10.00',
        categoryId: category.id,
      },
      {
        ...meta(),
        date: '2026-01-02',
        description: 'Senza categoria',
        amount: '-20.00',
      },
    ];
    const path = join(await directory(), 'legacy-categories.json');
    await writeFile(
      path,
      JSON.stringify({
        ...document,
        bankExpenses: rows,
        bankExpenseRules: undefined,
      }),
    );
    const opened = await importJsonArchive(path, `${path}.sqlite`);
    if (!opened.ok) throw new Error(opened.error.message);
    expect(
      opened.value.document?.bankExpenses.map((row) => row.categoryIds),
    ).toEqual([[category.id], []]);
    expect(opened.value.document?.bankExpenses[0]).not.toHaveProperty(
      'categoryId',
    );
    expect(
      (
        await saveArchive(
          `${path}.sqlite`,
          opened.value.document!,
          opened.value.token,
        )
      ).ok,
    ).toBe(true);
    const persistedResult = await openArchive(`${path}.sqlite`);
    if (!persistedResult.ok) throw new Error(persistedResult.error.message);
    const persisted = persistedResult.value.document!;
    expect(persisted.bankExpenses[0]).toEqual({
      ...rows[0],
      categoryId: undefined,
      categoryIds: [category.id],
    });
    expect(persisted.bankExpenseRules).toEqual([]);
  });
});
