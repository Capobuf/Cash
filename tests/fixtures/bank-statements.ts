import ExcelJS from 'exceljs';

// Synthetic statements shaped like the real Fineco and Revolut exports
// (issue #96). No real personal or bank data.

/** Operation date dd/mm/yyyy or "-", value date, signed amount, full description, state. */
export type FinecoRow = [string, string, number, string, string];

const excelDate = (text: string) => {
  const [day, month, year] = text.split('/').map(Number) as [
    number,
    number,
    number,
  ];
  return new Date(Date.UTC(year, month - 1, day));
};

/** A Movimenti sheet with the preamble, the header on row 13 and real date cells. */
export function finecoWorkbook(
  period: string | undefined,
  rows: FinecoRow[],
): ExcelJS.Workbook {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Movimenti');
  sheet.getCell('A1').value = 'Conto Corrente: DEMO';
  sheet.getCell('A2').value = 'Intestazione Conto Corrente: TEST';
  if (period) sheet.getCell('A3').value = period;
  sheet.getCell('A5').value = 'Saldo Finale: 1000,00';
  sheet.getCell('A6').value = 'Il saldo considera i movimenti contabilizzati.';
  sheet.getCell('A8').value = 'Nota generica sulle date.';
  sheet.getCell('A9').value = 'Nota generica sul saldo.';
  sheet.getCell('A11').value = 'Risultati Ricerca';
  sheet.getRow(13).values = [
    'Data_Operazione',
    'Data_Valuta',
    'Entrate',
    'Uscite',
    'Descrizione',
    'Descrizione_Completa',
    'Stato',
  ];
  rows.forEach(([operation, value, amount, full, state], index) => {
    const row = sheet.getRow(14 + index);
    row.getCell(1).value = operation === '-' ? '-' : excelDate(operation);
    row.getCell(2).value = excelDate(value);
    // Empty amounts stay really empty cells.
    row.getCell(amount > 0 ? 3 : 4).value = amount;
    row.getCell(5).value = amount > 0 ? 'Bonifico ricevuto' : 'Pagamento carta';
    row.getCell(6).value = full;
    row.getCell(7).value = state;
    for (const column of [1, 2])
      if (row.getCell(column).value instanceof Date)
        row.getCell(column).numFmt = 'dd/mm/yyyy';
  });
  return book;
}

/** The workbook as a reader sees it after a real XLSX round trip. */
export async function reloaded(book: ExcelJS.Workbook) {
  const copy = new ExcelJS.Workbook();
  await copy.xlsx.load(await book.xlsx.writeBuffer());
  return copy;
}

const shopA: FinecoRow = [
  '10/02/2025',
  '08/02/2025',
  -18.2,
  'NEGOZIO DEMO A',
  'Contabilizzato',
];
const transfer: FinecoRow = [
  '08/02/2025',
  '08/02/2025',
  -250,
  'TRASFERIMENTO DEMO',
  'Contabilizzato',
];
export const finecoA = () =>
  finecoWorkbook('Periodo Dal: 01/02/2025 Al: 10/02/2025', [
    ['-', '10/02/2025', -12.5, 'NEGOZIO DEMO IN ATTESA', 'Autorizzato'],
    shopA,
    shopA,
    transfer,
    ['05/02/2025', '05/02/2025', 1200, 'CLIENTE DEMO', 'Contabilizzato'],
    ['02/02/2025', '31/01/2025', -42.7, 'NEGOZIO DEMO B', 'Contabilizzato'],
  ]);
export const finecoB = (shopACopies = 2) =>
  finecoWorkbook('Periodo Dal: 08/02/2025 Al: 20/02/2025', [
    ...Array.from({ length: shopACopies }, () => shopA),
    transfer,
    [
      '12/02/2025',
      '10/02/2025',
      -12.5,
      'NEGOZIO DEMO IN ATTESA',
      'Contabilizzato',
    ],
    ['20/02/2025', '19/02/2025', -9.5, 'NEGOZIO DEMO C', 'Contabilizzato'],
  ]);

export const revolutHeader =
  'Tipo,Prodotto,Data di inizio,Data di completamento,Descrizione,Importo,Costo,Valuta,State,Saldo';
export const revolutAName =
  'account-statement_2025-02-01_2025-02-10_it-it_demo.csv';
export const revolutA = `${revolutHeader}
Pagamento con carta,Attuale,2025-01-31 18:10:25,2025-02-01 09:15:32,NEGOZIO DEMO A,-8.50,0,EUR,COMPLETATO,91.50
Ricarica,Attuale,2025-02-08 12:21:40,2025-02-08 12:21:41,TRASFERIMENTO DEMO,250.00,0,EUR,COMPLETATO,341.50
Pagamento con carta,Attuale,2025-02-08 20:30:12,2025-02-09 08:35:45,"NEGOZIO DEMO, CAFFE",-15.25,0.50,EUR,COMPLETATO,325.75
Pagamento,Attuale,2025-02-10 11:00:12,2025-02-10 11:00:13,NEGOZIO DEMO B,-10.00,0,EUR,COMPLETATO,315.75
`;
export const revolutBName =
  'account-statement_2025-02-08_2025-02-20_it-it_demo.csv';
export const revolutB = `${revolutHeader}
Ricarica,Attuale,2025-02-08 12:21:40,2025-02-08 12:21:41,TRASFERIMENTO DEMO,250.00,0,EUR,COMPLETATO,341.50
Pagamento con carta,Attuale,2025-02-08 20:30:12,2025-02-09 08:35:45,"NEGOZIO DEMO, CAFFE",-15.25,0.50,EUR,COMPLETATO,325.75
Pagamento,Attuale,2025-02-10 11:00:12,2025-02-10 11:00:13,NEGOZIO DEMO B,-10.00,0,EUR,COMPLETATO,315.75
Pagamento,Attuale,2025-02-15 15:30:00,2025-02-15 15:30:05,NEGOZIO DEMO C,-6.00,1.00,EUR,COMPLETATO,308.75
`;
