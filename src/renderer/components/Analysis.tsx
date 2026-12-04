import { AlertCircle, Clock3, Gauge, ReceiptText } from 'lucide-react';
import type { calculateItem, calculateQuote } from '../../domain/calculations';
import { d } from '../../domain/decimal';
import type { calculatePocket } from '../../domain/real-need';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { PartialBadge } from '@/components/PartialBadge';
import type { PartialMetric } from '@/lib/quote-analysis-navigation';
import { eur, formatNumber, hours } from '@/lib/format';

type AnalysisValue =
  ReturnType<typeof calculateItem> | ReturnType<typeof calculateQuote>;

export function Analysis({
  value,
  chosenPrice,
  compact = false,
  totals = false,
  floor,
  pocket,
  onShowMissing,
}: {
  value: AnalysisValue;
  chosenPrice?: string;
  compact?: boolean;
  totals?: boolean;
  /** Totals only: the value at the rate that just covers the real need. */
  floor?: string;
  /** Totals only: what the chosen price leaves after expenses, contributions and tax. */
  pocket?: ReturnType<typeof calculatePocket>;
  onShowMissing?: (metric: PartialMetric) => void;
}) {
  const selected =
    'chosenPartial' in value
      ? value.chosenTotal
      : (value.chosenPrice ?? chosenPrice);
  if (totals)
    return (
      // Sticky on wide screens; the opaque wrapper hides rows scrolling through the gap under the card.
      <div className="lg:sticky lg:bottom-0 lg:z-10 lg:bg-background lg:pb-3">
        <section
          data-quote-totals
          aria-label="Analisi economica"
          className="min-w-0 overflow-hidden rounded-xl border bg-card shadow-lg"
        >
          <h3 className="sr-only">Totali preventivo</h3>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 px-5 py-4 sm:grid-cols-3 lg:grid-cols-[repeat(4,minmax(0,1fr))_minmax(11rem,auto)] lg:items-center">
            <TotalMetric
              label="Tempo"
              value={hours(value.minutes)}
              partial={value.minutes !== undefined && value.minutesPartial}
              note={
                value.coherentMinutes !== undefined
                  ? `Tempo coerente ${hours(value.coherentMinutes)}`
                  : undefined
              }
              onShowMissing={() => onShowMissing?.('minutes')}
            />
            <TotalMetric
              label="Spese"
              value={eur(value.expenses)}
              partial={value.expenses !== undefined && value.expensesPartial}
              onShowMissing={() => onShowMissing?.('expenses')}
            />
            <TotalMetric
              label="Valore teorico"
              value={eur(value.theoreticalValue)}
              partial={value.theoreticalPartial}
              missing={
                value.theoreticalValue === undefined
                  ? 'Non calcolabile'
                  : undefined
              }
              onShowMissing={() => onShowMissing?.('theoretical')}
            />
            <div className="min-w-0 space-y-1">
              <dt className="text-xs text-muted-foreground">Resa prevista</dt>
              <dd className="text-lg font-semibold tracking-tight tabular-nums">
                {value.yieldPerHour !== undefined
                  ? `${eur(value.yieldPerHour)}/h`
                  : '—'}
              </dd>
              {value.deviationPercent !== undefined ? (
                <dd>
                  <Badge
                    variant="outline"
                    className={
                      Number(value.deviationPercent) >= 0
                        ? 'border-primary/40 bg-primary/10 text-primary'
                        : 'border-destructive/40 bg-destructive/10 text-destructive'
                    }
                  >
                    {Number(value.deviationPercent) >= 0 ? '+' : ''}
                    {formatNumber(value.deviationPercent, 2)}% ·{' '}
                    {Number(value.deviationPercent) >= 0
                      ? 'Sopra obiettivo'
                      : 'Sotto obiettivo'}
                  </Badge>
                </dd>
              ) : null}
            </div>
            <TotalMetric
              label="Prezzo scelto"
              emphasized
              value={eur(selected)}
              partial={'chosenPartial' in value && value.chosenPartial}
              missing={selected === undefined ? 'Non inserito' : undefined}
              onShowMissing={() => onShowMissing?.('chosen')}
            />
          </dl>
          {floor !== undefined || pocket ? (
            <p
              data-quote-pocket
              className="flex flex-wrap gap-x-5 gap-y-1 border-t px-5 py-3 text-sm text-muted-foreground tabular-nums"
            >
              {floor !== undefined ? (
                <span
                  className={
                    selected !== undefined && d(selected).lt(floor)
                      ? 'text-destructive'
                      : undefined
                  }
                >
                  Pavimento{' '}
                  <strong className="font-semibold">{eur(floor)}</strong>
                  {selected !== undefined && d(selected).lt(floor)
                    ? ' · prezzo sotto il fabbisogno'
                    : ''}
                </span>
              ) : null}
              {pocket ? (
                <>
                  <span>
                    Contributi e imposta{' '}
                    <strong className="font-semibold text-foreground">
                      {eur(pocket.taxes)}
                    </strong>
                  </span>
                  <span>
                    Netto in tasca{' '}
                    <strong className="font-semibold text-foreground">
                      {eur(pocket.net)}
                    </strong>
                  </span>
                  {pocket.weeks !== undefined ? (
                    <span>
                      Copre{' '}
                      <strong className="font-semibold text-foreground">
                        {formatNumber(pocket.weeks, 1)} settimane
                      </strong>{' '}
                      di spese
                    </span>
                  ) : null}
                </>
              ) : null}
            </p>
          ) : null}
          {value.deficit ? (
            <p className="border-t px-5 py-3 text-sm text-destructive">
              Prezzo inferiore alle spese · Disavanzo previsto:{' '}
              {eur(value.deficit)}. Non esiste un tempo positivo coerente.
            </p>
          ) : null}
          {value.blockers.length ? (
            <details className="border-t px-5 py-3 text-xs text-muted-foreground">
              <summary className="cursor-pointer focus-visible:outline-2 focus-visible:outline-ring">
                Dati tecnici da completare ({value.blockers.length})
              </summary>
              <ul className="mt-2 list-disc space-y-1 pl-4">
                {value.blockers.map((blocker) => (
                  <li key={blocker}>{blocker}</li>
                ))}
              </ul>
            </details>
          ) : null}
        </section>
      </div>
    );
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <Metric
          label="Prezzo scelto"
          value={eur(selected)}
          emphasized
          onShowMissing={() => onShowMissing?.('chosen')}
          badge={
            'chosenPartial' in value && value.chosenPartial
              ? 'Parziale'
              : selected === undefined
                ? 'Non inserito'
                : undefined
          }
        />
        <Metric
          label="Valore teorico"
          value={eur(value.theoreticalValue)}
          onShowMissing={() => onShowMissing?.('theoretical')}
          badge={
            value.theoreticalPartial
              ? 'Parziale'
              : value.theoreticalValue === undefined
                ? 'Non calcolabile'
                : undefined
          }
        />
        <Metric
          label="Resa prevista"
          value={
            value.yieldPerHour !== undefined
              ? `${eur(value.yieldPerHour)}/h`
              : '—'
          }
          icon={Gauge}
        />
        <Metric
          label="Scostamento dall’obiettivo"
          value={
            value.deviationPercent !== undefined
              ? `${value.deviationPercent}%`
              : '—'
          }
          badge={
            value.deviationPercent !== undefined
              ? Number(value.deviationPercent) >= 0
                ? 'Sopra obiettivo'
                : 'Sotto obiettivo'
              : undefined
          }
        />
      </div>
      {!compact ? (
        <div className="grid grid-cols-3 gap-2 rounded-lg border bg-muted/20 p-3">
          <Secondary
            icon={Clock3}
            label="Tempo"
            value={hours(value.minutes)}
            partial={value.minutes !== undefined && value.minutesPartial}
            onShowMissing={() => onShowMissing?.('minutes')}
          />
          <Secondary
            icon={ReceiptText}
            label="Spese"
            value={eur(value.expenses)}
            partial={value.expenses !== undefined && value.expensesPartial}
            onShowMissing={() => onShowMissing?.('expenses')}
          />
          <Secondary
            icon={Clock3}
            label="Tempo coerente"
            value={hours(value.coherentMinutes)}
          />
        </div>
      ) : null}
      {value.deficit ? (
        <Alert variant="destructive">
          <AlertCircle />
          <AlertTitle>Prezzo inferiore alle spese</AlertTitle>
          <AlertDescription>
            Disavanzo previsto: {eur(value.deficit)}. Non esiste un tempo
            positivo coerente.
          </AlertDescription>
        </Alert>
      ) : null}
      {value.blockers.length ? (
        <Alert>
          <AlertCircle />
          <AlertTitle>Dati tecnici da completare</AlertTitle>
          <AlertDescription>
            <ul className="list-disc space-y-1 pl-4">
              {value.blockers.map((blocker) => (
                <li key={blocker}>{blocker}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}

function TotalMetric({
  label,
  value,
  partial,
  missing,
  note,
  onShowMissing,
  emphasized = false,
}: {
  label: string;
  value: string;
  partial?: boolean;
  missing?: string;
  note?: string;
  onShowMissing: () => void;
  emphasized?: boolean;
}) {
  return (
    <div
      className={`min-w-0 space-y-1 ${emphasized ? '-my-1 rounded-lg border border-primary/30 bg-primary/10 px-4 py-2.5' : ''}`}
    >
      <dt
        className={`text-xs ${emphasized ? 'font-medium' : 'text-muted-foreground'}`}
      >
        {label}
      </dt>
      <dd
        className={`font-semibold tracking-tight break-words tabular-nums ${emphasized ? 'text-2xl' : 'text-lg'}`}
      >
        {value}
      </dd>
      {partial ? (
        <dd>
          <PartialBadge label={label} onClick={onShowMissing} />
        </dd>
      ) : missing ? (
        <dd className="text-xs text-muted-foreground">{missing}</dd>
      ) : note ? (
        <dd className="text-xs text-muted-foreground tabular-nums">{note}</dd>
      ) : null}
    </div>
  );
}

function Metric({
  label,
  value,
  emphasized = false,
  icon: Icon,
  badge,
  onShowMissing,
}: {
  label: string;
  value: string;
  emphasized?: boolean;
  icon?: typeof Gauge;
  badge?: string;
  onShowMissing?: () => void;
}) {
  return (
    <div
      className={`rounded-lg border p-3 ${emphasized ? 'border-primary/30 bg-primary/10' : 'bg-card'}`}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">{label}</p>
        {Icon ? <Icon className="size-3.5 text-muted-foreground" /> : null}
      </div>
      <p className="mt-1 text-lg font-semibold tabular-nums">{value}</p>
      {badge === 'Parziale' ? (
        <PartialBadge className="mt-2" label={label} onClick={onShowMissing} />
      ) : badge ? (
        <Badge
          className="mt-2"
          variant={badge === 'Sopra obiettivo' ? 'secondary' : 'outline'}
        >
          {badge}
        </Badge>
      ) : null}
    </div>
  );
}
function Secondary({
  icon: Icon,
  label,
  value,
  partial = false,
  onShowMissing,
}: {
  icon: typeof Clock3;
  label: string;
  value: string;
  partial?: boolean;
  onShowMissing?: () => void;
}) {
  return (
    <div>
      <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
        <Icon className="size-3" />
        {label}
      </p>
      <p className="mt-1 text-sm font-medium tabular-nums">{value}</p>
      {partial ? <PartialBadge label={label} onClick={onShowMissing} /> : null}
    </div>
  );
}
