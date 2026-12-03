import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createEmptyDocument, meta } from '../../src/domain/model';
import {
  createArchive,
  closeAllArchives,
  openArchive,
  saveArchive,
} from '../../src/native/persistence';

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
  it('conserva integralmente FIC e salva categorie e movimenti', async () => {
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
    const path = join(await directory(), 'cash.sqlite');
    const created = await createArchive(path, document);
    if (!created.ok) throw new Error(created.error.message);
    expect(created.value.document).toEqual(document);
    const updated = structuredClone(created.value.document!);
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
    const saved = await saveArchive(path, updated, created.value.token);
    expect(saved.ok).toBe(true);
    expect(await openArchive(path)).toMatchObject({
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
    expect(await saveArchive(path, updated, created.value.token)).toMatchObject(
      { ok: false, error: { code: 'CONFLICT' } },
    );
  });
});
