import { mkdtemp, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { afterEach, describe, expect, it } from 'vitest';
import { DatabaseSync, backup } from 'node:sqlite';
import { calculateQuote } from '../../src/domain/calculations';
import {
  createEmptyDocument,
  meta,
  type QuoteItem,
} from '../../src/domain/model';
import {
  createArchive,
  saveArchive,
  openArchive,
  closeAllArchives,
  closeArchive,
} from '../../src/native/persistence';
import { listLocalCopies } from '../../src/native/safety-copies';
import type { Rates } from '../../src/domain/calculations';

// Expenses at face value: these tests are about time and partial data.
const rate = (hourly: string): Rates => ({ hourly, expenseFactor: '1' });

const directories: string[] = [];
afterEach(async () => {
  closeAllArchives();
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true });
});

describe('obiettivi prestazionali MVP', () => {
  it('ricalcola 100 voci in meno di 100 ms', () => {
    const items: QuoteItem[] = Array.from({ length: 100 }, (_, index) => ({
      ...meta(),
      name: `Voce ${index + 1}`,
      chosenPrice: '150.00',
      subItems: [
        {
          ...meta(),
          kind: 'time' as const,
          description: 'Lavoro',
          minutes: 60,
        },
        {
          ...meta(),
          kind: 'expense' as const,
          description: 'Materiale',
          amount: '25.00',
        },
      ],
    }));
    calculateQuote(items, rate('80.00'));
    const started = performance.now();
    for (let run = 0; run < 10; run++) calculateQuote(items, rate('80.00'));
    const elapsed = (performance.now() - started) / 10;
    expect(elapsed).toBeLessThan(100);
  });

  it('valida e salva un archivio di almeno 10 MB in meno di un secondo', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cash-performance-'));
    directories.push(dir);
    const path = join(dir, 'Cash.sqlite');
    const document = createEmptyDocument();
    document.sites.push({
      ...meta(),
      name: `Archivio ${'x'.repeat(10 * 1024 * 1024)}`,
    });
    const created = await createArchive(path, document);
    if (!created.ok) throw new Error(created.error.message);
    expect((await stat(path)).size).toBeGreaterThanOrEqual(10 * 1024 * 1024);
    const started = performance.now();
    const saved = await saveArchive(
      path,
      created.value.document!,
      created.value.token,
    );
    const elapsed = performance.now() - started;
    expect(saved.ok).toBe(true);
    expect(elapsed).toBeLessThan(1000);
  }, 5000);

  it('misura creazione, apertura, modifica minima e backup su 5000 movimenti', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cash-performance-bank-'));
    directories.push(dir);
    const path = join(dir, 'Cash.sqlite');
    const document = createEmptyDocument();
    document.bankExpenses = Array.from({ length: 5000 }, (_, index) => ({
      ...meta(),
      date: '2026-10-01',
      description: `Movimento ${index}`,
      amount: '1234.56',
      categoryIds: [document.bankExpenseCategories[0]!.id],
    }));
    let started = performance.now();
    const created = await createArchive(path, document);
    if (!created.ok) throw new Error(created.error.message);
    const createMs = performance.now() - started;
    closeArchive(path);
    started = performance.now();
    const opened = await openArchive(path);
    if (!opened.ok) throw new Error(opened.error.message);
    const openMs = performance.now() - started;
    const changed = structuredClone(opened.value.document!);
    changed.bankExpenses[2500]!.excludedFromCalculations = true;
    started = performance.now();
    const saved = await saveArchive(path, changed, opened.value.token);
    if (!saved.ok) throw new Error(saved.error.message);
    // The first save of a session also takes the recovery point.
    const firstSaveMs = performance.now() - started;
    changed.bankExpenses[2501]!.excludedFromCalculations = true;
    started = performance.now();
    const resaved = await saveArchive(path, changed, saved.value.token);
    if (!resaved.ok) throw new Error(resaved.error.message);
    const saveMs = performance.now() - started;
    const db = new DatabaseSync(path, { readOnly: true });
    started = performance.now();
    try {
      await backup(db, join(dir, 'measured-backup.sqlite'));
    } finally {
      db.close();
    }
    const backupApiMs = performance.now() - started;
    expect(
      saved.value.document!.bankExpenses[2500]!.excludedFromCalculations,
    ).toBe(true);
    expect(created.value.document!.bankExpenses).toEqual(document.bankExpenses);
    console.log(
      'SQLite performance',
      JSON.stringify({
        records: 5000,
        createMs,
        openMs,
        firstSaveMs,
        saveMs,
        backupApiMs,
        databaseBytes: (await stat(path)).size,
        recoveryPointBytes: (await stat((await listLocalCopies(path))[0]!.path))
          .size,
      }),
    );
  }, 15000);
});
