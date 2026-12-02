import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  Landmark,
  Maximize2,
  Minimize2,
  ReceiptText,
  WalletCards,
} from 'lucide-react';
import { BreakdownBar } from '@/components/BreakdownBar';
import { completedMonthsTrend, Sparkline } from '@/components/Sparkline';
import { StatCard, StatGroup } from '@/components/StatCard';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  XAxis,
  YAxis,
} from 'recharts';
import {
  buildFinancialOverviewFlow,
  inMonthRange,
  periodTotals,
  type FinancialOverview,
  type MonthRange,
} from '../../domain/financial-overview';
import { PeriodTimeline } from '@/components/PeriodTimeline';
import { useHistoryState } from '@/hooks/use-history-state';
import type { FicFinancialSnapshot } from '../../domain/model';
import { d, money, sumMoney } from '../../domain/decimal';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { Button } from '@/components/ui/button';
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart';
import { FinancialCharts } from '@/components/FinancialDashboard';
import {
  FinancialDetails,
  monthNames,
  type DetailTarget,
} from '@/components/FinancialDetails';
import { dateIt, eur, formatNumber } from '@/lib/format';
import { FiscalCorrectionDialog } from './FiscalCorrectionDialog';
import { MoneyFlowChart } from './MoneyFlowChart';

interface FiscalCorrectionControls {
  onFiscalCorrection?: (total: string | undefined) => boolean;
  correctionDisabled?: boolean;
}

const compactEuro = (value: number) =>
  new Intl.NumberFormat('it-IT', {
    style: 'currency',
    currency: 'EUR',
    notation: 'compact',
    maximumFractionDigits: 0,
  }).format(value);
const shortMonths = monthNames.map((name) => name.slice(0, 3));
const negative = (value: string | undefined) =>
  value !== undefined && d(value).lt(0);

/** Flow KPIs of the selected period, ending with what is left (top right). */
function FlowKpis({
  overview: o,
  range,
  onOpen,
}: {
  overview: FinancialOverview;
  range?: MonthRange;
  onOpen: (target: DetailTarget) => void;
}) {
  const a = o.analysis;
  const {
    issuedRevenue: issued,
    collectedRevenue: collected,
    bankExpenses: bank,
    paidTaxes,
    taxesToPay,
    net,
  } = periodTotals(o, range);
  const trend = (values: number[]) => completedMonthsTrend(values, o.year);
  const issuedTrend = a
    ? trend(a.monthly.map((row) => Number(row.issuedRevenue)))
    : undefined;
  const collectedTrend = a
    ? trend(o.monthly.map((row) => Number(row.collectedRevenue ?? 0)))
    : undefined;
  const bankTrend = o.outflows.length
    ? trend(o.monthly.map((row) => Number(row.bankExpenses)))
    : undefined;
  const steps: {
    label: string;
    value?: string;
    note?: string;
    color: string;
  }[] = [
    { label: 'Incassato', value: collected, color: 'var(--chart-1)' },
    { label: 'Uscite', value: bank, color: 'var(--muted-foreground)' },
    {
      label: 'Imposte da versare',
      value: taxesToPay,
      note: range
        ? 'solo sull’anno intero'
        : o.fiscalReserve === undefined
          ? 'manca il totale'
          : undefined,
      color: 'var(--chart-4)',
    },
  ];
  return (
    <StatGroup>
      <StatCard
        emptyValue="Non disponibile"
        title="Fatturato"
        icon={ReceiptText}
        value={issued === undefined ? undefined : eur(issued)}
        onOpen={
          a
            ? () => onOpen({ tab: 'documents', documents: 'invoices' })
            : undefined
        }
      >
        {a && !range ? (
          <p className="tabular-nums">
            {a.invoiceCount} {a.invoiceCount === 1 ? 'fattura' : 'fatture'}
            {a.percentIssuedVsTarget !== undefined
              ? ` · ${formatNumber(a.percentIssuedVsTarget, 0)}% dell’obiettivo`
              : ''}
          </p>
        ) : null}
        {issuedTrend ? <Sparkline values={issuedTrend} /> : null}
      </StatCard>
      <StatCard
        emptyValue="Non disponibile"
        title="Incassato"
        icon={ArrowDownLeft}
        value={collected === undefined ? undefined : eur(collected)}
        help="Pagamenti ricevuti nel periodo, anche per fatture degli anni precedenti."
        onOpen={
          a
            ? () => onOpen({ tab: 'documents', documents: 'collections' })
            : undefined
        }
      >
        {a ? (
          <button
            type="button"
            aria-label={`Da incassare, fatture ${o.year}: apri il dettaglio`}
            onClick={() =>
              onOpen({ tab: 'documents', documents: 'outstanding' })
            }
            className="relative z-10 flex w-full flex-wrap justify-between gap-x-3 rounded-sm text-left tabular-nums hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <span>
              Da incassare{' '}
              <span className="font-semibold text-foreground">
                {eur(a.outstandingRevenue)}
              </span>
            </span>
            {a.overdueInvoiceCount > 0 ? (
              <span className="text-destructive">
                {a.overdueInvoiceCount}{' '}
                {a.overdueInvoiceCount === 1 ? 'scaduta' : 'scadute'}
              </span>
            ) : (
              <span>Nessuna scaduta</span>
            )}
          </button>
        ) : (
          <p>Conteggi fatture non disponibili</p>
        )}
        {collectedTrend ? <Sparkline values={collectedTrend} /> : null}
      </StatCard>
      <StatCard
        title="Uscite dai Conti"
        icon={ArrowUpRight}
        value={eur(bank)}
        help="Tutte le uscite dei conti, imposte comprese."
        onOpen={() => onOpen({ tab: 'outflows' })}
      >
        <p className="tabular-nums">
          di cui imposte{' '}
          <span className="font-semibold text-foreground">
            {eur(paidTaxes)}
          </span>
        </p>
        {bankTrend ? <Sparkline values={bankTrend} /> : null}
      </StatCard>
      <StatCard
        emptyValue="Non disponibile"
        title="Netto Disponibile"
        icon={WalletCards}
        tone={negative(net) ? 'destructive' : 'primary'}
        value={net === undefined ? undefined : eur(net)}
        help="Quanto resta dell’incassato dopo le uscite e le imposte ancora da versare. È una stima, non il saldo del conto."
        onOpen={() => onOpen({ tab: 'composition' })}
        className="bg-primary/5"
      >
        {negative(net) ? (
          <p className="font-medium text-destructive">Disavanzo</p>
        ) : null}
        {net === undefined ? (
          <p>Serve la sincronizzazione Fatture in Cloud.</p>
        ) : (
          <dl className="space-y-1 tabular-nums">
            {steps.map((step, index) => (
              <div key={step.label} className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="size-2 shrink-0 rounded-full"
                  style={{ background: step.color }}
                />
                <dt className="min-w-0 flex-1 truncate">
                  {index ? '− ' : ''}
                  {step.label}
                </dt>
                <dd
                  className={
                    step.value === undefined ? undefined : 'text-foreground'
                  }
                >
                  {step.value === undefined ? step.note : eur(step.value)}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </StatCard>
    </StatGroup>
  );
}

/** Taxes of the year at today's date: they ignore the selected months. */
function FiscalPanel({
  overview: o,
  onOpen,
  onFiscalCorrection,
  correctionDisabled,
}: {
  overview: FinancialOverview;
  onOpen: (target: DetailTarget) => void;
} & FiscalCorrectionControls) {
  const { total, paid, excess } = o.fiscalSituation;
  const payments = o.outflows
    .filter((row) => row.isTax)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 5);
  return (
    <StatGroup title="Fiscalità" stacked className="h-full">
      <StatCard
        emptyValue="Non disponibile"
        title="Imposte da Versare"
        icon={Landmark}
        value={o.fiscalReserve === undefined ? undefined : eur(o.fiscalReserve)}
        help="Quanto manca da versare quest’anno, secondo il totale del commercialista."
        onOpen={() => onOpen({ tab: 'fiscal' })}
      >
        {total !== undefined ? (
          <Progress
            aria-label="Imposte versate rispetto al totale"
            value={
              d(total).gt(0)
                ? Math.min(100, Number(d(paid).div(total).mul(100)))
                : 100
            }
          />
        ) : null}
        <div className="flex items-center justify-between gap-2">
          <p className="tabular-nums">
            {total !== undefined
              ? `Versate ${eur(paid)} di ${eur(total)}`
              : 'Manca il totale annuale del commercialista.'}
          </p>
          {onFiscalCorrection ? (
            <span className="relative z-10 -my-1 shrink-0">
              <FiscalCorrectionDialog
                year={o.year}
                total={o.fiscalPaymentOverride}
                disabled={correctionDisabled}
                onSave={onFiscalCorrection}
              />
            </span>
          ) : null}
        </div>
        {excess !== undefined && d(excess).gt(0) ? (
          <p>Versato oltre il totale previsto: {eur(excess)}</p>
        ) : null}
        {payments.length ? (
          <div className="space-y-1.5 border-t pt-3">
            <p className="font-medium text-foreground">Ultimi versamenti</p>
            <ul className="space-y-1 tabular-nums">
              {payments.map((row) => (
                <li key={row.id} className="flex justify-between gap-3">
                  <span>{dateIt(row.date)}</span>
                  <span className="text-foreground">{eur(row.amount)}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </StatCard>
    </StatGroup>
  );
}

const cashConfig = {
  collected: { label: 'Incassato', color: 'var(--chart-1)' },
  bank: { label: 'Uscite dai conti', color: 'var(--muted-foreground)' },
  margin: { label: 'Incassato − uscite', color: 'var(--foreground)' },
} satisfies ChartConfig;
const billingConfig = {
  issued: { label: 'Fatturato', color: 'var(--muted-foreground)' },
  collected: { label: 'Incassato', color: 'var(--chart-1)' },
} satisfies ChartConfig;

function MonthlyChart({
  overview: o,
  range,
  onSelect,
}: {
  overview: FinancialOverview;
  range?: MonthRange;
  onSelect: (range: MonthRange | undefined) => void;
}) {
  const [view, setView] = useState<'cash' | 'billing'>('cash');
  const billing = view === 'billing' && o.analysis !== undefined;
  const config: ChartConfig = billing ? billingConfig : cashConfig;
  const data = o.monthly.map((row, index) => ({
    label: shortMonths[index],
    collected:
      row.collectedRevenue === undefined ? null : Number(row.collectedRevenue),
    bank: Number(row.bankExpenses),
    margin:
      row.marginAfterOutflows === undefined
        ? null
        : Number(row.marginAfterOutflows),
    issued: o.analysis
      ? Number(o.analysis.monthly[index]?.issuedRevenue)
      : null,
  }));
  const bar = (key: string) => (
    <Bar
      key={key}
      isAnimationActive="auto"
      animationDuration={220}
      animationBegin={0}
      dataKey={key}
      fill={`var(--color-${key})`}
      radius={3}
      maxBarSize={24}
    />
  );
  return (
    <Card className="h-full min-w-0">
      <CardHeader>
        <CardTitle>Andamento Mensile</CardTitle>
        {o.analysis ? (
          <CardAction>
            <Tabs
              value={view}
              onValueChange={(value) => setView(value as 'cash' | 'billing')}
            >
              <TabsList>
                <TabsTrigger value="cash">Cassa</TabsTrigger>
                <TabsTrigger value="billing">Fatturazione</TabsTrigger>
              </TabsList>
            </Tabs>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent>
        {!o.analysis ? (
          <p className="mb-3 text-sm text-muted-foreground">
            Incassato e risultato non disponibili senza dati Fatture in Cloud.
          </p>
        ) : null}
        <ChartContainer
          config={config}
          className="aspect-auto h-80 w-full [&_.recharts-surface]:cursor-pointer"
        >
          <ComposedChart
            accessibilityLayer
            data={data}
            margin={{ top: 12, right: 8, left: 0, bottom: 0 }}
            onClick={(state, event) => {
              const month = Number(state?.activeTooltipIndex) + 1;
              if (!Number.isInteger(month) || month < 1 || month > 12) return;
              // Same rules as the timeline: Shift+click extends, clicking the only month clears.
              if (event?.shiftKey && range)
                onSelect({
                  from: Math.min(range.from, month),
                  to: Math.max(range.to, month),
                });
              else
                onSelect(
                  range?.from === month && range.to === month
                    ? undefined
                    : { from: month, to: month },
                );
            }}
          >
            <CartesianGrid vertical={false} />
            {range ? (
              <ReferenceArea
                x1={shortMonths[range.from - 1]}
                x2={shortMonths[range.to - 1]}
                fill="var(--primary)"
                fillOpacity={0.08}
                ifOverflow="extendDomain"
              />
            ) : null}
            <XAxis dataKey="label" axisLine={false} tickLine={false} />
            <YAxis
              width={70}
              tickFormatter={compactEuro}
              axisLine={false}
              tickLine={false}
            />
            <ReferenceLine y={0} stroke="var(--border)" />
            <ChartTooltip
              content={
                <ChartTooltipContent
                  formatter={(value, name) => (
                    <>
                      <span>{config[String(name)]?.label}</span>
                      <span className="ml-auto tabular-nums">
                        {eur(String(value))}
                      </span>
                    </>
                  )}
                />
              }
            />
            <ChartLegend
              content={<ChartLegendContent className="flex-wrap" />}
            />
            {billing
              ? [bar('issued'), bar('collected')]
              : [o.analysis ? bar('collected') : null, bar('bank')]}
            {!billing && o.analysis ? (
              <Line
                isAnimationActive="auto"
                animationDuration={220}
                animationBegin={0}
                dataKey="margin"
                stroke="var(--color-margin)"
                strokeWidth={2}
                strokeDasharray="5 3"
                dot={false}
              />
            ) : null}
          </ComposedChart>
        </ChartContainer>
      </CardContent>
    </Card>
  );
}

// Collected = outflows + what is left; for the whole year, what is left splits into taxes to pay + net.
function Breakdown({
  overview: o,
  range,
}: {
  overview: FinancialOverview;
  range?: MonthRange;
}) {
  const {
    collectedRevenue: collected,
    bankExpenses: bank,
    marginAfterOutflows: margin,
    taxesToPay: reserve,
    net,
  } = periodTotals(o, range);
  if (collected === undefined || margin === undefined) return null;
  if (!d(collected).gt(0) || d(margin).lt(0))
    return (
      <Card className="h-full min-w-0">
        <CardHeader>
          <CardDescription>Ripartizione</CardDescription>
          <CardTitle className="text-2xl font-semibold tracking-tight tabular-nums">
            {eur(collected)}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p role="status" className="text-sm">
            {!d(collected).gt(0)
              ? 'Nessun incasso nel periodo.'
              : `Le uscite superano l’incassato di ${eur(money(d(margin).neg()))}.`}
          </p>
        </CardContent>
      </Card>
    );
  const split = reserve !== undefined && net !== undefined && d(net).gte(0);
  const bankSegment = {
    label: 'Uscite dai Conti',
    value: Number(bank),
    display: eur(bank),
    color: 'var(--muted-foreground)',
  };
  return (
    <BreakdownBar
      title="Ripartizione"
      total={eur(collected)}
      description={
        reserve !== undefined && !split
          ? `Le imposte da versare superano quanto resta: netto ${eur(net!)}.`
          : undefined
      }
      segments={
        split
          ? [
              bankSegment,
              {
                label: 'Imposte da Versare',
                value: Number(reserve),
                display: eur(reserve),
                color: 'var(--chart-4)',
              },
              {
                label: 'Netto Disponibile',
                value: Number(net),
                display: eur(net!),
                color: 'var(--chart-1)',
              },
            ]
          : [
              bankSegment,
              {
                label: 'Netto Disponibile',
                value: Number(margin),
                display: eur(margin),
                color: 'var(--chart-1)',
              },
            ]
      }
    />
  );
}

function AccountsCard({
  overview: o,
  range,
  onOpen,
}: {
  overview: FinancialOverview;
  range?: MonthRange;
  onOpen: (target: DetailTarget) => void;
}) {
  const rows = o.outflows.filter((row) => inMonthRange(row.date, range));
  const accounts = [...new Set(rows.map((row) => row.account))]
    .map((account) => {
      const own = rows.filter((row) => row.account === account);
      return {
        account,
        count: own.length,
        amount: sumMoney(own.map((row) => row.amount)),
        taxes: sumMoney(
          own.filter((row) => row.isTax).map((row) => row.amount),
        ),
      };
    })
    .sort((a, b) => d(b.amount).cmp(a.amount));
  const max = Math.max(...accounts.map((row) => Number(row.amount)), 1);
  const width = (value: string) => `${(Number(value) / max) * 100}%`;
  return (
    <Card className="h-full min-w-0">
      <CardHeader>
        <CardTitle>Uscite per Conto</CardTitle>
        <CardAction className="flex items-center gap-3 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-muted-foreground" />
            Altre uscite
          </span>
          <span className="flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-chart-4" />
            Imposte
          </span>
        </CardAction>
      </CardHeader>
      <CardContent>
        {accounts.length ? (
          <ul className="space-y-1">
            {accounts.map((row) => (
              <li key={row.account}>
                <button
                  type="button"
                  aria-label={`Uscite ${row.account}: apri il dettaglio`}
                  onClick={() =>
                    onOpen({ tab: 'outflows', account: row.account })
                  }
                  className="w-full space-y-1.5 rounded-md p-2 text-left transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <span className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="font-medium">{row.account}</span>
                    <span className="font-semibold tabular-nums">
                      {eur(row.amount)}
                    </span>
                  </span>
                  <span
                    aria-hidden="true"
                    className="flex h-2 overflow-hidden rounded-full bg-muted"
                  >
                    <span
                      className="h-full bg-muted-foreground"
                      style={{
                        width: width(money(d(row.amount).minus(row.taxes))),
                      }}
                    />
                    <span
                      className="h-full bg-chart-4"
                      style={{ width: width(row.taxes) }}
                    />
                  </span>
                  <span className="block text-xs text-muted-foreground tabular-nums">
                    {row.count} {row.count === 1 ? 'movimento' : 'movimenti'}
                    {d(row.taxes).gt(0) ? ` · imposte ${eur(row.taxes)}` : ''}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            Nessuna uscita nel periodo.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function AnnualFlow({
  overview,
  range,
}: {
  overview: FinancialOverview;
  range?: MonthRange;
}) {
  const flow = useMemo(
    () => buildFinancialOverviewFlow(overview, range),
    [overview, range],
  );
  const flowCard = useRef<HTMLDivElement>(null);
  const flowArea = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [fullscreenHeight, setFullscreenHeight] = useState(480);
  const [fullscreenError, setFullscreenError] = useState('');
  useEffect(() => {
    const sync = () =>
      setFullscreen(document.fullscreenElement === flowCard.current);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);
  useEffect(() => {
    if (!fullscreen || !flowArea.current) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry)
        setFullscreenHeight(Math.max(1, Math.floor(entry.contentRect.height)));
    });
    observer.observe(flowArea.current);
    return () => observer.disconnect();
  }, [fullscreen]);
  const toggleFullscreen = async () => {
    setFullscreenError('');
    try {
      if (document.fullscreenElement === flowCard.current)
        await document.exitFullscreen();
      else await flowCard.current?.requestFullscreen();
    } catch {
      setFullscreenError(
        'Impossibile attivare la modalità a pieno schermo. Riprova.',
      );
    }
  };
  return (
    <Card
      ref={flowCard}
      className={`min-w-0 ${fullscreen ? 'h-screen w-screen rounded-none' : ''}`}
    >
      <CardHeader className="shrink-0">
        <CardTitle>Flusso Finanziario</CardTitle>
        <CardAction>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={
              fullscreen ? 'Esci da pieno schermo' : 'Apri a pieno schermo'
            }
            title={
              fullscreen
                ? 'Esci da pieno schermo (Esc)'
                : 'Apri a pieno schermo'
            }
            aria-pressed={fullscreen}
            onClick={() => void toggleFullscreen()}
          >
            {fullscreen ? <Minimize2 /> : <Maximize2 />}
          </Button>
        </CardAction>
        {fullscreenError ? (
          <p role="alert" className="text-sm text-destructive">
            {fullscreenError}
          </p>
        ) : null}
      </CardHeader>
      <CardContent
        className={`flex min-w-0 flex-col gap-4 overflow-hidden ${fullscreen ? 'min-h-0 flex-1' : ''}`}
      >
        {flow.links.length ? (
          <div ref={flowArea} className={fullscreen ? 'min-h-0 flex-1' : ''}>
            <MoneyFlowChart
              flow={flow}
              height={fullscreen ? fullscreenHeight : 480}
              fitToContainer
              label="Ripartizione degli incassi annuali tra uscite, risultato di cassa e disponibilità"
            />
          </div>
        ) : null}
        {flow.message ? (
          <p className="shrink-0 text-sm text-muted-foreground">
            {flow.message}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function FinancialOverviewDashboard({
  overview,
  snapshot,
  today,
  title,
  actions,
  onFiscalCorrection,
  correctionDisabled,
}: {
  overview: FinancialOverview;
  snapshot?: FicFinancialSnapshot;
  today?: string;
  /** Left side of the toolbar row (company and sync status). */
  title?: ReactNode;
  /** Right side of the toolbar row, after the period selector. */
  actions?: ReactNode;
} & FiscalCorrectionControls) {
  const [range, setRange] = useState<MonthRange>();
  // In history: the mouse back button closes the detail (see useHistoryState).
  const [detail, setDetail] = useHistoryState<DetailTarget | undefined>(
    'financialDetail',
    undefined,
  );
  // Category totals from the period's outflows: a parent counts each movement once, children included.
  const periodOutflows = overview.outflows.filter((row) =>
    inMonthRange(row.date, range),
  );
  const categories = [
    ...overview.bankSummary.categories.map((category) => {
      const ids = new Set([
        category.id,
        ...category.children.map((child) => child.id),
      ]);
      return {
        key: category.id,
        name: category.name,
        amount: sumMoney(
          periodOutflows
            .filter((row) => row.categoryIds.some((id) => ids.has(id)))
            .map((row) => row.amount),
        ),
      };
    }),
    {
      key: 'uncategorized',
      name: 'Senza categoria',
      amount: sumMoney(
        periodOutflows
          .filter((row) => !row.categoryIds.length)
          .map((row) => row.amount),
      ),
    },
  ]
    .filter((row) => d(row.amount).gt(0))
    .sort((a, b) => d(b.amount).cmp(a.amount))
    .slice(0, 10);
  return (
    <div className="min-w-0 space-y-4">
      {/* Company left, timeline centred over the KPIs, sync right. */}
      <div className="grid items-center gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,34rem)_minmax(0,1fr)]">
        <div className="flex min-w-0 items-center gap-3">
          {detail ? (
            <>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setDetail(undefined)}
              >
                <ArrowLeft aria-hidden="true" />
                Panoramica
              </Button>
              <h2 className="truncate text-lg font-semibold">
                Dettagli e Documenti
              </h2>
            </>
          ) : (
            title
          )}
        </div>
        <PeriodTimeline
          year={overview.year}
          range={range}
          onChange={setRange}
        />
        <div className="flex justify-end">{actions}</div>
      </div>
      {detail ? (
        <FinancialDetails
          overview={overview}
          range={range}
          target={detail}
          onOpen={setDetail}
          snapshot={snapshot}
          today={today}
        />
      ) : (
        <>
          <section
            aria-label="Indicatori principali"
            className="grid min-w-0 gap-4"
          >
            <FlowKpis overview={overview} range={range} onOpen={setDetail} />
            <div className="grid min-w-0 items-stretch gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)]">
              <MonthlyChart
                overview={overview}
                range={range}
                onSelect={setRange}
              />
              <FiscalPanel
                overview={overview}
                onOpen={setDetail}
                onFiscalCorrection={onFiscalCorrection}
                correctionDisabled={correctionDisabled}
              />
            </div>
          </section>
          <div className="grid min-w-0 items-stretch gap-4 xl:grid-cols-2">
            <Breakdown overview={overview} range={range} />
            <AccountsCard
              overview={overview}
              range={range}
              onOpen={setDetail}
            />
          </div>
          <AnnualFlow overview={overview} range={range} />
          {overview.analysis ? (
            <FinancialCharts
              analysis={overview.analysis}
              bankCategories={categories}
              range={range}
              today={overview.today}
            />
          ) : null}
        </>
      )}
    </div>
  );
}
