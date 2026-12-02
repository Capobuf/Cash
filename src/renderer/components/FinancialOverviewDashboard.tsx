import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  Landmark,
  Maximize2,
  Minimize2,
  ReceiptText,
  Scale,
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
import type { FicFinancialSnapshot } from '../../domain/model';
import { d, money, sumMoney } from '../../domain/decimal';
import { Badge } from '@/components/ui/badge';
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
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { FinancialCharts } from '@/components/FinancialDashboard';
import {
  FinancialDetails,
  monthNames,
  type DetailTarget,
} from '@/components/FinancialDetails';
import { eur, formatNumber } from '@/lib/format';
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

/** Flow KPIs of the selected period: billing, collections, outflows, cash result. */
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
    marginAfterOutflows: result,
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
  const resultTrend = a
    ? trend(o.monthly.map((row) => Number(row.marginAfterOutflows ?? 0)))
    : undefined;
  return (
    <StatGroup>
      <StatCard
        emptyValue="Non disponibile"
        title="Fatturato"
        icon={ReceiptText}
        value={issued === undefined ? undefined : eur(issued)}
        help="Fatture emesse in Fatture in Cloud nel periodo, per data del documento e importo lordo. Le note di credito non sono sottratte."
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
        help="Pagamenti registrati in Fatture in Cloud con data di pagamento nel periodo, anche su fatture di anni precedenti."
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
        help="Addebiti di tutti i conti per data del movimento, imposte versate incluse. Movimenti esclusi e accrediti non sono conteggiati."
        onOpen={() => onOpen({ tab: 'outflows' })}
      >
        <p className="tabular-nums">
          di cui Imposte Versate{' '}
          <span className="font-semibold text-foreground">
            {eur(paidTaxes)}
          </span>
        </p>
        {bankTrend ? <Sparkline values={bankTrend} /> : null}
      </StatCard>
      <StatCard
        emptyValue="Non disponibile"
        title="Risultato di Cassa"
        icon={Scale}
        tone={negative(result) ? 'destructive' : 'default'}
        value={result === undefined ? undefined : eur(result)}
        help="Incassato − Uscite dai conti del periodo. Le imposte versate sono già nelle uscite; quelle da versare no. Non è un utile economico né il saldo dei conti."
        onOpen={() => onOpen({ tab: 'composition' })}
      >
        {negative(result) ? (
          <p className="text-destructive">Uscite superiori agli incassi</p>
        ) : null}
        {result === undefined ? (
          <p>Serve la sincronizzazione Fatture in Cloud.</p>
        ) : null}
        {resultTrend ? <Sparkline values={resultTrend} /> : null}
      </StatCard>
    </StatGroup>
  );
}

/** Annual stock KPIs at today's date: they ignore the selected months. */
function FiscalKpis({
  overview: o,
  onOpen,
  onFiscalCorrection,
  correctionDisabled,
}: {
  overview: FinancialOverview;
  onOpen: (target: DetailTarget) => void;
} & FiscalCorrectionControls) {
  const { total, paid, excess } = o.fiscalSituation;
  return (
    <StatGroup title={`Fiscalità ${o.year}`} stacked className="h-full">
      <StatCard
        emptyValue="Non disponibile"
        title="Imposte da Versare"
        icon={Landmark}
        value={o.fiscalReserve === undefined ? undefined : eur(o.fiscalReserve)}
        help={`Totale versamenti ${o.year} indicato dal commercialista − imposte già versate dai conti. Valore annuale alla data odierna.`}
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
      </StatCard>
      <StatCard
        emptyValue="Non disponibile"
        title="Disponibilità Stimata"
        icon={WalletCards}
        tone={negative(o.estimatedAvailability) ? 'destructive' : 'primary'}
        value={
          o.estimatedAvailability === undefined
            ? undefined
            : eur(o.estimatedAvailability)
        }
        help={`Risultato di cassa ${o.year} − imposte ancora da versare. È una stima: non è il saldo dei conti e non considera saldo iniziale né altri impegni futuri.`}
        onOpen={() => onOpen({ tab: 'composition' })}
      >
        {negative(o.estimatedAvailability) ? (
          <Badge variant="destructive">Disavanzo</Badge>
        ) : null}
        {o.estimatedAvailability !== undefined &&
        o.marginAfterOutflows !== undefined &&
        o.fiscalReserve !== undefined ? (
          <dl className="space-y-1 tabular-nums">
            <div className="flex justify-between gap-3">
              <dt>Risultato di cassa</dt>
              <dd>{eur(o.marginAfterOutflows)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt>− Imposte da versare</dt>
              <dd>{eur(o.fiscalReserve)}</dd>
            </div>
          </dl>
        ) : null}
        {o.estimatedAvailability === undefined ? (
          <p>
            {o.fiscalPaymentUnavailableReason ??
              'Mancano i dati necessari per determinare la disponibilità.'}
          </p>
        ) : null}
      </StatCard>
    </StatGroup>
  );
}

const cashConfig = {
  collected: { label: 'Incassato', color: 'var(--chart-1)' },
  bank: { label: 'Uscite dai conti', color: 'var(--muted-foreground)' },
  margin: { label: 'Risultato di cassa', color: 'var(--foreground)' },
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
        <CardTitle>Andamento Mensile · {o.year}</CardTitle>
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

// Collected = bank outflows + cash result; the result splits into fiscal remainder + availability.
function CollectedBreakdown({ overview: o }: { overview: FinancialOverview }) {
  const collected = o.collectedRevenue;
  const margin = o.marginAfterOutflows;
  if (collected === undefined || margin === undefined) return null;
  const title = `Come si Ripartisce l’Incassato ${o.year}`;
  if (!d(collected).gt(0) || d(margin).lt(0))
    return (
      <Card className="h-full min-w-0">
        <CardHeader>
          <CardDescription>{title}</CardDescription>
          <CardTitle className="text-2xl font-semibold tracking-tight tabular-nums">
            {eur(collected)}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p role="status" className="text-sm">
            {!d(collected).gt(0)
              ? 'Nessun incasso nell’anno: non c’è un totale da ripartire.'
              : `Le uscite dai conti (${eur(o.bankExpenses)}) superano l’incassato di ${eur(money(d(margin).neg()))}: nessuna ripartizione positiva da rappresentare.`}
          </p>
        </CardContent>
      </Card>
    );
  const reserve = o.fiscalReserve;
  const available = o.estimatedAvailability;
  const split =
    reserve !== undefined && available !== undefined && d(available).gte(0);
  const bankSegment = {
    label: 'Uscite dai Conti',
    value: Number(o.bankExpenses),
    display: eur(o.bankExpenses),
    color: 'var(--muted-foreground)',
  };
  return (
    <BreakdownBar
      title={title}
      total={eur(collected)}
      description={
        split
          ? undefined
          : reserve === undefined
            ? o.fiscalPaymentUnavailableReason
            : `Le imposte da versare (${eur(reserve)}) superano il risultato di cassa: disavanzo stimato ${eur(money(d(available ?? '0').neg()))}.`
      }
      segments={
        split
          ? [
              bankSegment,
              {
                label: 'Imposte da Versare',
                value: Number(reserve),
                display: eur(reserve!),
                color: 'var(--chart-4)',
              },
              {
                label: 'Disponibilità Stimata',
                value: Number(available),
                display: eur(available!),
                color: 'var(--chart-1)',
              },
            ]
          : [
              bankSegment,
              {
                label: 'Risultato di Cassa',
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
    .sort()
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
    });
  const open = (account?: string) => onOpen({ tab: 'outflows', account });
  return (
    <Card className="h-full min-w-0">
      <CardHeader>
        <CardTitle>Uscite per Conto</CardTitle>
      </CardHeader>
      <CardContent>
        {accounts.length ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Conto</TableHead>
                <TableHead className="text-right">Movimenti</TableHead>
                <TableHead className="text-right">Uscite</TableHead>
                <TableHead className="text-right">di cui Imposte</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {accounts.map((row) => (
                <TableRow
                  key={row.account}
                  tabIndex={0}
                  aria-label={`Uscite ${row.account}: apri il dettaglio`}
                  className="cursor-pointer"
                  onClick={() => open(row.account)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      open(row.account);
                    }
                  }}
                >
                  <TableCell className="font-medium">{row.account}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {row.count}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {eur(row.amount)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {eur(row.taxes)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
            {accounts.length > 1 ? (
              <TableFooter>
                <TableRow
                  tabIndex={0}
                  aria-label="Uscite di tutti i conti: apri il dettaglio"
                  className="cursor-pointer"
                  onClick={() => open()}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      open();
                    }
                  }}
                >
                  <TableCell>Totale</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {rows.length}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {eur(sumMoney(rows.map((row) => row.amount)))}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {eur(
                      sumMoney(
                        rows
                          .filter((row) => row.isTax)
                          .map((row) => row.amount),
                      ),
                    )}
                  </TableCell>
                </TableRow>
              </TableFooter>
            ) : null}
          </Table>
        ) : (
          <p className="text-sm text-muted-foreground">
            Nessuna uscita nel periodo.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function AnnualFlow({ overview }: { overview: FinancialOverview }) {
  const flow = useMemo(() => buildFinancialOverviewFlow(overview), [overview]);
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
        <CardTitle>Flusso Finanziario · {overview.year}</CardTitle>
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
  const [detail, setDetail] = useState<DetailTarget>();
  const categories = [
    ...overview.bankSummary.categories.map((category) => ({
      key: category.id,
      name: category.name,
      amount: category.amount,
    })),
    {
      key: 'uncategorized',
      name: 'Senza categoria',
      amount: overview.bankSummary.uncategorized.amount,
    },
  ]
    .filter((row) => d(row.amount).gt(0))
    .sort((a, b) => d(b.amount).cmp(a.amount))
    .slice(0, 10);
  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center gap-3">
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
            <h2 className="text-lg font-semibold">Dettagli e Documenti</h2>
          </>
        ) : (
          title
        )}
        <div className="ml-auto flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2 sm:max-w-3xl [&>[role=group]]:flex-1">
          <PeriodTimeline
            year={overview.year}
            range={range}
            onChange={setRange}
          />
          {actions}
        </div>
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
              <FiscalKpis
                overview={overview}
                onOpen={setDetail}
                onFiscalCorrection={onFiscalCorrection}
                correctionDisabled={correctionDisabled}
              />
            </div>
          </section>
          <div className="grid min-w-0 items-stretch gap-4 xl:grid-cols-2">
            <CollectedBreakdown overview={overview} />
            <AccountsCard
              overview={overview}
              range={range}
              onOpen={setDetail}
            />
          </div>
          <AnnualFlow overview={overview} />
          {overview.analysis ? (
            <FinancialCharts
              analysis={overview.analysis}
              bankCategories={categories}
            />
          ) : null}
        </>
      )}
    </div>
  );
}
