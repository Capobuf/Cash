import { useId, useMemo } from 'react';
import { StatCard } from '@/components/StatCard';
import {
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Clock3,
  FileText,
  FilePlus2,
  Info,
  ReceiptText,
  Settings2,
  WalletCards,
} from 'lucide-react';
import { calculateProfile } from '../../domain/calculations';
import { calculateFinancialOverview } from '../../domain/financial-overview';
import { quoteTitle } from '../../domain/quotes';
import { createManualProfile, type CashDocument } from '../../domain/model';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from '@/components/ui/item';
import { Progress } from '@/components/ui/progress';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { dateIt, eur, formatNumber, hours, workdays } from '@/lib/format';
import type { AppState } from '../state';

export function DashboardView({
  doc,
  year,
  appState,
  onEditProfile,
  onOpenQuote,
  onNewQuote,
  onOpenQuotes,
  onOpenFinancial,
}: {
  doc: CashDocument;
  year: number;
  appState: AppState;
  onEditProfile: (id: string) => void;
  onOpenQuote: (id: string) => void;
  onNewQuote: () => void;
  onOpenQuotes?: () => void;
  onOpenFinancial?: () => void;
}) {
  const hourlyHelpId = useId();
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  // Same source as Panoramica finanziaria: progress needs a Fatture in Cloud snapshot.
  const analysis = useMemo(
    () =>
      doc.financialSnapshot
        ? calculateFinancialOverview(doc, year, today).analysis
        : undefined,
    [doc, year, today],
  );
  const profile = doc.profiles.find((entry) => entry.year === year);
  const calculated = profile?.confirmed
    ? calculateProfile(profile, doc.businessCosts)
    : undefined;
  const values = calculated?.ok ? calculated.value : undefined;
  const dayMinutes = Math.round(Number(profile?.capacity.hoursPerDay) * 60);
  const recentQuotes = doc.quotes.slice(-6).reverse();
  const latestQuote = recentQuotes[0];
  const profileStatus = !profile
    ? 'Profilo annuale mancante'
    : !profile.confirmed
      ? 'Profilo da verificare'
      : !values
        ? 'Calcolo non disponibile'
        : 'Profilo confermato';
  const unavailableNote = !profile
    ? 'Crea il profilo annuale per calcolare il tuo riferimento economico.'
    : !profile.confirmed
      ? 'Verifica e conferma il profilo prima di usare le proiezioni.'
      : calculated && !calculated.ok
        ? calculated.error.message
        : '';
  const editProfile = () => {
    if (profile) {
      onEditProfile(profile.id);
      return;
    }
    const created = createManualProfile(year);
    if (!appState.mutate((document) => document.profiles.push(created))) return;
    onEditProfile(created.id);
  };
  const missing = [
    !doc.settings.fuelTerritory
      ? 'Configura il territorio carburanti'
      : undefined,
    !doc.sites.length ? 'Aggiungi una sede per le trasferte' : undefined,
    !doc.vehicles.length ? 'Aggiungi un veicolo per le trasferte' : undefined,
  ].filter((entry): entry is string => Boolean(entry));

  return (
    <div className="min-w-0 space-y-5">
      <Card className="dashboard-hero dashboard-enter [--card-spacing:--spacing(5)] xl:[--card-spacing:--spacing(6)]">
        <CardContent className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] xl:items-center xl:gap-8">
          <div className="dashboard-enter dashboard-intro min-w-0">
            <p className="flex items-center gap-2 text-xs font-semibold tracking-widest uppercase">
              <span
                className="size-2 rounded-full bg-primary"
                aria-hidden="true"
              />
              Cash · Il tuo spazio di preventivazione
            </p>
            <h2 className="mt-5 text-3xl leading-tight font-semibold tracking-tight 2xl:text-4xl">
              Il tuo lavoro.
              <br />
              Il suo valore.
            </h2>
            <p className="mt-4 max-w-lg text-sm leading-relaxed text-foreground/75">
              Tempi, spese e trasferte per valutare il tuo lavoro. Il prezzo
              finale lo scegli tu.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Button size="lg" className="h-11 px-4" onClick={onNewQuote}>
                <FilePlus2 aria-hidden="true" />
                Nuovo preventivo
              </Button>
              {latestQuote ? (
                <Button
                  size="lg"
                  variant="outline"
                  className="h-11 gap-2 bg-card/80 px-4"
                  onClick={() => onOpenQuote(latestQuote.id)}
                >
                  Riprendi il lavoro
                  <ArrowRight
                    aria-hidden="true"
                    className="transition-transform duration-200 motion-safe:group-hover/button:translate-x-0.5"
                  />
                </Button>
              ) : null}
            </div>
          </div>
          <div className="dashboard-enter dashboard-value min-w-0 rounded-xl border border-border bg-card/90 p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1">
                <p className="text-sm font-medium">Valore orario obiettivo</p>
                <Tooltip>
                  <TooltipTrigger
                    aria-describedby={hourlyHelpId}
                    render={
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Come interpretare il valore orario"
                      />
                    }
                  >
                    <Info aria-hidden="true" />
                  </TooltipTrigger>
                  <TooltipContent id={hourlyHelpId} role="tooltip">
                    Il valore da generare per ogni ora dedicata ai clienti. Un
                    riferimento economico, non una tariffa obbligatoria.
                  </TooltipContent>
                </Tooltip>
              </div>
              <Badge variant="secondary">{year}</Badge>
            </div>
            <p className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1 tabular-nums">
              <span className="min-w-0 text-4xl font-semibold tracking-tight break-all 2xl:text-5xl">
                {values ? formatNumber(values.hourlyTarget, 2) : '—'}
              </span>
              <span className="text-lg font-medium text-card-foreground/75">
                €/h
              </span>
            </p>
            {!values ? (
              <p className="mt-3 text-sm leading-relaxed text-card-foreground/75">
                {unavailableNote}
              </p>
            ) : null}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t pt-3">
              <span className="flex items-center gap-2 text-xs font-medium">
                {values ? (
                  <CheckCircle2
                    className="size-4 text-primary"
                    aria-hidden="true"
                  />
                ) : (
                  <AlertTriangle className="size-4" aria-hidden="true" />
                )}
                {profileStatus}
              </span>
              {!values ? (
                <Button variant="outline" size="sm" onClick={editProfile}>
                  {profile ? 'Verifica profilo' : `Crea profilo ${year}`}
                  <ArrowRight aria-hidden="true" />
                </Button>
              ) : null}
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="dashboard-metrics grid grid-cols-1 gap-4 lg:grid-cols-3">
        <StatCard
          className="dashboard-enter"
          icon={WalletCards}
          title="Fatturato obiettivo"
          value={profile ? eur(profile.revenueTarget) : undefined}
          tone="primary"
        >
          {!profile ? (
            <p>Profilo non configurato</p>
          ) : !profile.confirmed ? (
            <p>Obiettivo del profilo da verificare</p>
          ) : null}
          {analysis?.percentIssuedVsTarget !== undefined ? (
            <TargetRow
              label="Emesso"
              amount={eur(analysis.issuedRevenue)}
              percent={analysis.percentIssuedVsTarget}
            />
          ) : null}
          {analysis?.percentCollectedVsTarget !== undefined ? (
            <TargetRow
              label="Incassato"
              amount={eur(analysis.collectedRevenue)}
              percent={analysis.percentCollectedVsTarget}
            />
          ) : null}
        </StatCard>
        <StatCard
          className="dashboard-enter"
          icon={CheckCircle2}
          title="Netto fiscale stimato"
          value={
            values?.fiscalNet !== undefined ? eur(values.fiscalNet) : undefined
          }
          help={
            values?.fiscalNet !== undefined
              ? 'Stima interna non contabile'
              : undefined
          }
        >
          {values && values.fiscalNet === undefined ? (
            <p>Proiezione fiscale non disponibile</p>
          ) : null}
        </StatCard>
        <StatCard
          className="dashboard-enter"
          icon={Clock3}
          title="Capacità cliente"
          value={
            values
              ? workdays(values.availableClientMinutes, dayMinutes)
              : undefined
          }
          help={
            values
              ? `Giornate da ${hours(dayMinutes)}: ${hours(values.availableClientMinutes)} per i clienti su ${values.availableDays} giorni disponibili`
              : undefined
          }
        >
          {values ? (
            <>
              <Progress
                aria-label="Giorni lavorativi disponibili"
                value={
                  values.theoreticalWorkdays
                    ? (values.availableDays / values.theoreticalWorkdays) * 100
                    : 0
                }
              />
              <p>
                {values.availableDays} di {values.theoreticalWorkdays} giorni
                lavorativi disponibili
              </p>
            </>
          ) : null}
        </StatCard>
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.55fr)_minmax(320px,.65fr)]">
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Preventivi recenti</CardTitle>
            <CardDescription>Gli ultimi sei preventivi creati.</CardDescription>
            {onOpenQuotes && doc.quotes.length ? (
              <CardAction>
                <Button variant="ghost" size="sm" onClick={onOpenQuotes}>
                  Tutti i preventivi
                  <ArrowRight aria-hidden="true" />
                </Button>
              </CardAction>
            ) : null}
          </CardHeader>
          <CardContent>
            {doc.quotes.length ? (
              <ItemGroup className="gap-1">
                {recentQuotes.map((quote) => (
                  <Item
                    key={quote.id}
                    size="sm"
                    className="hover:bg-muted/50"
                    render={
                      <button
                        type="button"
                        aria-label={`Apri ${quoteTitle(quote)} del ${dateIt(quote.date)}`}
                        onClick={() => onOpenQuote(quote.id)}
                      />
                    }
                  >
                    <ItemMedia
                      variant="icon"
                      className="size-9 rounded-lg bg-secondary text-secondary-foreground"
                    >
                      <FileText aria-hidden="true" />
                    </ItemMedia>
                    <ItemContent className="min-w-0 text-left">
                      <ItemTitle className="line-clamp-1">
                        {quoteTitle(quote)}
                      </ItemTitle>
                      <ItemDescription className="line-clamp-1">
                        {quote.client?.displayName ?? 'Nessun cliente'} ·{' '}
                        {dateIt(quote.date)}
                      </ItemDescription>
                    </ItemContent>
                    <ItemActions>
                      <Badge variant="outline" className="tabular-nums">
                        {quote.items.length}{' '}
                        {quote.items.length === 1 ? 'voce' : 'voci'}
                      </Badge>
                      <ChevronRight
                        aria-hidden="true"
                        className="size-4 text-muted-foreground"
                      />
                    </ItemActions>
                  </Item>
                ))}
              </ItemGroup>
            ) : (
              <div className="grid min-h-44 place-items-center rounded-lg border border-dashed bg-muted/30 p-5 text-center">
                <div className="max-w-sm">
                  <span className="mx-auto mb-4 grid size-11 place-items-center rounded-lg bg-secondary text-secondary-foreground">
                    <FileText className="size-5" aria-hidden="true" />
                  </span>
                  <p className="font-medium">Nessun preventivo</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Il primo preventivo può partire vuoto o da un template.
                  </p>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <div className="space-y-4">
          {analysis ? (
            <StatCard
              title="Da incassare"
              icon={ReceiptText}
              tone={
                analysis.overdueInvoiceCount > 0 ? 'destructive' : 'default'
              }
              value={eur(analysis.outstandingRevenue)}
              action={
                onOpenFinancial ? (
                  <Button variant="ghost" size="sm" onClick={onOpenFinancial}>
                    Panoramica finanziaria
                    <ArrowRight aria-hidden="true" />
                  </Button>
                ) : undefined
              }
            >
              <p className="tabular-nums">
                {analysis.outstandingInvoiceCount}{' '}
                {analysis.outstandingInvoiceCount === 1
                  ? 'fattura aperta'
                  : 'fatture aperte'}
              </p>
              {analysis.overdueInvoiceCount > 0 ? (
                <p className="flex items-center justify-between gap-3 border-t pt-2 text-destructive">
                  <span className="inline-flex items-center gap-1.5">
                    <CircleAlert aria-hidden="true" className="size-3.5" />
                    {analysis.overdueInvoiceCount}{' '}
                    {analysis.overdueInvoiceCount === 1 ? 'scaduta' : 'scadute'}
                  </span>
                  <span className="font-semibold tabular-nums">
                    {eur(analysis.overdueRevenue)}
                  </span>
                </p>
              ) : null}
            </StatCard>
          ) : null}
          <Card>
            <CardHeader>
              <div>
                <CardTitle className="flex flex-wrap items-center gap-2">
                  <CalendarDays className="size-4" aria-hidden="true" />
                  Profilo annuale
                </CardTitle>
                <CardDescription>
                  {profile
                    ? `Revisione ${profile.revision}`
                    : 'Nessun profilo annuale'}
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <SmallMetric
                  label="Disponibile stimato"
                  value={eur(values?.availableIncome)}
                />
                <SmallMetric
                  label="Costi aziendali annui"
                  value={eur(values?.annualBusinessCosts)}
                />
              </div>
              {profile ? (
                <Button
                  className="w-full"
                  variant="outline"
                  onClick={() => onEditProfile(profile.id)}
                >
                  <Settings2 aria-hidden="true" />
                  {profile.confirmed ? 'Modifica profilo' : 'Verifica profilo'}
                </Button>
              ) : null}
              {values?.warnings.length ? (
                <Alert>
                  <AlertTriangle aria-hidden="true" />
                  <AlertTitle>Indicazioni sul profilo</AlertTitle>
                  <AlertDescription>
                    <ul className="list-disc space-y-1 pl-4">
                      {values.warnings.map((warning) => (
                        <li key={warning}>{warning}</li>
                      ))}
                    </ul>
                  </AlertDescription>
                </Alert>
              ) : null}
            </CardContent>
          </Card>
          {missing.length ? (
            <Alert>
              <AlertTriangle />
              <AlertTitle>
                {missing.length} configurazioni da completare
              </AlertTitle>
              <AlertDescription>
                <ul className="mt-1 list-disc space-y-1 pl-4">
                  {missing.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </AlertDescription>
            </Alert>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function SmallMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border bg-muted/30 p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 font-semibold break-words tabular-nums">{value}</p>
    </div>
  );
}

function TargetRow({
  label,
  amount,
  percent,
}: {
  label: string;
  amount: string;
  percent: string;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <span>
          {label} <span className="text-foreground tabular-nums">{amount}</span>
        </span>
        <span className="tabular-nums">{formatNumber(percent, 0)}%</span>
      </div>
      <Progress
        aria-label={`${label} rispetto all’obiettivo`}
        value={Math.min(100, Number(percent))}
      />
    </div>
  );
}
