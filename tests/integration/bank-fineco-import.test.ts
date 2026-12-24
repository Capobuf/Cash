import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type ExcelJS from 'exceljs';
import { afterEach, describe, expect, it } from 'vitest';
import {
  parseFinecoWorkbook,
  readBankStatement,
} from '../../src/native/bank-expense-import';
import {
  finecoA,
  finecoB,
  finecoWorkbook,
  reloaded,
  type FinecoRow,
} from '../fixtures/bank-statements';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});
async function file(name: string) {
  const dir = await mkdtemp(join(tmpdir(), 'cash-fineco-'));
  dirs.push(dir);
  return join(dir, name);
}
const booked = (
  row: Partial<Record<number, string | number>> = {},
): FinecoRow =>
  Object.assign(
    ['02/02/2025', '02/02/2025', -1, 'NEGOZIO', 'Contabilizzato'],
    row,
  ) as FinecoRow;
const period = 'Periodo Dal: 01/02/2025 Al: 10/02/2025';

describe('importatore Fineco XLSX', () => {
  it('legge il file A sintetico da un vero XLSX: periodo, date operazione, entrate, uscite e non definitivi', async () => {
    const path = await file('movimenti.xlsx');
    await finecoA().xlsx.writeFile(path);
    const result = await readBankStatement(path, 'Fineco');
    expect(result).toEqual({
      ok: true,
      value: {
        bank: 'Fineco',
        fileName: 'movimenti.xlsx',
        period: { from: '2025-02-01', to: '2025-02-10' },
        skipped: { Autorizzato: 1 },
        rows: [
          {
            date: '2025-02-10',
            description: 'NEGOZIO DEMO A',
            amount: '-18.20',
          },
          {
            date: '2025-02-10',
            description: 'NEGOZIO DEMO A',
            amount: '-18.20',
          },
          {
            date: '2025-02-08',
            description: 'TRASFERIMENTO DEMO',
            amount: '-250.00',
          },
          {
            date: '2025-02-05',
            description: 'CLIENTE DEMO',
            amount: '1200.00',
          },
          {
            date: '2025-02-02',
            description: 'NEGOZIO DEMO B',
            amount: '-42.70',
          },
        ],
      },
    });
    const rows = result.ok ? result.value.rows : [];
    const debits = rows.filter((row) => row.amount.startsWith('-'));
    expect(debits).toHaveLength(4);
    expect(
      debits.reduce((sum, row) => sum - Number(row.amount), 0).toFixed(2),
    ).toBe('329.10');
  });

  it('la fixture genera celle data reali, testo "-" e celle vuote', async () => {
    const sheet = (await reloaded(finecoA())).getWorksheet('Movimenti')!;
    expect(sheet.getCell('A14').value).toBe('-');
    expect(sheet.getCell('B14').value).toEqual(
      new Date('2025-02-10T00:00:00Z'),
    );
    expect(sheet.getCell('A15').value).toBeInstanceOf(Date);
    expect(sheet.getCell('C15').value).toBeNull();
    expect(sheet.getCell('D15').value).toBe(-18.2);
  });

  it('legge il file B e la variante con tre righe identiche', async () => {
    const b = parseFinecoWorkbook(await reloaded(finecoB()), 'b.xlsx');
    expect(b).toMatchObject({
      ok: true,
      value: {
        period: { from: '2025-02-08', to: '2025-02-20' },
        skipped: {},
      },
    });
    expect(b.ok && b.value.rows).toHaveLength(5);
    const three = parseFinecoWorkbook(await reloaded(finecoB(3)), 'b.xlsx');
    expect(three.ok && three.value.rows).toHaveLength(6);
  });

  it('trova l’intestazione su qualsiasi riga, accetta una colonna finale vuota e usa la descrizione breve se manca quella completa', async () => {
    const book = finecoWorkbook(period, [booked({ 3: '' })]);
    const sheet = book.getWorksheet('Movimenti')!;
    sheet.spliceRows(4, 2);
    sheet.getRow(11).getCell(8).value = '';
    const result = parseFinecoWorkbook(await reloaded(book), 'x.xlsx');
    expect(result).toMatchObject({
      ok: true,
      value: { rows: [{ description: 'Pagamento carta' }] },
    });
  });

  it('legge anche le date come numeri seriali di Excel e gli importi scritti come testo', async () => {
    const serial = async (days: number, date1904 = false) => {
      const book = finecoWorkbook(period, [booked()]);
      book.properties.date1904 = date1904;
      const sheet = book.getWorksheet('Movimenti')!;
      sheet.getCell('A14').numFmt = 'General';
      sheet.getCell('A14').value = days;
      sheet.getCell('D14').value = '-1.234,56';
      return parseFinecoWorkbook(await reloaded(book), 'x.xlsx');
    };
    // 10/02/2025: serial 45698 in the 1900 calendar, which counts a 29/02/1900
    // that never was; 1462 days less in the 1904 calendar.
    for (const result of [await serial(45698), await serial(44236, true)])
      expect(result).toMatchObject({
        ok: true,
        value: { rows: [{ date: '2025-02-10', amount: '-1234.56' }] },
      });
    expect(await serial(60)).toMatchObject({ ok: false });
  });

  it('senza periodo valido nel preambolo lascia decidere all’utente', async () => {
    for (const text of [
      undefined,
      'Periodo Dal: 31/02/2025 Al: 10/02/2025',
      'Periodo Dal: 10/02/2025 Al: 01/02/2025',
    ]) {
      const result = parseFinecoWorkbook(
        await reloaded(finecoWorkbook(text, [booked()])),
        'x.xlsx',
      );
      expect(result.ok && result.value.period).toBeUndefined();
    }
  });

  it('conta gli stati diversi senza leggerne le date e accetta un file con sole intestazioni', async () => {
    const result = parseFinecoWorkbook(
      await reloaded(
        finecoWorkbook(period, [
          ['-', '10/02/2025', -3, 'X', 'Autorizzato'],
          ['-', '10/02/2025', -3, 'Y', 'Stornato'],
        ]),
      ),
      'x.xlsx',
    );
    expect(result).toMatchObject({
      ok: true,
      value: { rows: [], skipped: { Autorizzato: 1, Stornato: 1 } },
    });
    expect(
      parseFinecoWorkbook(await reloaded(finecoWorkbook(period, [])), 'x.xlsx'),
    ).toMatchObject({ ok: true, value: { rows: [], skipped: {} } });
  });

  it.each([
    ['data operazione "-" su un contabilizzato', 'A15', '-'],
    ['data inesistente', 'A15', '31/02/2025'],
    ['entrata negativa', 'C15', -5],
    ['entrata e uscita insieme', 'C15', 5],
    ['uscita positiva', 'D15', 3],
    ['più di due decimali', 'D15', -1.234],
    ['importo testuale non valido', 'D15', 'abc'],
    ['formula', 'D15', { formula: '1+1', result: 2 }],
    ['descrizioni vuote', 'F15', '  '],
  ] as const)('annulla l’import per %s', async (_case, cell, value) => {
    const book = finecoWorkbook(period, [booked(), booked()]);
    const sheet = book.getWorksheet('Movimenti')!;
    sheet.getCell(cell).value = value as ExcelJS.CellValue;
    if (cell === 'F15') sheet.getCell('E15').value = null;
    expect(parseFinecoWorkbook(book, 'x.xlsx')).toMatchObject({
      ok: false,
      error: {
        code: 'SOURCE_INVALID',
        message: expect.stringContaining('riga 15'),
      },
    });
  });

  it('rifiuta un foglio diverso, intestazioni mancanti o ripetute, file corrotti ed estensioni errate', async () => {
    const renamed = finecoA();
    renamed.getWorksheet('Movimenti')!.name = 'Altro';
    expect(parseFinecoWorkbook(renamed, 'x.xlsx').ok).toBe(false);
    const missing = finecoA();
    missing.getWorksheet('Movimenti')!.getCell('G13').value = 'Status';
    expect(parseFinecoWorkbook(missing, 'x.xlsx')).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining('Intestazione Fineco') },
    });
    const repeated = finecoA();
    repeated.getWorksheet('Movimenti')!.getCell('H13').value = 'Stato';
    expect(parseFinecoWorkbook(repeated, 'x.xlsx').ok).toBe(false);
    const corrupt = await file('rotto.xlsx');
    await writeFile(corrupt, 'invalid');
    expect((await readBankStatement(corrupt, 'Fineco')).ok).toBe(false);
    expect(await readFile(corrupt, 'utf8')).toBe('invalid');
    expect(
      (await readBankStatement(corrupt.replace('.xlsx', '.csv'), 'Fineco')).ok,
    ).toBe(false);
  });
});
