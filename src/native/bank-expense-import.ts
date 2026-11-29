import ExcelJS from 'exceljs';
import Decimal from 'decimal.js';
import { basename, extname } from 'node:path';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { normalizeBankDescription } from '../domain/bank-expenses';
import { bankExpenseRowSchema } from '../domain/schema';
import {
  err,
  ok,
  type BankName,
  type BankStatement,
  type BankStatementRow,
  type DateRange,
  type Result,
} from '../domain/model';

const finecoHeaders = [
  'Data_Operazione',
  'Data_Valuta',
  'Entrate',
  'Uscite',
  'Descrizione',
  'Descrizione_Completa',
  'Stato',
] as const;
const revolutHeaders = [
  'Tipo',
  'Prodotto',
  'Data di inizio',
  'Data di completamento',
  'Descrizione',
  'Importo',
  'Costo',
  'Valuta',
  'State',
  'Saldo',
] as const;

const blank = (value: unknown) =>
  value === null ||
  value === undefined ||
  (typeof value === 'string' && value.trim() === '');

function cellValue(value: ExcelJS.CellValue): unknown {
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    if ('richText' in value)
      return value.richText.map((part) => part.text).join('');
    if ('hyperlink' in value) return value.text;
    // Do not trust cached formula results or evaluate workbook formulas.
    throw new Error('Cella con formula o valore non supportato.');
  }
  return value;
}

/** A real calendar day as YYYY-MM-DD, or an error. */
function isoDate(year: number, month: number, day: number): string {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  )
    throw new Error('Data inesistente.');
  return date.toISOString().slice(0, 10);
}
const italianDate = (text: string) => {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text.trim());
  if (!match) throw new Error('Data non valida.');
  return isoDate(Number(match[3]), Number(match[2]), Number(match[1]));
};

// Fineco dates are day-only Excel cells; any time part is not structured data.
function excelDay(value: unknown, date1904: boolean, column: string): string {
  try {
    if (value instanceof Date) {
      if (!Number.isFinite(value.getTime())) throw new Error();
      return value.toISOString().slice(0, 10);
    }
    if (typeof value === 'number') {
      const days = Math.floor(value);
      // Excel's 1900 calendar has a fictitious 29/02/1900 (serial 60).
      if (!Number.isFinite(value) || days < 1 || (!date1904 && days === 60))
        throw new Error();
      const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 31);
      const offset = !date1904 && days > 60 ? days - 1 : days;
      return new Date(epoch + offset * 86400000).toISOString().slice(0, 10);
    }
    if (typeof value === 'string') return italianDate(value);
  } catch {
    // Reported below with the column name.
  }
  throw new Error(`${column}: data non valida.`);
}

function finecoAmount(value: unknown, column: string): Decimal {
  let text: string | undefined;
  if (typeof value === 'number' && Number.isFinite(value)) text = String(value);
  else if (
    typeof value === 'string' &&
    /^[+-]?(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(value.trim())
  )
    text = value.trim().replace(/\./g, '').replace(',', '.');
  const amount = text === undefined ? undefined : new Decimal(text);
  if (!amount?.isFinite() || amount.decimalPlaces() > 2)
    throw new Error(`${column}: importo non valido (massimo due decimali).`);
  return amount;
}

function revolutAmount(value: unknown, column: string): Decimal {
  if (typeof value !== 'string' || !/^[+-]?\d+(?:\.\d{1,2})?$/.test(value))
    throw new Error(`${column}: importo non valido (massimo due decimali).`);
  return new Decimal(value);
}

function statementRow(fields: {
  date: string;
  time?: string;
  description: unknown;
  amount: Decimal;
  legacyDate?: string;
}): BankStatementRow {
  if (typeof fields.description !== 'string' || blank(fields.description))
    throw new Error('Descrizione assente.');
  const row = {
    date: fields.date,
    description: normalizeBankDescription(fields.description),
    amount: fields.amount.toFixed(2),
    ...(fields.time ? { time: fields.time } : {}),
  };
  const parsed = bankExpenseRowSchema.safeParse(row);
  if (!parsed.success)
    throw new Error(
      parsed.error.issues
        .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
        .join('; '),
    );
  return fields.legacyDate
    ? { ...parsed.data, legacyDate: fields.legacyDate }
    : parsed.data;
}

const invalid = (message: string, details?: string[]) =>
  err({
    code: 'SOURCE_INVALID',
    message,
    action:
      'Controlla di aver scelto l’esportazione originale della banca. Nessun movimento è stato importato.',
    ...(details ? { details } : {}),
  });
const rowError = (index: number, cause: unknown) =>
  invalid(`Importazione annullata: riga ${index} non valida.`, [
    cause instanceof Error ? cause.message : String(cause),
  ]);

const count = (skipped: Record<string, number>, state: string) => {
  const key = state || '(stato vuoto)';
  skipped[key] = (skipped[key] ?? 0) + 1;
};

export function parseFinecoWorkbook(
  workbook: ExcelJS.Workbook,
  fileName: string,
): Result<BankStatement> {
  const sheet = workbook.getWorksheet('Movimenti');
  if (!sheet) return invalid('Foglio Movimenti non trovato nel file Fineco.');
  const date1904 = Boolean(workbook.properties.date1904);
  let header: ExcelJS.Row | undefined;
  let period: DateRange | undefined;
  sheet.eachRow((row) => {
    if (header) return;
    const labels: string[] = [];
    row.eachCell((cell) => void labels.push(cell.text.trim()));
    if (finecoHeaders.every((label) => labels.includes(label))) {
      header = row;
      return;
    }
    const declared = labels
      .map((text) =>
        /^Periodo Dal: (\d{2}\/\d{2}\/\d{4}) Al: (\d{2}\/\d{2}\/\d{4})$/.exec(
          text,
        ),
      )
      .find(Boolean);
    if (declared)
      try {
        const range = {
          from: italianDate(declared[1]!),
          to: italianDate(declared[2]!),
        };
        // An inconsistent period is left for the user to state.
        period = range.from <= range.to ? range : undefined;
      } catch {
        period = undefined;
      }
  });
  if (!header)
    return invalid('Intestazione Fineco non trovata nel foglio Movimenti.', [
      `Colonne richieste: ${finecoHeaders.join(', ')}.`,
    ]);
  const columns = new Map<string, number>();
  const repeated = new Set<string>();
  header.eachCell((cell, column) => {
    const label = cell.text.trim();
    if (columns.has(label)) repeated.add(label);
    else columns.set(label, column);
  });
  const ambiguous = finecoHeaders.filter((label) => repeated.has(label));
  if (ambiguous.length)
    return invalid('Intestazione Fineco con colonne ripetute.', [
      `Colonne ripetute: ${ambiguous.join(', ')}.`,
    ]);
  const statement: BankStatement = {
    bank: 'Fineco',
    fileName,
    rows: [],
    ...(period ? { period } : {}),
    skipped: {},
  };
  for (let index = header.number + 1; index <= sheet.rowCount; index++) {
    const row = sheet.getRow(index);
    try {
      const value = (column: (typeof finecoHeaders)[number]) =>
        cellValue(row.getCell(columns.get(column)!).value);
      if (finecoHeaders.every((column) => blank(value(column)))) continue;
      const state = value('Stato');
      const status = typeof state === 'string' ? state.trim() : '';
      // Pending rows have "-" as their operation date: skip before reading it.
      if (status !== 'Contabilizzato') {
        count(statement.skipped, status);
        continue;
      }
      const income = value('Entrate');
      const outflow = value('Uscite');
      if (blank(income) === blank(outflow))
        throw new Error('Serve un importo in Entrate oppure in Uscite.');
      const amount = blank(income)
        ? finecoAmount(outflow, 'Uscite')
        : finecoAmount(income, 'Entrate');
      if (blank(income) ? !amount.lt(0) : !amount.gt(0))
        throw new Error(
          blank(income)
            ? 'Uscite: l’importo deve essere negativo.'
            : 'Entrate: l’importo deve essere positivo.',
        );
      const full = value('Descrizione_Completa');
      statement.rows.push(
        statementRow({
          date: excelDay(value('Data_Operazione'), date1904, 'Data_Operazione'),
          legacyDate: excelDay(value('Data_Valuta'), date1904, 'Data_Valuta'),
          description: blank(full) ? value('Descrizione') : full,
          amount,
        }),
      );
    } catch (cause) {
      return rowError(index, cause);
    }
  }
  return ok(statement);
}

function revolutMoment(value: unknown): { date: string; time: string } {
  const match =
    typeof value === 'string' &&
    /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(value);
  if (
    !match ||
    Number(match[4]) > 23 ||
    Number(match[5]) > 59 ||
    Number(match[6]) > 59
  )
    throw new Error('Data di completamento non valida.');
  return {
    date: isoDate(Number(match[1]), Number(match[2]), Number(match[3])),
    // Seconds are truncated, never rounded; no timezone conversion.
    time: `${match[4]}:${match[5]}`,
  };
}

/** The period in Revolut's file name: a proposal the user confirms. */
export function revolutPeriodFromName(fileName: string): DateRange | undefined {
  const match =
    /^account-statement_(\d{4})-(\d{2})-(\d{2})_(\d{4})-(\d{2})-(\d{2})_/.exec(
      fileName,
    );
  if (!match) return undefined;
  try {
    const [from, to] = [match.slice(1, 4), match.slice(4, 7)].map((parts) =>
      isoDate(Number(parts[0]), Number(parts[1]), Number(parts[2])),
    ) as [string, string];
    return from <= to ? { from, to } : undefined;
  } catch {
    return undefined;
  }
}

export async function parseRevolutCsv(
  text: string,
  fileName: string,
): Promise<Result<BankStatement>> {
  let sheet: ExcelJS.Worksheet;
  try {
    // ExcelJS's CSV reader handles quoted commas, escaped quotes and CRLF.
    // Every cell stays text: dates and amounts must not be coerced.
    sheet = await new ExcelJS.Workbook().csv.read(
      Readable.from([text.charCodeAt(0) === 0xfeff ? text.slice(1) : text]),
      { map: (value) => value },
    );
  } catch {
    return invalid(
      'Impossibile leggere il CSV: struttura o virgolette non valide.',
    );
  }
  // Trailing empty fields are kept as '', so a short row has fewer cells.
  const fields = (row: ExcelJS.Row) =>
    Array.from({ length: row.cellCount }, (_, i) => {
      const value = row.getCell(i + 1).value;
      return typeof value === 'string' ? value : String(value ?? '');
    });
  const header = fields(sheet.getRow(1));
  if (
    header.length !== revolutHeaders.length ||
    revolutHeaders.some((label, i) => header[i]?.trim() !== label)
  )
    return invalid('Intestazione Revolut non riconosciuta.', [
      `Intestazione attesa: ${revolutHeaders.join(',')}.`,
    ]);
  const period = revolutPeriodFromName(fileName);
  const statement: BankStatement = {
    bank: 'Revolut',
    fileName,
    rows: [],
    ...(period ? { period } : {}),
    skipped: {},
  };
  for (let index = 2; index <= sheet.rowCount; index++) {
    const cells = fields(sheet.getRow(index));
    if (cells.every((cell) => blank(cell))) continue;
    try {
      if (cells.length !== revolutHeaders.length)
        throw new Error('Numero di colonne diverso dall’intestazione.');
      const value = (column: (typeof revolutHeaders)[number]) =>
        cells[revolutHeaders.indexOf(column)]!.trim();
      if (value('State') !== 'COMPLETATO') {
        count(statement.skipped, value('State'));
        continue;
      }
      if (value('Valuta') !== 'EUR')
        throw new Error(
          `Valuta non supportata: ${value('Valuta') || '(vuota)'}. Cash importa solo movimenti in EUR.`,
        );
      const fee = revolutAmount(value('Costo'), 'Costo');
      if (fee.lt(0))
        throw new Error('Costo: la commissione non può essere negativa.');
      const amount = revolutAmount(value('Importo'), 'Importo').minus(fee);
      // A net zero (e.g. a card check) is not an economic movement.
      if (amount.isZero()) continue;
      statement.rows.push(
        statementRow({
          ...revolutMoment(value('Data di completamento')),
          description: value('Descrizione'),
          amount,
        }),
      );
    } catch (cause) {
      return rowError(index, cause);
    }
  }
  return ok(statement);
}

export async function readBankStatement(
  path: string,
  bank: BankName,
): Promise<Result<BankStatement>> {
  const expected = bank === 'Fineco' ? '.xlsx' : '.csv';
  if (extname(path).toLowerCase() !== expected)
    return invalid(
      `Per ${bank} seleziona il file ${expected.slice(1).toUpperCase()} esportato dalla banca.`,
    );
  const fileName = basename(path);
  if (bank === 'Fineco') {
    const workbook = new ExcelJS.Workbook();
    try {
      await workbook.xlsx.readFile(path);
    } catch {
      return invalid('Impossibile leggere il file XLSX.', [
        'Verifica che il file sia accessibile e non protetto da password.',
      ]);
    }
    return parseFinecoWorkbook(workbook, fileName);
  }
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch {
    return invalid('Impossibile leggere il file CSV.');
  }
  return parseRevolutCsv(text, fileName);
}
