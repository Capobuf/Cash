import { mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createEmptyDocument,
  createFiscalPreset2026,
} from '../../src/domain/model';
import { cashDocumentSchema, parseDocument } from '../../src/domain/schema';
import {
  createArchive,
  closeAllArchives,
  openArchive,
  saveArchive,
} from '../../src/native/persistence';

describe('dati fiscali nello schema corrente', () => {
  it('conserva correzioni annuali e zero dopo salvataggio e riapertura', async () => {
    const document = createEmptyDocument();
    document.profiles = [createFiscalPreset2026()];
    const path = join(
      await mkdtemp(join(tmpdir(), 'cash-schema10-')),
      'Cash.sqlite',
    );
    const created = await createArchive(path, document);
    if (!created.ok) throw new Error(created.error.message);
    expect(created.value.document).toEqual(document);
    document.fiscalPaymentOverrides = [
      { year: 2026, total: '12582.66' },
      { year: 2027, total: '0.00' },
    ];
    const saved = await saveArchive(path, document, created.value.token);
    if (!saved.ok) throw new Error(saved.error.message);
    expect(await openArchive(path)).toMatchObject({
      ok: true,
      value: {
        document: { fiscalPaymentOverrides: document.fiscalPaymentOverrides },
      },
    });
  });

  it('rifiuta correzioni negative, anni duplicati e importi malformati', () => {
    const document = createEmptyDocument();
    for (const entries of [
      [{ year: 2026, total: '-1.00' }],
      [{ year: 2026, total: 'NaN' }],
      [{ year: 2026, total: '1.001' }],
      [
        { year: 2026, total: '0.00' },
        { year: 2026, total: '1.00' },
      ],
    ])
      expect(
        cashDocumentSchema.safeParse({
          ...document,
          fiscalPaymentOverrides: entries,
        }).success,
      ).toBe(false);
  });

  it('crea e valida documenti correnti senza il contenitore abbandonato', () => {
    const document = createEmptyDocument();
    expect(document.schemaVersion).toBe(15);
    expect(document).not.toHaveProperty('financialProvisions');
    expect(
      parseDocument({
        ...document,
        financialProvisions: [
          {
            year: 2026,
            bankBalance: { amount: '12345.67', date: '2026-10-01' },
          },
        ],
      }),
    ).toEqual(document);
  });
});

afterEach(() => closeAllArchives());
