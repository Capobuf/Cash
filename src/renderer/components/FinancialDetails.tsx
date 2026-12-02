import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { cn } from 'cn';
import {
  inMonthRange,
  periodTotals,
  type FinancialOverview,
  type MonthRange,
} from '../../domain/financial-overview';
import type { FicFinancialSnapshot } from '../../domain/model';
import { sumMoney } from '../../domain/decimal';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { DataTable } from '@/components/ui/data-table';
import { SelectField } from '@/components/ui/selection-field';
import { Table, TableBody, TableCell, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { FinancialAggregates } from '@/components/FinancialDashboard';
import { FinancialDocuments } from '@/components/FinancialDocuments';
import { dateIt, eur, formatNumber } from '@/lib/format';

export const monthNames = [
  'Gennaio',
  'Febbraio',
  'Marzo',
  'Aprile',
  'Maggio',
  'Giugno',
  'Luglio',
  'Agosto',
  'Settembre',
  'Ottobre',
  'Novembre',
  'Dicembre',
];

type OutflowKind = 'all' | 'tax' | 'other';
export interface DetailTarget {
  tab:
    'composition' | 'documents' | 'outflows' | 'fiscal' | 'monthly' | 'clients';
  /** FinancialDocuments tab to open. */
  documents?: string;
  outflows?: OutflowKind;
  /** Account label to preselect in the outflows table. */
  account?: string;
}

const amount = (value?: string) =>
  value === undefined ? 'Non disponibile' : eur(value);
const percentage = (value: string) => `${formatNumber(value, 2)}%`;

function OutflowsTable({
  rows,
  initialKind = 'all',
  initialAccount = 'all',
}: {
  rows: FinancialOverview['outflows'];
  initialKind?: OutflowKind;
  initialAccount?: string;
}) {
  const [kind, setKind] = useState<OutflowKind>(initialKind);
  const [account, setAccount] = useState(initialAccount);
  const accounts = [...new Set(rows.map((row) => row.account))].sort();
  const data = rows.filter(
    (row) =>
      (kind === 'all' || (kind === 'tax') === row.isTax) &&
      (account === 'all' || row.account === account),
  );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <SelectField
          aria-label="Tipo di uscita"
          size="sm"
          className="w-52"
          value={kind}
          onValueChange={(value) => setKind(value as OutflowKind)}
          options={[
            { value: 'all', label: 'Tutte le uscite' },
            { value: 'tax', label: 'Solo imposte versate' },
            { value: 'other', label: 'Escluse le imposte' },
          ]}
        />
        <SelectField
          aria-label="Conto"
          size="sm"
          className="w-52"
          value={account}
          onValueChange={setAccount}
          options={[
            { value: 'all', label: 'Tutti i conti' },
            ...accounts.map((name) => ({ value: name, label: name })),
          ]}
        />
      </div>
      <DataTable
        preferencesKey="financial-outflows"
        data={data}
        columns={[
          {
            id: 'date',
            header: 'Data',
            value: (row) => row.date,
            cell: (row) => dateIt(row.date),
          },
          {
            id: 'description',
            header: 'Descrizione',
            value: (row) => row.description,
            cell: (row) => (
              <span className="block max-w-80 whitespace-normal break-words">
                {row.description}
              </span>
            ),
          },
          { id: 'account', header: 'Conto', value: (row) => row.account },
          {
            id: 'categories',
            header: 'Categorie',
            value: (row) => row.categories.join(', ') || 'Senza categoria',
            cell: (row) =>
              row.categories.length ? (
                <span className="block max-w-64 whitespace-normal">
                  {row.categories.join(', ')}
                </span>
              ) : (
                <span className="text-muted-foreground">Senza categoria</span>
              ),
          },
          {
            id: 'amount',
            header: 'Importo',
            value: (row) => Number(row.amount),
            cell: (row) => eur(row.amount),
            className: 'text-right tabular-nums',
            headClassName: 'text-right',
          },
        ]}
        getRowKey={(row) => row.id}
        emptyMessage="Nessuna uscita nel periodo per i filtri scelti."
        searchPlaceholder="Cerca uscite…"
        initialSort={{ id: 'date', direction: 'desc' }}
        summary={(filtered) =>
          `Totale ${eur(sumMoney(filtered.map((row) => row.amount)))}`
        }
      />
    </div>
  );
}

function CompositionTable({
  rows,
  onOpen,
}: {
  rows: {
    label: string;
    value?: string;
    note?: string;
    total?: boolean;
    open?: DetailTarget;
  }[];
  onOpen: (target: DetailTarget) => void;
}) {
  return (
    <Table>
      <TableBody>
        {rows.map((row) => {
          const open = row.open && (() => onOpen(row.open!));
          return (
            <TableRow
              key={row.label}
              className={cn(
                row.total && 'font-semibold',
                open && 'cursor-pointer',
              )}
              tabIndex={open ? 0 : undefined}
              aria-label={
                open ? `${row.label}: apri le righe di origine` : undefined
              }
              onClick={open}
              onKeyDown={
                open
                  ? (event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        open();
                      }
                    }
                  : undefined
              }
            >
              <TableCell className="whitespace-normal">
                {row.label}
                {row.note ? (
                  <p className="text-xs font-normal text-muted-foreground">
                    {row.note}
                  </p>
                ) : null}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {amount(row.value)}
              </TableCell>
              <TableCell className="w-8 text-muted-foreground">
                {open ? (
                  <ChevronRight aria-hidden="true" className="size-4" />
                ) : null}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

/** «Gen 2026», «Mar–Giu 2026» or the bare year. */
export const rangeLabel = (year: number, range?: MonthRange) =>
  !range
    ? String(year)
    : range.from === range.to
      ? `${monthNames[range.from - 1]} ${year}`
      : `${monthNames[range.from - 1]!.slice(0, 3)}–${monthNames[range.to - 1]!.slice(0, 3)} ${year}`;

function Composition({
  overview: o,
  range,
  onOpen,
}: {
  overview: FinancialOverview;
  range?: MonthRange;
  onOpen: (target: DetailTarget) => void;
}) {
  const p = periodTotals(o, range);
  const period = rangeLabel(o.year, range);
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>Risultato di Cassa · {period}</CardTitle>
        </CardHeader>
        <CardContent>
          <CompositionTable
            onOpen={onOpen}
            rows={[
              {
                label: 'Incassato',
                value: p.collectedRevenue,
                open: { tab: 'documents', documents: 'collections' },
              },
              {
                label: '− Uscite dai conti',
                value: p.bankExpenses,
                note: `Di cui imposte versate ${eur(p.paidTaxes)}`,
                open: { tab: 'outflows' },
              },
              {
                label: '= Risultato di cassa',
                value: p.marginAfterOutflows,
                total: true,
              },
            ]}
          />
        </CardContent>
      </Card>
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>Disponibilità Stimata · {o.year}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <CompositionTable
            onOpen={onOpen}
            rows={[
              {
                label: `Risultato di cassa ${o.year}`,
                value: o.marginAfterOutflows,
              },
              {
                label: '− Imposte da versare',
                value: o.fiscalReserve,
                note:
                  o.fiscalSituation.total === undefined
                    ? undefined
                    : `Totale commercialista ${eur(o.fiscalSituation.total)} − versate ${eur(o.fiscalSituation.paid)}`,
                open: { tab: 'fiscal' },
              },
              {
                label: '= Disponibilità stimata',
                value: o.estimatedAvailability,
                total: true,
              },
            ]}
          />
          {o.fiscalPaymentUnavailableReason ? (
            <p className="text-xs text-muted-foreground">
              {o.fiscalPaymentUnavailableReason}
            </p>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}

function FiscalProjection({ overview: o }: { overview: FinancialOverview }) {
  const f = o.analysis?.fiscalProjection;
  const yearRows = f
    ? [
        ['Compensi percepiti', o.collectedRevenue],
        ['Reddito forfettario', f.forfaitIncome],
        ['Base INPS', f.contributionBase],
        ['Contributi INPS stimati', f.contributions],
        ['Base sostitutiva stimata', f.taxBase],
        [
          `Imposta sostitutiva stimata · ${percentage(f.effectiveTaxRate)}`,
          f.substituteTax,
        ],
        ['Bollo', f.stampDuty],
        ['Totale anno', f.annualTotal],
      ]
    : [];
  const advanceRows = f
    ? [
        ['Acconto imposta anno successivo', f.substituteTaxAdvance],
        ['Prima rata imposta', f.substituteTaxAdvanceFirst],
        ['Seconda/unica rata imposta', f.substituteTaxAdvanceSecond],
        ['Acconto INPS anno successivo', f.contributionAdvance],
        ['Primo acconto INPS', f.contributionAdvanceFirst],
        ['Secondo acconto INPS', f.contributionAdvanceSecond],
        ['Totale acconti', f.totalAdvances],
      ]
    : [];
  const projectionTable = (
    preferencesKey: string,
    title: string,
    rows: (string | undefined)[][],
  ) => (
    <section className="min-w-0 space-y-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      <DataTable
        preferencesKey={preferencesKey}
        data={rows.map(([label, value], index) => ({
          label: label ?? '—',
          value,
          total: index === rows.length - 1,
        }))}
        columns={[
          {
            id: 'label',
            header: 'Voce',
            value: (row) => row.label,
            cell: (row) => (
              <span className={row.total ? 'font-semibold' : undefined}>
                {row.label}
              </span>
            ),
            className: 'whitespace-normal',
          },
          {
            id: 'value',
            header: 'Importo',
            value: (row) =>
              row.value === undefined ? undefined : Number(row.value),
            cell: (row) => (
              <span className={row.total ? 'font-semibold' : undefined}>
                {amount(row.value)}
              </span>
            ),
            className: 'text-right tabular-nums',
            headClassName: 'text-right',
          },
        ]}
        getRowKey={(row) => row.label}
        emptyMessage="Nessun dato fiscale disponibile."
      />
    </section>
  );
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>Previsione Fiscale</CardTitle>
        <CardDescription>
          {f
            ? `ATECO ${f.atecoCode} · Redditività ${percentage(f.profitabilityCoefficient)} · Gestione Separata ${percentage(f.contributionRate)} · Massimale ${eur(f.contributionCeiling)}`
            : `Stima automatica non disponibile: ${o.fiscalUnavailableReason ?? 'dati insufficienti.'}`}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {o.analysis?.fiscalWarnings.map((warning) => (
          <Alert key={warning}>
            <AlertTitle>Stima fiscale</AlertTitle>
            <AlertDescription>{warning}</AlertDescription>
          </Alert>
        ))}
        {f ? (
          <div className="grid gap-6 lg:grid-cols-2">
            {projectionTable('fiscal-year', `Stima ${o.year}`, yearRows)}
            {projectionTable(
              'fiscal-advances',
              `Acconti stimati ${o.year + 1}`,
              advanceRows,
            )}
          </div>
        ) : null}
        <p className="text-xs text-muted-foreground">
          Stima anno e acconti sono distinti e non determinano le imposte da
          versare, che seguono il totale indicato dal commercialista.
        </p>
      </CardContent>
    </Card>
  );
}

function MonthlyDetail({ overview: o }: { overview: FinancialOverview }) {
  const data = o.monthly.map((month, index) => ({
    month: month.month,
    monthName: monthNames[month.month - 1] ?? String(month.month),
    issuedRevenue: o.analysis?.monthly[index]?.issuedRevenue,
    collectedRevenue: month.collectedRevenue,
    bankExpenses: month.bankExpenses,
    paidTaxes: month.paidTaxes,
    marginAfterOutflows: month.marginAfterOutflows,
  }));
  type MonthlyRow = (typeof data)[number];
  const moneyColumn = (id: keyof MonthlyRow, header: string) => ({
    id,
    header,
    value: (row: MonthlyRow) =>
      row[id] === undefined ? undefined : Number(row[id]),
    cell: (row: MonthlyRow) =>
      row[id] === undefined ? '—' : eur(String(row[id])),
    className: 'text-right tabular-nums',
    headClassName: 'text-right',
  });
  return (
    <DataTable
      preferencesKey="financial-months"
      data={data}
      columns={[
        {
          id: 'month',
          header: 'Mese',
          value: (row) => row.month,
          cell: (row) => row.monthName,
        },
        moneyColumn('issuedRevenue', 'Fatturato'),
        moneyColumn('collectedRevenue', 'Incassato'),
        moneyColumn('bankExpenses', 'Uscite dai conti'),
        moneyColumn('paidTaxes', 'Di cui imposte'),
        moneyColumn('marginAfterOutflows', 'Risultato di cassa'),
      ]}
      getRowKey={(row) => String(row.month)}
      emptyMessage="Nessun dettaglio mensile disponibile."
      initialSort={{ id: 'month', direction: 'asc' }}
    />
  );
}

/** «Dettagli e Documenti»: the rows behind each KPI, filtered like the KPI it was opened from. */
export function FinancialDetails({
  overview: o,
  range,
  target,
  onOpen,
  snapshot,
  today,
}: {
  overview: FinancialOverview;
  range?: MonthRange;
  target: DetailTarget;
  onOpen: (target: DetailTarget) => void;
  snapshot?: FicFinancialSnapshot;
  today?: string;
}) {
  const outflows = o.outflows.filter((row) => inMonthRange(row.date, range));
  return (
    <Tabs
      value={target.tab}
      onValueChange={(tab) => onOpen({ tab: tab as DetailTarget['tab'] })}
      className="min-w-0 gap-4"
    >
      <TabsList className="h-9! w-full justify-start overflow-x-auto sm:w-fit">
        <TabsTrigger value="composition">Composizione</TabsTrigger>
        {snapshot && today ? (
          <TabsTrigger value="documents">Documenti FIC</TabsTrigger>
        ) : null}
        <TabsTrigger value="outflows">Uscite</TabsTrigger>
        <TabsTrigger value="fiscal">Imposte</TabsTrigger>
        <TabsTrigger value="monthly">Mensile</TabsTrigger>
        {o.analysis ? (
          <TabsTrigger value="clients">Clienti e Fornitori</TabsTrigger>
        ) : null}
      </TabsList>
      <TabsContent value="composition" className="min-w-0">
        <Composition overview={o} range={range} onOpen={onOpen} />
      </TabsContent>
      {snapshot && today ? (
        <TabsContent value="documents" className="min-w-0">
          <FinancialDocuments
            key={`${snapshot.company.id}:${snapshot.acquiredAt}:${o.year}:${target.documents}`}
            snapshot={snapshot}
            year={o.year}
            range={range}
            today={today}
            initialTab={target.documents}
          />
        </TabsContent>
      ) : null}
      <TabsContent value="outflows" className="min-w-0">
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Uscite dai Conti</CardTitle>
          </CardHeader>
          <CardContent>
            <OutflowsTable
              key={`${target.outflows}:${target.account}`}
              rows={outflows}
              initialKind={target.outflows}
              initialAccount={target.account}
            />
          </CardContent>
        </Card>
      </TabsContent>
      <TabsContent value="fiscal" className="min-w-0 space-y-4">
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Imposte Versate</CardTitle>
          </CardHeader>
          <CardContent>
            <OutflowsTable key="tax" rows={outflows} initialKind="tax" />
          </CardContent>
        </Card>
        <FiscalProjection overview={o} />
      </TabsContent>
      <TabsContent value="monthly" className="min-w-0">
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Dettaglio Mensile · {o.year}</CardTitle>
          </CardHeader>
          <CardContent>
            <MonthlyDetail overview={o} />
          </CardContent>
        </Card>
      </TabsContent>
      {o.analysis ? (
        <TabsContent value="clients" className="min-w-0">
          <FinancialAggregates analysis={o.analysis} year={o.year} />
        </TabsContent>
      ) : null}
    </Tabs>
  );
}
