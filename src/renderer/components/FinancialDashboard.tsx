import type { ReactNode } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  XAxis,
  YAxis,
} from 'recharts';
import {
  aggregateClients,
  analyzeClientPayments,
  type FinancialAnalysis,
} from '../../domain/financial-analysis';
import { inMonthRange, type MonthRange } from '../../domain/financial-overview';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart';
import { DataTable } from '@/components/ui/data-table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ExpenseCategoryChart } from '@/components/ExpenseCategoryChart';
import { eur, formatNumber } from '@/lib/format';

const percentage = (value: string | undefined) =>
  value === undefined ? 'Non disponibile' : `${formatNumber(value, 2)}%`;
const days = (value: number | undefined) =>
  value === undefined
    ? 'Non disponibile'
    : `${formatNumber(String(Math.round(value)), 0)} gg`;
const compactEuro = (value: number) =>
  new Intl.NumberFormat('it-IT', {
    style: 'currency',
    currency: 'EUR',
    notation: 'compact',
    maximumFractionDigits: 0,
  }).format(value);

type RankingRow = {
  key: string;
  label: string;
  values: Record<string, number>;
};
function RankingChart({
  title,
  description,
  data,
  series,
  dayValues = false,
}: {
  title: string;
  description: string;
  data: RankingRow[];
  series: { key: string; label: string; color: string }[];
  dayValues?: boolean;
}) {
  const chartData = data.map((row) => ({
    key: row.key,
    label: row.label,
    ...row.values,
  }));
  const config = Object.fromEntries(
    series.map((item) => [item.key, { label: item.label, color: item.color }]),
  ) satisfies ChartConfig;
  return (
    <Card className="h-full min-w-0">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        {data.length ? (
          <ChartContainer
            config={config}
            className="w-full aspect-auto"
            style={{ height: Math.max(240, data.length * 52 + 44) }}
          >
            <BarChart
              accessibilityLayer
              layout="vertical"
              data={chartData}
              margin={{
                left: 0,
                right: dayValues ? 52 : 12,
                top: 0,
                bottom: 0,
              }}
            >
              <CartesianGrid horizontal={false} />
              <XAxis
                type="number"
                hide={dayValues}
                tickFormatter={(value) =>
                  dayValues
                    ? `${formatNumber(String(value), 0)} gg`
                    : compactEuro(value)
                }
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                dataKey="key"
                type="category"
                width={135}
                interval={0}
                tickLine={false}
                axisLine={false}
                tickFormatter={(key) => {
                  const label =
                    data.find((row) => row.key === key)?.label ?? '';
                  return label.length > 20 ? `${label.slice(0, 19)}…` : label;
                }}
              />
              <ChartTooltip
                content={
                  <ChartTooltipContent
                    className="max-w-80 [&>div:first-child]:whitespace-normal"
                    labelFormatter={(_label, payload) =>
                      payload[0]?.payload?.label
                    }
                    formatter={(value, name) => (
                      <>
                        <span className="text-muted-foreground">
                          {config[String(name)]?.label}
                        </span>
                        <span className="ml-auto tabular-nums">
                          {dayValues ? days(Number(value)) : eur(String(value))}
                        </span>
                      </>
                    )}
                  />
                }
              />
              {series.length > 1 ? (
                <ChartLegend
                  content={<ChartLegendContent className="flex-wrap" />}
                />
              ) : null}
              {series.map((item) => (
                <Bar
                  isAnimationActive="auto"
                  animationDuration={220}
                  animationBegin={0}
                  key={item.key}
                  dataKey={item.key}
                  fill={`var(--color-${item.key})`}
                  radius={3}
                  maxBarSize={18}
                >
                  {dayValues ? (
                    // Whole days read at a glance; the tooltip keeps the same rounding.
                    <LabelList
                      dataKey={item.key}
                      position="right"
                      className="fill-foreground"
                      fontSize={12}
                      formatter={(value) => days(Number(value))}
                    />
                  ) : null}
                </Bar>
              ))}
            </BarChart>
          </ChartContainer>
        ) : (
          <p className="py-8 text-sm text-muted-foreground">
            {dayValues
              ? 'Nessun pagamento con scadenza e data di pagamento analizzabili.'
              : 'Nessun documento per l’anno selezionato.'}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

/** Client and outflow rankings. FIC cost charts are left out: costs are not booked in FIC (DEV-21). */
export function FinancialCharts({
  analysis: a,
  bankCategories,
  range,
  today,
}: {
  analysis: FinancialAnalysis;
  bankCategories: { key: string; name: string; amount: string }[];
  range?: MonthRange;
  today: string;
}) {
  // A month range re-aggregates the invoices issued in it, with the same rules as the year.
  const invoices = range
    ? a.invoiceDetails
        .map((detail) => detail.document)
        .filter((document) => inMonthRange(document.date, range))
    : undefined;
  const clients = invoices
    ? aggregateClients(invoices, today)
    : a.clientAnalysis;
  const payments = invoices
    ? analyzeClientPayments(invoices, today)
    : a.clientPaymentAnalysis;
  return (
    <section
      aria-label="Clienti e uscite"
      className="grid min-w-0 items-stretch gap-4 xl:grid-cols-3"
    >
      <RankingChart
        title="Clienti per Fatturato"
        description="Top 10 · fatture del periodo"
        data={clients.slice(0, 10).map((row) => ({
          key: row.key,
          label: row.name,
          values: {
            issued: Number(row.issuedRevenue),
            collected: Number(row.collectedRevenue),
          },
        }))}
        series={[
          {
            key: 'issued',
            label: 'Fatturato',
            color: 'var(--muted-foreground)',
          },
          { key: 'collected', label: 'Incassato', color: 'var(--chart-1)' },
        ]}
      />
      <RankingChart
        title="Clienti con Maggior Ritardo Medio"
        description="Top 10 · giorni medi oltre la scadenza"
        dayValues
        data={payments
          // Rounded to whole days, clients paying on time are not late.
          .filter((row) => Math.round(row.averageDelayDays ?? 0) > 0)
          .slice(0, 10)
          .map((row) => ({
            key: row.key,
            label: row.name,
            values: { delay: row.averageDelayDays! },
          }))}
        series={[
          {
            key: 'delay',
            label: 'Giorni medi di ritardo',
            color: 'var(--muted-foreground)',
          },
        ]}
      />
      <ExpenseCategoryChart
        title="Uscite Bancarie per Categoria"
        description="Top 10 · tutti i conti"
        rows={bankCategories}
        empty="Nessuna uscita dai conti nell’anno selezionato."
      />
    </section>
  );
}

function Counterparty({ row }: { row: { name: string } }) {
  return (
    <div className="min-w-40 max-w-64 whitespace-normal break-words">
      {row.name}
    </div>
  );
}

interface AggregateRow {
  key: string;
  cells: ReactNode[];
  sortValues: (string | number | undefined)[];
}

function AggregateTable({
  preferencesKey,
  headers,
  rows,
}: {
  preferencesKey: string;
  headers: string[];
  rows: AggregateRow[];
}) {
  return rows.length ? (
    <DataTable<AggregateRow>
      preferencesKey={preferencesKey}
      data={rows}
      columns={headers.map((header, index) => ({
        id: `column-${index}`,
        header,
        value: (row) => row.sortValues[index],
        cell: (row) => row.cells[index],
        className: index ? 'text-right tabular-nums' : undefined,
        headClassName: index
          ? 'max-w-32 whitespace-normal text-right'
          : undefined,
      }))}
      getRowKey={(row) => row.key}
      emptyMessage="Nessun documento per l’anno selezionato."
    />
  ) : (
    <p className="py-6 text-sm text-muted-foreground">
      Nessun documento per l’anno selezionato.
    </p>
  );
}

export function FinancialAggregates({
  analysis: a,
  year,
}: {
  analysis: FinancialAnalysis;
  year: number;
}) {
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>Analisi aggregate · {year}</CardTitle>
        <CardDescription>
          Documenti dell’anno selezionato e tutti i relativi pagamenti nello
          snapshot, anche di altri anni. Gli importi pagati possono quindi
          differire dai flussi annuali dei KPI.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Tabs defaultValue="clients">
          <TabsList
            variant="line"
            className="h-auto max-w-full flex-wrap justify-start"
          >
            <TabsTrigger value="clients">Clienti</TabsTrigger>
            <TabsTrigger value="payments">Pagamenti</TabsTrigger>
            <TabsTrigger value="costs">Costi</TabsTrigger>
            <TabsTrigger value="suppliers">Fornitori</TabsTrigger>
          </TabsList>
          <TabsContent value="clients">
            <AggregateTable
              preferencesKey="financial-clients"
              headers={[
                'Cliente',
                'Fatture',
                'Fatturato',
                'Incassato',
                'Da incassare',
                'Scaduto',
                '% fatturato',
              ]}
              rows={a.clientAnalysis.map((row) => ({
                key: row.key,
                cells: [
                  <Counterparty key="name" row={row} />,
                  row.invoiceCount,
                  eur(row.issuedRevenue),
                  eur(row.collectedRevenue),
                  eur(row.outstandingRevenue),
                  eur(row.overdueRevenue),
                  percentage(row.revenueShare),
                ],
                sortValues: [
                  row.name,
                  row.invoiceCount,
                  Number(row.issuedRevenue),
                  Number(row.collectedRevenue),
                  Number(row.outstandingRevenue),
                  Number(row.overdueRevenue),
                  Number(row.revenueShare),
                ],
              }))}
            />
          </TabsContent>
          <TabsContent value="payments">
            <p className="my-3 text-xs text-muted-foreground">
              Media aritmetica dei ritardi dei pagamenti conclusi con entrambe
              le date. Pagamenti anticipati o puntuali: 0 giorni. Lo scaduto
              attuale riguarda rate ancora aperte.
            </p>
            <AggregateTable
              preferencesKey="financial-client-payments"
              headers={[
                'Cliente',
                'Pagamenti analizzati',
                'Ritardo medio',
                'Ritardo massimo',
                'Puntuali %',
                'Scaduto attuale',
                'Fatture scadute',
                'Scadenza aperta più vecchia',
              ]}
              rows={a.clientPaymentAnalysis.map((row) => ({
                key: row.key,
                cells: [
                  <Counterparty key="name" row={row} />,
                  row.analyzedPaymentCount,
                  days(row.averageDelayDays),
                  days(row.maxDelayDays),
                  percentage(row.onTimePercentage),
                  eur(row.overdueRevenue),
                  row.overdueInvoiceCount,
                  row.oldestOpenDueDays === undefined
                    ? '—'
                    : days(row.oldestOpenDueDays),
                ],
                sortValues: [
                  row.name,
                  row.analyzedPaymentCount,
                  row.averageDelayDays,
                  row.maxDelayDays,
                  Number(row.onTimePercentage),
                  Number(row.overdueRevenue),
                  row.overdueInvoiceCount,
                  row.oldestOpenDueDays,
                ],
              }))}
            />
          </TabsContent>
          <TabsContent value="costs">
            <div className="my-4 flex flex-wrap gap-x-8 gap-y-2 text-sm">
              <p>
                Incidenza costi documentati / fatturato emesso:{' '}
                <strong>{percentage(a.costIncidenceOnIssued)}</strong>
              </p>
              <p>
                Incidenza costi pagati / incassato:{' '}
                <strong>{percentage(a.paidCostIncidenceOnCollected)}</strong>
              </p>
            </div>
            <p className="mb-3 text-xs text-muted-foreground">
              Incidenze sui totali annuali dei KPI. Indicatori descrittivi; i
              costi pianificati Cash restano separati dai documenti FIC.
            </p>
            <AggregateTable
              preferencesKey="financial-costs"
              headers={[
                'Categoria',
                'Documenti',
                'Documentato',
                'Pagato',
                'Aperto',
                '% totale',
              ]}
              rows={a.costCategoryAnalysis.map((row) => ({
                key: row.key,
                cells: [
                  <span
                    key="category"
                    className="block max-w-64 whitespace-normal break-words"
                  >
                    {row.category}
                  </span>,
                  row.documentCount,
                  eur(row.documentedCosts),
                  eur(row.paidCosts),
                  eur(row.outstandingCosts),
                  percentage(row.costShare),
                ],
                sortValues: [
                  row.category,
                  row.documentCount,
                  Number(row.documentedCosts),
                  Number(row.paidCosts),
                  Number(row.outstandingCosts),
                  Number(row.costShare),
                ],
              }))}
            />
          </TabsContent>
          <TabsContent value="suppliers">
            <AggregateTable
              preferencesKey="financial-suppliers"
              headers={[
                'Fornitore',
                'Documenti',
                'Documentato',
                'Pagato',
                'Residuo',
              ]}
              rows={a.supplierAnalysis.map((row) => ({
                key: row.key,
                cells: [
                  <Counterparty key="name" row={row} />,
                  row.documentCount,
                  eur(row.documentedCosts),
                  eur(row.paidCosts),
                  eur(row.outstandingCosts),
                ],
                sortValues: [
                  row.name,
                  row.documentCount,
                  Number(row.documentedCosts),
                  Number(row.paidCosts),
                  Number(row.outstandingCosts),
                ],
              }))}
            />
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}
