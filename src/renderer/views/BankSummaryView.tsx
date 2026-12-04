import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  CalendarRange,
  Info,
  Maximize2,
  Minimize2,
  ReceiptText,
  Tags,
  WalletCards,
} from 'lucide-react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  ReferenceArea,
  ReferenceLine,
  XAxis,
  YAxis,
} from 'recharts';
import { cn } from 'cn';
import { Amount } from '@/components/Amount';
import { StatCard, StatGroup } from '@/components/StatCard';
import { completedMonthsTrend, Sparkline } from '@/components/Sparkline';
import { clickMonth, PeriodTimeline } from '@/components/PeriodTimeline';
import {
  monthNames,
  OutflowsTable,
  rangeLabel,
  type OutflowKind,
} from '@/components/FinancialDetails';
import { useHistoryState } from '@/hooks/use-history-state';
import { buildBankExpenseFlow } from '../../domain/bank-expense-flow';
import {
  calculateFinancialOverview,
  inMonthRange,
  outflowsByCategory,
  type FinancialOverview,
  type MonthRange,
} from '../../domain/financial-overview';
import { d, money, sumMoney } from '../../domain/decimal';
import { MoneyFlowChart } from '@/components/MoneyFlowChart';
import type { BankName, CashDocument } from '../../domain/model';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart';
import { dateIt, eur, formatNumber } from '@/lib/format';
import { bankBrands } from '@/lib/bank-brands';

type Outflows = FinancialOverview['outflows'];
/** Set while the Dettaglio spese tab is open, with the filters it was opened with. */
interface ExpenseDetail {
  kind?: OutflowKind;
  category?: string;
  /** Account label, as the outflows table shows it. */
  account?: string;
}

const compactEuro = (value: number) =>
  new Intl.NumberFormat('it-IT', {
    style: 'currency',
    currency: 'EUR',
    notation: 'compact',
    maximumFractionDigits: 0,
  }).format(value);
const shortMonths = monthNames.map((name) => name.slice(0, 3));
const share = (amount: string, total: string) =>
  d(total).gt(0) ? Number(d(amount).div(total).mul(100)) : 0;
const total = (rows: Outflows) => sumMoney(rows.map((row) => row.amount));
const accountKey = (accountId?: string) => accountId ?? 'none';
const byMonth = (rows: Outflows) =>
  Array.from({ length: 12 }, (_, index) =>
    Number(
      total(rows.filter((row) => Number(row.date.slice(5, 7)) === index + 1)),
    ),
  );

/** One account as a payment-card tile: what was spent there, its share and its trend. */
function AccountCard({
  label,
  bank,
  period,
  amount,
  count,
  share: percent,
  trend,
  balance,
  onOpen,
}: {
  label: string;
  bank?: BankName;
  /** Today's balance, when the account has one. */
  balance?: string;
  period: string;
  amount: string;
  count: number;
  share: number;
  trend?: number[];
  onOpen: () => void;
}) {
  const brand = bank ? bankBrands[bank] : undefined;
  return (
    <div
      className={cn(
        'relative isolate flex min-h-40 min-w-0 flex-col justify-between gap-3 overflow-hidden rounded-2xl p-5 shadow-sm transition-transform hover:-translate-y-0.5 has-[button:focus-visible]:outline-2 has-[button:focus-visible]:outline-offset-2 has-[button:focus-visible]:outline-ring motion-reduce:transition-none',
        brand?.card ?? 'border bg-card text-card-foreground',
      )}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -top-20 -right-16 -z-10 size-56 rounded-full bg-white/10 blur-2xl"
      />
      <div className="flex items-center justify-between gap-3">
        {brand ? (
          <img
            src={brand.logo}
            alt={label}
            className={cn('h-6 w-auto', brand.cardLogo)}
          />
        ) : (
          <span className="font-semibold">{label}</span>
        )}
        <span className="rounded-full bg-current/10 px-2 py-0.5 text-xs font-medium tabular-nums">
          {formatNumber(percent, 1)}%
        </span>
      </div>
      <div>
        <p className="text-xs opacity-70">Speso · {period}</p>
        <p className="text-3xl leading-tight font-semibold tracking-tight tabular-nums">
          {/* Stretched button: the whole card opens the account's movements. */}
          <button
            type="button"
            aria-label={`${label}: apri i movimenti`}
            onClick={onOpen}
            className="text-left outline-none after:absolute after:inset-0 after:cursor-pointer"
          >
            <Amount>{eur(amount)}</Amount>
          </button>
        </p>
        <p className="text-xs opacity-70 tabular-nums">
          {count} {count === 1 ? 'movimento' : 'movimenti'}
        </p>
        {balance !== undefined ? (
          <p className="mt-2 flex items-baseline justify-between gap-3 border-t border-current/15 pt-2 text-xs tabular-nums">
            <span className="opacity-70">Saldo a oggi</span>
            <span className="text-sm font-semibold">
              <Amount>{eur(balance)}</Amount>
            </span>
          </p>
        ) : null}
      </div>
      {trend ? (
        <Sparkline values={trend} color={brand?.accent ?? 'var(--primary)'} />
      ) : null}
    </div>
  );
}

/** Quick account filter: «Tutti» or any subset of the accounts with outflows. */
function AccountFilter({
  accounts,
  selected,
  onChange,
}: {
  accounts: { key: string; label: string }[];
  selected?: string[];
  onChange: (selected: string[] | undefined) => void;
}) {
  const chip = (label: string, pressed: boolean, onClick: () => void) => (
    <Button
      key={label}
      type="button"
      size="sm"
      variant={pressed ? 'default' : 'ghost'}
      aria-pressed={pressed}
      onClick={onClick}
    >
      {label}
    </Button>
  );
  return (
    <div
      role="group"
      aria-label="Conti"
      className="flex flex-wrap items-center gap-1 rounded-lg bg-muted/50 p-0.5"
    >
      {chip('Tutti', !selected, () => onChange(undefined))}
      {accounts.map((account) => {
        const pressed = selected?.includes(account.key) ?? false;
        return chip(account.label, pressed, () => {
          const next = pressed
            ? selected!.filter((key) => key !== account.key)
            : [...(selected ?? []), account.key];
          // No account or every account is the same as «Tutti».
          onChange(
            next.length && next.length < accounts.length ? next : undefined,
          );
        });
      })}
    </div>
  );
}

const monthlyConfig = {
  outflows: { label: 'Spese', color: 'var(--primary)' },
  earned: { label: 'Guadagnato', color: 'var(--chart-1)' },
} satisfies ChartConfig;

/** Monthly spending; the option adds what was earned for comparison. */
function MonthlyChart({
  overview: o,
  rows,
  lastMonth,
  range,
  onSelect,
}: {
  overview: FinancialOverview;
  /** The year's outflows of the selected accounts. */
  rows: Outflows;
  lastMonth: number;
  range?: MonthRange;
  onSelect: (range: MonthRange | undefined) => void;
}) {
  const [view, setView] = useState<'outflows' | 'earned'>('outflows');
  const compare = view === 'earned' && o.analysis !== undefined;
  const data = o.monthly.map((row, index) => {
    const month = index + 1;
    const spent = total(
      rows.filter((outflow) => Number(outflow.date.slice(5, 7)) === month),
    );
    // A month not reached yet, with nothing in it, has no data: empty, not zero.
    const empty = month > lastMonth && d(spent).isZero();
    return {
      label: shortMonths[index],
      outflows: empty ? null : Number(spent),
      // Earned = collected − taxes paid in the month, from every account.
      earned:
        empty || row.collectedRevenue === undefined
          ? null
          : Number(d(row.collectedRevenue).minus(row.paidTaxes)),
    };
  });
  const elapsed = Math.min(lastMonth, 12);
  const average = elapsed
    ? Number(
        d(
          total(rows.filter((row) => Number(row.date.slice(5, 7)) <= elapsed)),
        ).div(elapsed),
      )
    : undefined;
  const bar = (key: keyof typeof monthlyConfig) => (
    <Bar
      key={key}
      isAnimationActive="auto"
      animationDuration={220}
      animationBegin={0}
      dataKey={key}
      fill={`var(--color-${key})`}
      radius={3}
      maxBarSize={compare ? 20 : 32}
    />
  );
  return (
    <Card className="h-full min-w-0">
      <CardHeader>
        <CardTitle>Andamento Mensile</CardTitle>
        {compare ? (
          <CardDescription>
            Guadagnato = incassato − imposte versate nel mese, su tutti i conti
          </CardDescription>
        ) : null}
        {o.analysis ? (
          <CardAction>
            <Tabs
              value={view}
              onValueChange={(value) => setView(value as typeof view)}
            >
              <TabsList>
                <TabsTrigger value="outflows">Spese</TabsTrigger>
                <TabsTrigger value="earned">Con Guadagnato</TabsTrigger>
              </TabsList>
            </Tabs>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent>
        <ChartContainer
          config={monthlyConfig}
          className="aspect-auto h-72 w-full [&_.recharts-surface]:cursor-pointer"
        >
          <ComposedChart
            accessibilityLayer
            data={data}
            margin={{ top: 12, right: 8, left: 0, bottom: 0 }}
            onClick={(state, event) => {
              const month = Number(state?.activeTooltipIndex) + 1;
              if (!Number.isInteger(month) || month < 1 || month > 12) return;
              onSelect(clickMonth(range, month, Boolean(event?.shiftKey)));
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
            {!compare && average !== undefined ? (
              <ReferenceLine
                y={average}
                stroke="var(--muted-foreground)"
                strokeDasharray="4 4"
                label={{
                  value: `Media ${compactEuro(average)}`,
                  position: 'insideTopRight',
                  fill: 'var(--muted-foreground)',
                  fontSize: 11,
                }}
              />
            ) : null}
            <ChartTooltip
              content={
                <ChartTooltipContent
                  formatter={(value, name) => (
                    <>
                      <span>
                        {
                          monthlyConfig[name as keyof typeof monthlyConfig]
                            ?.label
                        }
                      </span>
                      <span className="ml-auto tabular-nums">
                        <Amount>{eur(String(value))}</Amount>
                      </span>
                    </>
                  )}
                />
              }
            />
            {compare ? <ChartLegend content={<ChartLegendContent />} /> : null}
            {compare ? bar('earned') : null}
            {bar('outflows')}
          </ComposedChart>
        </ChartContainer>
      </CardContent>
    </Card>
  );
}

/** «Dove Spendo»: categories ranked by amount, bar length = share of the period total. */
function CategoryRanking({
  rows,
  categories,
  onOpen,
}: {
  rows: Outflows;
  categories: FinancialOverview['bankSummary']['categories'];
  onOpen: (detail: ExpenseDetail) => void;
}) {
  const helpId = useId();
  const [expanded, setExpanded] = useState(false);
  const periodTotal = total(rows);
  const ranking = outflowsByCategory(categories, rows);
  const visible = expanded ? ranking : ranking.slice(0, 8);
  return (
    <Card className="h-full min-w-0">
      <CardHeader>
        <CardTitle>Dove Spendo</CardTitle>
        <CardAction>
          <Tooltip>
            <TooltipTrigger
              aria-describedby={helpId}
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Perché i totali delle categorie non sono sommabili"
                />
              }
            >
              <Info aria-hidden="true" />
            </TooltipTrigger>
            <TooltipContent id={helpId} role="tooltip">
              Barre e percentuali sono la quota sul totale delle spese del
              periodo. Una spesa con più categorie compare in ciascuna e le
              sottocategorie sono incluse nel padre: le quote possono superare
              il 100%.
            </TooltipContent>
          </Tooltip>
        </CardAction>
        <CardDescription>
          Totali non sommabili tra categorie · quota sul totale di{' '}
          <Amount>{eur(periodTotal)}</Amount>
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {visible.length ? (
          <ul className="space-y-1">
            {visible.map((row) => {
              const percent = share(row.amount, periodTotal);
              const uncategorized = row.key === 'uncategorized';
              return (
                <li key={row.key}>
                  <button
                    type="button"
                    aria-label={`${row.name}: apri i movimenti`}
                    onClick={() =>
                      onOpen(
                        uncategorized
                          ? { kind: 'uncategorized' }
                          : { category: row.key },
                      )
                    }
                    className="w-full space-y-1.5 rounded-md p-2 text-left transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <span className="flex items-baseline justify-between gap-3 text-sm">
                      <span
                        className={cn(
                          'min-w-0 truncate font-medium',
                          uncategorized && 'text-muted-foreground italic',
                        )}
                      >
                        {row.name}
                      </span>
                      <span className="shrink-0 tabular-nums">
                        <span className="font-semibold">
                          <Amount>{eur(row.amount)}</Amount>
                        </span>
                        <span className="ml-2 inline-block w-12 text-right text-muted-foreground">
                          {formatNumber(percent, 1)}%
                        </span>
                      </span>
                    </span>
                    <span
                      aria-hidden="true"
                      className="block h-2 overflow-hidden rounded-full bg-muted"
                    >
                      <span
                        className={cn(
                          'block h-full rounded-full',
                          uncategorized ? 'bg-muted-foreground' : 'bg-primary',
                        )}
                        style={{ width: `${Math.min(100, percent)}%` }}
                      />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            Nessuna spesa nel periodo.
          </p>
        )}
        {ranking.length > 8 ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setExpanded(!expanded)}
          >
            {expanded
              ? 'Mostra le prime 8'
              : `Mostra tutte (${ranking.length})`}
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}

/** «Ultime Spese»: what was spent most recently, with the way to the full list. */
function LatestExpenses({
  rows,
  onOpenAll,
}: {
  rows: Outflows;
  onOpenAll: () => void;
}) {
  const latest = [...rows]
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 7);
  return (
    <Card className="h-full min-w-0">
      <CardHeader>
        <CardTitle>Ultime Spese</CardTitle>
        <CardAction>
          <Button variant="ghost" size="sm" onClick={onOpenAll}>
            Vedi tutte
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        {latest.length ? (
          <ul className="divide-y">
            {latest.map((row) => (
              <li
                key={row.id}
                className="flex items-center justify-between gap-3 py-2 text-sm"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium">{row.description}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {dateIt(row.date)} · {row.account}
                    {' · '}
                    {row.categories.join(', ') || 'Senza categoria'}
                  </p>
                </div>
                <span className="shrink-0 font-semibold tabular-nums">
                  <Amount>{eur(row.amount)}</Amount>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            Nessuna spesa nel periodo.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

/** Flow outflows → categories → subcategories of the filtered movements, counted once. */
function ExpenseFlow({
  doc,
  year,
  title,
}: {
  doc: CashDocument;
  year: number;
  title: string;
}) {
  const flowHelpId = useId();
  const flow = useMemo(() => buildBankExpenseFlow(doc, year), [doc, year]);
  const leafCount = flow.nodes.filter(
    (_, index) => !flow.links.some((link) => link.source === index),
  ).length;
  const flowCard = useRef<HTMLDivElement>(null);
  const flowContent = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [fullscreenHeight, setFullscreenHeight] = useState(720);
  const [fullscreenError, setFullscreenError] = useState('');
  useEffect(() => {
    const sync = () =>
      setFullscreen(document.fullscreenElement === flowCard.current);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);
  useEffect(() => {
    if (!fullscreen || !flowContent.current) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry)
        setFullscreenHeight(Math.max(1, Math.floor(entry.contentRect.height)));
    });
    observer.observe(flowContent.current);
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
  const flowHeight = fullscreen ? fullscreenHeight : 720;
  const flowLayoutHeight = Math.max(flowHeight, leafCount * 64 + 48);
  return (
    <Card
      ref={flowCard}
      className={`min-w-0 ${fullscreen ? 'h-screen w-screen rounded-none' : ''}`}
    >
      <CardHeader>
        <CardTitle>Flusso delle Spese · {title}</CardTitle>
        <CardAction>
          <Tooltip>
            <TooltipTrigger
              aria-describedby={flowHelpId}
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Come leggere il flusso delle spese"
                />
              }
            >
              <Info aria-hidden="true" />
            </TooltipTrigger>
            <TooltipContent id={flowHelpId} role="tooltip">
              Ogni spesa è conteggiata una sola volta. Le spese assegnate a più
              categorie confluiscono nel ramo “Più categorie”. Sono incluse le
              categorie automatiche. Le altezze sono compresse perché le voci
              piccole restino leggibili: fanno fede gli importi.
            </TooltipContent>
          </Tooltip>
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
        <CardDescription>
          Uscite → categorie → sottocategorie · conteggio unico
        </CardDescription>
        {fullscreenError ? (
          <p role="alert" className="text-sm text-destructive">
            {fullscreenError}
          </p>
        ) : null}
      </CardHeader>
      <CardContent
        ref={flowContent}
        className={fullscreen ? 'min-h-0 flex-1' : undefined}
      >
        {flow.links.length ? (
          <MoneyFlowChart
            flow={flow}
            // Outside fullscreen the card grows with the branches instead of scrolling inside.
            height={fullscreen ? flowHeight : flowLayoutHeight}
            layoutHeight={flowLayoutHeight}
            minWidth={720}
            nodePadding={32}
            compress
            label="Ripartizione delle spese per categoria e sottocategoria, senza duplicazioni"
          />
        ) : (
          <p className="py-8 text-center text-sm text-muted-foreground">
            Nessuna spesa da rappresentare nel periodo.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function ExpenseSummary({
  doc,
  overview: o,
}: {
  doc: CashDocument;
  overview: FinancialOverview;
}) {
  const [range, setRange] = useState<MonthRange>();
  const [selected, setSelected] = useState<string[]>();
  // In history: the mouse back button returns from Dettaglio spese (see useHistoryState).
  const [detail, setDetail] = useHistoryState<ExpenseDetail | undefined>(
    'expenseDetail',
    undefined,
  );
  const accounts = [
    ...new Map(
      o.outflows.map((row) => [accountKey(row.accountId), row.account]),
    ),
  ]
    .map(([key, label]) => ({ key, label }))
    .sort((a, b) => a.label.localeCompare(b.label, 'it'));
  const inAccounts = (accountId?: string) =>
    !selected || selected.includes(accountKey(accountId));
  const yearRows = o.outflows.filter((row) => inAccounts(row.accountId));
  const rows = yearRows.filter((row) => inMonthRange(row.date, range));
  const periodTotal = total(rows);
  const taxes = total(rows.filter((row) => row.isTax));
  const todayYear = Number(o.today.slice(0, 4));
  const lastMonth =
    o.year < todayYear
      ? 12
      : o.year === todayYear
        ? Number(o.today.slice(5, 7))
        : 0;
  // Months of the period already started: the current one counts as a whole month.
  const months = Math.max(
    0,
    Math.min(range?.to ?? 12, lastMonth) - (range?.from ?? 1) + 1,
  );
  const top = outflowsByCategory(o.bankSummary.categories, rows).find(
    (row) => row.key !== 'uncategorized',
  );
  const largest = rows.reduce<Outflows[number] | undefined>(
    (max, row) => (!max || d(row.amount).gt(max.amount) ? row : max),
    undefined,
  );
  const monthly = byMonth(yearRows);
  const trend = yearRows.length
    ? completedMonthsTrend(monthly, o.year)
    : undefined;
  // Average up to each month: how the monthly average evolved through the year.
  let running = 0;
  const averageTrend = yearRows.length
    ? completedMonthsTrend(
        monthly.map((value, index) => (running += value) / (index + 1)),
        o.year,
      )
    : undefined;
  const bankOf = (accountId?: string) =>
    doc.bankAccounts.find((account) => account.id === accountId)?.bank;
  const flowDoc = useMemo(
    () => ({
      ...doc,
      bankExpenses: doc.bankExpenses.filter(
        (expense) =>
          inMonthRange(expense.date, range) &&
          (!selected || selected.includes(accountKey(expense.accountId))),
      ),
    }),
    [doc, range, selected],
  );
  const period = rangeLabel(o.year, range);
  return (
    <div className="min-w-0 space-y-4">
      {/* Tabs left, timeline centred over the KPIs, accounts right. */}
      <div className="grid items-center gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,34rem)_minmax(0,1fr)]">
        <Tabs
          value={detail ? 'movements' : 'summary'}
          onValueChange={(value) =>
            setDetail(value === 'movements' ? {} : undefined)
          }
        >
          <TabsList>
            <TabsTrigger value="summary">Riepilogo</TabsTrigger>
            <TabsTrigger value="movements">Dettaglio spese</TabsTrigger>
          </TabsList>
        </Tabs>
        <PeriodTimeline year={o.year} range={range} onChange={setRange} />
        <div className="flex lg:justify-end">
          {accounts.length > 1 ? (
            <AccountFilter
              accounts={accounts}
              selected={selected}
              onChange={setSelected}
            />
          ) : null}
        </div>
      </div>
      {detail ? (
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Dettaglio spese · {period}</CardTitle>
          </CardHeader>
          <CardContent>
            <OutflowsTable
              key={`${detail.kind}:${detail.category}:${detail.account}`}
              rows={rows}
              categories={o.bankSummary.categories}
              initialKind={detail.kind}
              initialCategory={detail.category}
              initialAccount={detail.account}
            />
          </CardContent>
        </Card>
      ) : (
        <>
          <StatGroup>
            <StatCard
              title="Spese Totali"
              icon={WalletCards}
              tone="primary"
              value={eur(periodTotal)}
              help="Tutte le uscite dei conti selezionati incluse nei conteggi, ognuna una sola volta. Entrate e movimenti esclusi non contano."
              onOpen={() => setDetail({})}
              className="bg-primary/5"
            >
              <p className="tabular-nums">
                {rows.length} {rows.length === 1 ? 'movimento' : 'movimenti'}
                {d(taxes).gt(0) ? (
                  <>
                    {' '}
                    · di cui imposte <Amount>{eur(taxes)}</Amount>
                  </>
                ) : null}
              </p>
              {trend ? <Sparkline values={trend} /> : null}
            </StatCard>
            <StatCard
              emptyValue="Non disponibile"
              title="Media Mensile"
              icon={CalendarRange}
              value={
                months ? eur(money(d(periodTotal).div(months))) : undefined
              }
              help="Spese del periodo divise per i mesi già iniziati: il mese in corso conta come intero. Il grafico mostra la media dell’anno mese dopo mese."
            >
              {averageTrend ? <Sparkline values={averageTrend} /> : null}
            </StatCard>
            <StatCard
              title="Categoria Principale"
              icon={Tags}
              value={top?.name}
              help="La categoria con più spesa nel periodo, sottocategorie incluse."
              onOpen={top ? () => setDetail({ category: top.key }) : undefined}
            >
              {top ? (
                <p className="tabular-nums">
                  <Amount>{eur(top.amount)}</Amount> ·{' '}
                  {formatNumber(share(top.amount, periodTotal), 1)}% delle spese
                </p>
              ) : null}
            </StatCard>
            <StatCard
              title="Spesa Più Alta"
              icon={ReceiptText}
              value={largest ? eur(largest.amount) : undefined}
            >
              {largest ? (
                <p className="truncate" title={largest.description}>
                  {dateIt(largest.date)} · {largest.description}
                </p>
              ) : null}
            </StatCard>
          </StatGroup>
          {!rows.length ? (
            <p className="text-sm text-muted-foreground">
              Nessuna spesa inclusa nei conteggi per periodo e conti scelti.
              Puoi gestire le esclusioni o importare un file XLSX o CSV dalla
              pagina Movimenti.
            </p>
          ) : null}
          <div className="grid min-w-0 items-stretch gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)]">
            <MonthlyChart
              overview={o}
              rows={yearRows}
              lastMonth={lastMonth}
              range={range}
              onSelect={setRange}
            />
            <section
              aria-label="Spese per conto"
              className="grid min-w-0 gap-4 sm:grid-cols-2 xl:grid-cols-1 xl:auto-rows-fr"
            >
              {accounts
                .filter(
                  (account) => !selected || selected.includes(account.key),
                )
                .map((account) => {
                  const own = (list: Outflows) =>
                    list.filter(
                      (row) => accountKey(row.accountId) === account.key,
                    );
                  const accountRows = own(rows);
                  return (
                    <AccountCard
                      key={account.key}
                      label={account.label}
                      bank={bankOf(account.key)}
                      balance={
                        o.balances.find(
                          (row) => row.bank === bankOf(account.key),
                        )?.amount
                      }
                      period={period}
                      amount={total(accountRows)}
                      count={accountRows.length}
                      share={share(total(accountRows), periodTotal)}
                      trend={completedMonthsTrend(
                        byMonth(own(yearRows)),
                        o.year,
                      )}
                      onOpen={() => setDetail({ account: account.label })}
                    />
                  );
                })}
            </section>
          </div>
          <div className="grid min-w-0 items-stretch gap-4 xl:grid-cols-2">
            <CategoryRanking
              rows={rows}
              categories={o.bankSummary.categories}
              onOpen={setDetail}
            />
            <LatestExpenses rows={rows} onOpenAll={() => setDetail({})} />
          </div>
          <ExpenseFlow doc={flowDoc} year={o.year} title={period} />
        </>
      )}
    </div>
  );
}

export function BankSummaryView({
  doc,
  year,
}: {
  doc: CashDocument;
  year: number | undefined;
}) {
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  // Same overview as Situazione finanziaria: outflows and collections share one source.
  const overview = useMemo(
    () =>
      year === undefined
        ? undefined
        : calculateFinancialOverview(doc, year, today),
    [doc, year, today],
  );
  return overview ? (
    <ExpenseSummary doc={doc} overview={overview} />
  ) : (
    <p className="text-sm text-muted-foreground">
      Nessun anno disponibile. Importa un movimento bancario o aggiungi un
      profilo annuale.
    </p>
  );
}
