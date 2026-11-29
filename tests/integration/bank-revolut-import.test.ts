import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  parseRevolutCsv,
  readBankStatement,
  revolutPeriodFromName,
} from '../../src/native/bank-expense-import';
import {
  revolutA,
  revolutAName,
  revolutB,
  revolutBName,
  revolutHeader,
} from '../fixtures/bank-statements';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});
const row = (fields: Partial<Record<number, string>> = {}) =>
  Object.assign(
    [
      'Pagamento',
      'Attuale',
      '2025-02-03 10:00:00',
      '2025-02-03 10:00:59',
      'NEGOZIO',
      '-1.00',
      '0',
      'EUR',
      'COMPLETATO',
      '9.00',
    ],
    fields,
  ).join(',');
const csv = (...rows: string[]) => [revolutHeader, ...rows].join('\n');

describe('importatore Revolut CSV', () => {
  it('legge il file A: orari troncati al minuto, netto Importo − Costo, virgolette e periodo dal nome', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cash-revolut-'));
    dirs.push(dir);
    const path = join(dir, revolutAName);
    await writeFile(path, revolutA);
    const result = await readBankStatement(path, 'Revolut');
    expect(result).toEqual({
      ok: true,
      value: {
        bank: 'Revolut',
        fileName: revolutAName,
        period: { from: '2025-02-01', to: '2025-02-10' },
        skipped: {},
        rows: [
          {
            date: '2025-02-01',
            time: '09:15',
            description: 'NEGOZIO DEMO A',
            amount: '-8.50',
          },
          {
            date: '2025-02-08',
            time: '12:21',
            description: 'TRASFERIMENTO DEMO',
            amount: '250.00',
          },
          {
            date: '2025-02-09',
            time: '08:35',
            description: 'NEGOZIO DEMO, CAFFE',
            amount: '-15.75',
          },
          {
            date: '2025-02-10',
            time: '11:00',
            description: 'NEGOZIO DEMO B',
            amount: '-10.00',
          },
        ],
      },
    });
    const debits = result.ok
      ? result.value.rows.filter((r) => r.amount.startsWith('-'))
      : [];
    expect(debits).toHaveLength(3);
    expect(
      debits.reduce((sum, r) => sum - Number(r.amount), 0).toFixed(2),
    ).toBe('34.25');
  });

  it('legge il file B con la commissione non zero e il periodo che termina dopo l’ultimo movimento', async () => {
    const result = await parseRevolutCsv(revolutB, revolutBName);
    expect(result).toMatchObject({
      ok: true,
      value: { period: { from: '2025-02-08', to: '2025-02-20' } },
    });
    expect(result.ok && result.value.rows.at(-1)).toEqual({
      date: '2025-02-15',
      time: '15:30',
      description: 'NEGOZIO DEMO C',
      amount: '-7.00',
    });
  });

  it('accetta BOM e CRLF e legge lo stesso contenuto', async () => {
    const plain = await parseRevolutCsv(revolutA, revolutAName);
    const windows = await parseRevolutCsv(
      `${String.fromCharCode(0xfeff)}${revolutA.replaceAll('\n', '\r\n')}`,
      revolutAName,
    );
    expect(windows).toEqual(plain);
  });

  it('salta e conta gli stati non COMPLETATO prima di validarli, e i netti nulli', async () => {
    const result = await parseRevolutCsv(
      csv(
        row(),
        row({ 8: 'IN SOSPESO', 3: '', 9: '' }),
        row({ 8: 'ANNULLATO', 7: 'USD' }),
        row({ 8: 'ANNULLATO' }),
        row({ 5: '0.00' }),
      ),
      'estratto.csv',
    );
    expect(result).toMatchObject({
      ok: true,
      value: { skipped: { 'IN SOSPESO': 1, ANNULLATO: 2 } },
    });
    expect(result.ok && result.value.rows).toHaveLength(1);
    // A file name without dates proposes no period.
    expect(result.ok && result.value.period).toBeUndefined();
  });

  it('accetta un file con sole intestazioni', async () => {
    expect(await parseRevolutCsv(csv(), revolutAName)).toMatchObject({
      ok: true,
      value: { rows: [], period: { from: '2025-02-01' } },
    });
  });

  it.each([
    ['valuta non supportata', { 7: 'USD' }, 'Valuta non supportata: USD'],
    ['data non valida', { 3: '2025-02-30 10:00:00' }, 'Data inesistente'],
    ['ora non valida', { 3: '2025-02-03 24:00:00' }, 'completamento'],
    ['importo con virgola decimale', { 5: '"-1,00"' }, 'Importo'],
    ['tre decimali', { 5: '-1.001' }, 'Importo'],
    ['commissione negativa', { 6: '-0.50' }, 'commissione'],
    ['descrizione vuota', { 4: '' }, 'Descrizione'],
  ] as const)('annulla l’import per %s', async (_case, fields, detail) => {
    expect(
      await parseRevolutCsv(csv(row(), row(fields)), revolutAName),
    ).toMatchObject({
      ok: false,
      error: {
        code: 'SOURCE_INVALID',
        message: expect.stringContaining('riga 3'),
        details: [expect.stringContaining(detail)],
      },
    });
  });

  it('rifiuta intestazioni diverse o riordinate, righe corte e virgolette non chiuse', async () => {
    for (const text of [
      csv(row()).replace('State', 'Stato'),
      `${revolutHeader.split(',').reverse().join(',')}\n${row()}`,
      csv(row(), 'Pagamento,Attuale'),
      csv(row(), '"aperta,senza chiusura'),
    ])
      expect((await parseRevolutCsv(text, revolutAName)).ok).toBe(false);
  });

  it('propone il periodo solo da un nome Revolut con date valide', () => {
    expect(revolutPeriodFromName(revolutBName)).toEqual({
      from: '2025-02-08',
      to: '2025-02-20',
    });
    expect(
      revolutPeriodFromName(
        'account-statement_2025-02-31_2025-03-01_it-it_x.csv',
      ),
    ).toBeUndefined();
    expect(
      revolutPeriodFromName(
        'account-statement_2025-03-01_2025-02-01_it-it_x.csv',
      ),
    ).toBeUndefined();
  });
});
