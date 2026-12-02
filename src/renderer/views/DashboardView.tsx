import { useId, useMemo, type ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  ChevronRight,
  FileText,
  FilePlus2,
  Info,
  Settings2,
  Users,
} from 'lucide-react';
import { AsciiHero } from '@/components/AsciiHero';
import { Sparkline } from '@/components/Sparkline';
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
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { dateIt, eur, formatNumber, hours, workdays } from '@/lib/format';
import type { AppState } from '../state';
import type { View } from '../types';

export function DashboardView({
  doc,
  year,
  appState,
  onEditProfile,
  onOpenQuote,
  onNewQuote,
  onNavigate,
}: {
  doc: CashDocument;
  year: number;
  appState: AppState;
  onEditProfile: (id: string) => void;
  onOpenQuote: (id: string) => void;
  onNewQuote: () => void;
  onNavigate?: (view: View) => void;
}) {
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  // Same source as Panoramica finanziaria and Riepilogo spese: no duplicated totals.
  const overview = useMemo(
    () => calculateFinancialOverview(doc, year, today),
    [doc, year, today],
  );
  const analysis = overview.analysis;
  const bank = overview.bankSummary;
  // Trends cover completed months only: a partial month would read as a drop.
  const elapsedMonths =
    year < now.getFullYear()
      ? 12
      : year === now.getFullYear()
        ? now.getMonth()
        : 0;
  const trend = (values: number[]) =>
    elapsedMonths > 1 ? values.slice(0, elapsedMonths) : undefined;
  const issuedTrend = analysis
    ? trend(
        analysis.monthly.map((_, index) =>
          analysis.monthly
            .slice(0, index + 1)
            .reduce((sum, month) => sum + Number(month.issuedRevenue), 0),
        ),
      )
    : undefined;
  const collectedTrend = analysis
    ? trend(analysis.monthly.map((month) => Number(month.collectedRevenue)))
    : undefined;
  const expenseTrend = bank.count
    ? trend(bank.monthly.map((month) => Number(month.amount)))
    : undefined;

  const profile = doc.profiles.find((entry) => entry.year === year);
  const calculated = profile?.confirmed
    ? calculateProfile(profile, doc.businessCosts)
    : undefined;
  const values = calculated?.ok ? calculated.value : undefined;
  const dayMinutes = Math.round(Number(profile?.capacity.hoursPerDay) * 60);
  const recentQuotes = doc.quotes.slice(-6).reverse();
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
  const open = (view: View, label: string) =>
    onNavigate ? (
      <Button variant="ghost" size="sm" onClick={() => onNavigate(view)}>
        {label}
        <ArrowRight aria-hidden="true" />
      </Button>
    ) : null;

  return (
    <div className="dashboard-glass relative isolate min-w-0 space-y-4">
      <AsciiHero />

      <div className="dashboard-enter grid items-start gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(320px,1fr)]">
        <div className="min-w-0 space-y-4">
          <Card className="min-w-0">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                Profilo Annuale <Badge variant="secondary">{year}</Badge>
              </CardTitle>
              <CardDescription>
                {profile
                  ? `${profileStatus} · Revisione ${profile.revision}`
                  : profileStatus}
              </CardDescription>
              <CardAction>
                <Button variant="outline" size="sm" onClick={editProfile}>
                  <Settings2 aria-hidden="true" />
                  {!profile
                    ? `Crea profilo ${year}`
                    : profile.confirmed
                      ? 'Modifica profilo'
                      : 'Verifica profilo'}
                </Button>
              </CardAction>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid divide-y rounded-lg border sm:grid-cols-3 sm:divide-x sm:divide-y-0">
                <HourlyTarget
                  value={
                    values ? formatNumber(values.hourlyTarget, 2) : undefined
                  }
                />
                <Metric
                  title="Fatturato Obiettivo"
                  value={profile ? eur(profile.revenueTarget) : undefined}
                >
                  {!profile ? (
                    <p>Profilo non configurato</p>
                  ) : !profile.confirmed ? (
                    <p>Obiettivo del profilo da verificare</p>
                  ) : null}
                  {analysis?.percentIssuedVsTarget !== undefined ? (
                    <p className="tabular-nums">
                      Emesso {eur(analysis.issuedRevenue)} ·{' '}
                      {formatNumber(analysis.percentIssuedVsTarget, 0)}%
                    </p>
                  ) : null}
                  {issuedTrend &&
                  analysis?.percentIssuedVsTarget !== undefined ? (
                    <Sparkline values={issuedTrend} />
                  ) : null}
                </Metric>
                <Metric
                  title="Capacità Cliente"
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
                    <p className="tabular-nums">
                      {values.availableDays} di {values.theoreticalWorkdays}{' '}
                      giorni lavorativi disponibili
                    </p>
                  ) : null}
                </Metric>
              </div>
              {!values && unavailableNote ? (
                <p className="text-sm text-muted-foreground">
                  {unavailableNote}
                </p>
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

          <Card className="min-w-0">
            <CardHeader>
              <CardTitle>Preventivi Recenti</CardTitle>
              <CardDescription>
                Gli ultimi sei preventivi creati.
              </CardDescription>
              <CardAction className="flex gap-1">
                {doc.quotes.length
                  ? open('quotes', 'Tutti i preventivi')
                  : null}
                <Button size="sm" onClick={onNewQuote}>
                  <FilePlus2 aria-hidden="true" />
                  Nuovo preventivo
                </Button>
              </CardAction>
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
                <div className="grid min-h-32 place-items-center rounded-lg border border-dashed bg-muted/30 p-5 text-center">
                  <div className="max-w-sm">
                    <p className="font-medium">Nessun preventivo</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Il primo preventivo può partire vuoto o da un template.
                    </p>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="min-w-0 space-y-4">
          <Card className="min-w-0">
            <CardHeader>
              <CardTitle>Panoramica Finanziaria</CardTitle>
              <CardDescription>Incassato {year}</CardDescription>
              <CardAction>{open('financial-analysis', 'Apri')}</CardAction>
            </CardHeader>
            <CardContent className="space-y-2 text-sm text-muted-foreground">
              {analysis ? (
                <>
                  <p className="text-2xl font-semibold tracking-tight text-foreground tabular-nums">
                    {eur(overview.collectedRevenue)}
                  </p>
                  <p className="tabular-nums">
                    Emesso {eur(overview.issuedRevenue)}
                  </p>
                  {collectedTrend ? (
                    <Sparkline values={collectedTrend} />
                  ) : null}
                </>
              ) : (
                <p>{overview.fiscalUnavailableReason}</p>
              )}
            </CardContent>
          </Card>

          <Card className="min-w-0">
            <CardHeader>
              <CardTitle>Spese</CardTitle>
              <CardDescription>Uscite dal conto {year}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-sm text-muted-foreground">
              {bank.count ? (
                <>
                  <p className="text-2xl font-semibold tracking-tight text-foreground tabular-nums">
                    {eur(bank.total)}
                  </p>
                  <p className="tabular-nums">
                    {bank.count} {bank.count === 1 ? 'movimento' : 'movimenti'}
                    {bank.uncategorized.count
                      ? ` · ${bank.uncategorized.count} da categorizzare`
                      : ''}
                  </p>
                  {expenseTrend ? <Sparkline values={expenseTrend} /> : null}
                </>
              ) : (
                <p>Nessuna spesa importata per il {year}.</p>
              )}
            </CardContent>
            {onNavigate ? (
              <CardFooter className="flex-wrap gap-1">
                {open('bank-summary', 'Riepilogo')}
                {open('bank-movements', 'Movimenti')}
                {open('bank-categories', 'Categorie')}
              </CardFooter>
            ) : null}
          </Card>

          {onNavigate ? (
            <Card className="min-w-0">
              <CardHeader>
                <CardTitle>Accessi Rapidi</CardTitle>
              </CardHeader>
              <CardContent>
                <ItemGroup className="gap-1">
                  <QuickLink
                    icon={<Users aria-hidden="true" />}
                    title="Clienti"
                    description="Clienti Fatture in Cloud e sedi"
                    onClick={() => onNavigate('clients')}
                  />
                  <QuickLink
                    icon={<BookOpen aria-hidden="true" />}
                    title="Catalogo"
                    description={`${doc.catalog.templates.length} template · ${doc.catalog.subItems.length} sottovoci`}
                    onClick={() => onNavigate('catalog')}
                  />
                </ItemGroup>
              </CardContent>
            </Card>
          ) : null}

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

function Metric({
  title,
  value,
  help,
  unit,
  children,
}: {
  title: ReactNode;
  value?: string;
  help?: string;
  unit?: string;
  children?: ReactNode;
}) {
  const helpId = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1 p-4">
      <div className="text-sm font-medium text-muted-foreground">
        {help ? (
          <Tooltip>
            <TooltipTrigger
              aria-describedby={helpId}
              className="cursor-help rounded-sm text-left underline decoration-muted-foreground/50 decoration-dotted underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
            >
              {title}
            </TooltipTrigger>
            <TooltipContent id={helpId} role="tooltip">
              {help}
            </TooltipContent>
          </Tooltip>
        ) : (
          title
        )}
      </div>
      <p className="flex flex-wrap items-baseline gap-x-1.5 leading-tight tabular-nums">
        {value === undefined ? (
          <span className="text-base text-muted-foreground">—</span>
        ) : (
          <>
            <span className="text-2xl font-semibold tracking-tight wrap-anywhere">
              {value}
            </span>
            {unit ? (
              <span className="text-sm font-medium text-muted-foreground">
                {unit}
              </span>
            ) : null}
          </>
        )}
      </p>
      <div className="mt-auto space-y-2 pt-1 text-xs text-muted-foreground">
        {children}
      </div>
    </div>
  );
}

function HourlyTarget({ value }: { value?: string }) {
  const helpId = useId();
  return (
    <Metric
      value={value}
      unit="€/h"
      title={
        <span className="flex items-center gap-1">
          Valore Orario Obiettivo
          <Tooltip>
            <TooltipTrigger
              aria-describedby={helpId}
              render={
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Come interpretare il valore orario"
                />
              }
            >
              <Info aria-hidden="true" />
            </TooltipTrigger>
            <TooltipContent id={helpId} role="tooltip">
              Il valore da generare per ogni ora dedicata ai clienti. Un
              riferimento economico, non una tariffa obbligatoria.
            </TooltipContent>
          </Tooltip>
        </span>
      }
    />
  );
}

function QuickLink({
  icon,
  title,
  description,
  onClick,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  onClick: () => void;
}) {
  return (
    <Item
      size="sm"
      className="hover:bg-muted/50"
      render={<button type="button" onClick={onClick} />}
    >
      <ItemMedia
        variant="icon"
        className="size-9 rounded-lg bg-secondary text-secondary-foreground"
      >
        {icon}
      </ItemMedia>
      <ItemContent className="min-w-0 text-left">
        <ItemTitle>{title}</ItemTitle>
        <ItemDescription className="line-clamp-1">
          {description}
        </ItemDescription>
      </ItemContent>
      <ItemActions>
        <ChevronRight
          aria-hidden="true"
          className="size-4 text-muted-foreground"
        />
      </ItemActions>
    </Item>
  );
}
