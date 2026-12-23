import { Fragment, useState } from 'react';
import type { ExpenseLine, QuoteAnalysis } from '../../domain/calculations';
import { d } from '../../domain/decimal';
import type { PriceBreakdown } from '../../domain/real-need';
import { PartialBadge } from '@/components/PartialBadge';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { PartialMetric } from '@/lib/quote-analysis-navigation';
import { eur, formatNumber, hours } from '@/lib/format';

/** The quote's totals: time, expenses, minimum, recommended and chosen price,
 * and where the chosen price goes. */
export function Analysis({
  value,
  floor,
  breakdown,
  expenseLines = [],
  onShowMissing,
}: {
  value: QuoteAnalysis;
  /** The price that only covers the real need. */
  floor?: string;
  breakdown?: PriceBreakdown;
  /** What «Spese del lavoro» holds, line by line. */
  expenseLines?: ExpenseLine[];
  onShowMissing?: (metric: PartialMetric) => void;
}) {
  const selected = value.chosenTotal;
  const underFloor =
    selected !== undefined && floor !== undefined && d(selected).lt(floor);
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
            onShowMissing={() => onShowMissing?.('minutes')}
          />
          <TotalMetric
            label="Spese"
            value={eur(value.expenses)}
            partial={value.expenses !== undefined && value.expensesPartial}
            onShowMissing={() => onShowMissing?.('expenses')}
          />
          <TotalMetric
            label="Prezzo minimo"
            value={eur(floor)}
            missing={
              floor === undefined
                ? 'Servono movimenti bancari'
                : underFloor
                  ? 'Il prezzo scelto è sotto'
                  : 'Copre le spese reali'
            }
            alert={underFloor}
            onShowMissing={() => onShowMissing?.('theoretical')}
          />
          <TotalMetric
            label="Prezzo consigliato"
            value={eur(value.theoreticalValue)}
            partial={value.theoreticalPartial}
            missing={
              value.theoreticalValue === undefined
                ? 'Non calcolabile'
                : 'Raggiunge il tuo obiettivo'
            }
            onShowMissing={() => onShowMissing?.('theoretical')}
          />
          <TotalMetric
            label="Prezzo scelto"
            emphasized
            value={eur(selected)}
            partial={value.chosenPartial}
            missing={selected === undefined ? 'Non inserito' : undefined}
            onShowMissing={() => onShowMissing?.('chosen')}
          />
        </dl>
        {breakdown ? (
          <Breakdown value={breakdown} expenseLines={expenseLines} />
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
}

/** One line of a part's account: label, amount and how it reads. */
type Row = [label: string, value: string, kind?: 'total' | 'good' | 'bad'];

/** A part of the price as a short account, one figure per line. */
function Rows({ rows }: { rows: Row[] }) {
  return (
    <dl className="grid max-w-lg grid-cols-[1fr_auto] gap-x-6 gap-y-0.5">
      {rows.map(([label, value, kind], index) => (
        <Fragment key={index}>
          <dt
            className={
              kind === 'total'
                ? 'border-t pt-0.5 font-medium text-foreground'
                : undefined
            }
          >
            {label}
          </dt>
          <dd
            className={`text-right ${kind === 'total' ? 'border-t pt-0.5 font-medium text-foreground' : kind === 'good' ? 'text-chart-1' : kind === 'bad' ? 'text-destructive' : 'text-foreground'}`}
          >
            {value}
          </dd>
        </Fragment>
      ))}
    </dl>
  );
}

/** Outflows in shades of red: lighter toward white, so they read on light and dark themes. */
const outflow = (strength: number) =>
  `color-mix(in oklch, var(--destructive) ${strength}%, white)`;

/** One stacked bar of the chosen price and its parts, then what is left
 * against the goal. Selecting a part, on the bar or in the legend, explains it. */
function Breakdown({
  value,
  expenseLines,
}: {
  value: PriceBreakdown;
  expenseLines: ExpenseLine[];
}) {
  const [selected, setSelected] = useState<string>();
  const left = d(value.left);
  const gap = left.minus(value.target);
  const time = hours(value.minutes);
  const percent = (value: string, decimals: number) =>
    `${formatNumber(value, decimals)}%`;
  const segments: {
    id: string;
    label: string;
    amount: string;
    color: string;
    rows: Row[];
    note?: string;
  }[] = [
    {
      id: 'left',
      label: 'Resta a te',
      amount: left.gt(0) ? value.left : '0.00',
      color: 'var(--chart-1)',
      rows: [
        ['Prezzo scelto', eur(value.price)],
        [
          'Contributi, imposta, spese e costi fissi',
          `− ${eur(d(value.price).minus(value.left).toFixed(2))}`,
        ],
        ['Resta a te', eur(value.left), 'total'],
        [`Obiettivo: ${time} × ${eur(value.netHourly)}/h`, eur(value.target)],
        [
          gap.gte(0) ? 'Sopra l’obiettivo' : 'Sotto l’obiettivo',
          eur(gap.abs().toFixed(2)),
          gap.gte(0) ? 'good' : 'bad',
        ],
      ],
    },
    {
      id: 'contributions',
      label: 'Contributi INPS',
      amount: value.contributions,
      color: outflow(100),
      rows: [
        ['Prezzo scelto', eur(value.price)],
        [
          `Reddito forfettario (${percent(value.profitabilityCoefficient, 0)} del prezzo)`,
          eur(value.forfaitIncome),
        ],
        [
          `Contributi (${percent(value.contributionRate, 2)} del reddito)`,
          eur(value.contributions),
          'total',
        ],
      ],
    },
    {
      id: 'tax',
      label: 'Imposta',
      amount: value.substituteTax,
      color: outflow(75),
      rows: [
        ['Reddito forfettario', eur(value.forfaitIncome)],
        ['Contributi', `− ${eur(value.contributions)}`],
        ['Base imponibile', eur(value.taxBase)],
        [
          `Imposta (${percent(value.effectiveTaxRate, 0)} della base)`,
          eur(value.substituteTax),
          'total',
        ],
      ],
    },
    {
      id: 'expenses',
      label: 'Spese del lavoro',
      amount: value.expenses,
      color: outflow(55),
      rows: [
        ...expenseLines.map((line): Row => [
          line.km !== undefined && line.perKm !== undefined
            ? `${line.description} (${formatNumber(line.km, 1)} km × ${formatNumber(line.perKm, 3)} €/km)`
            : line.description,
          eur(line.amount),
        ]),
        ['Spese del lavoro', eur(value.expenses), 'total'],
      ],
      note: expenseLines.length
        ? undefined
        : 'Nessuna spesa o trasferta in questo preventivo.',
    },
    {
      id: 'fixed',
      label: 'Costi fissi',
      amount: value.fixedCosts,
      color: outflow(40),
      rows: [
        ['Ore di lavoro', time],
        ['Costi fissi per ora', `${eur(value.fixedCostsHourly)}/h`],
        ['Costi fissi', eur(value.fixedCosts), 'total'],
      ],
      note: 'Media delle categorie «Costo di lavoro», veicoli esclusi.',
    },
  ];
  const sum = segments.reduce(
    (acc, segment) => acc + Number(segment.amount),
    0,
  );
  const active = segments.find((segment) => segment.id === selected);
  const toggle = (id: string) =>
    setSelected((current) => (current === id ? undefined : id));
  return (
    <div data-quote-breakdown className="space-y-2 border-t px-5 py-3 text-sm">
      {/* The legend below is the accessible control: the bar is a pointer shortcut. */}
      <div
        aria-hidden="true"
        data-quote-breakdown-bar
        className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-muted"
      >
        {segments.map((segment) => (
          <span
            key={segment.id}
            onClick={() => toggle(segment.id)}
            className={`h-full cursor-pointer transition-opacity first:rounded-l-full last:rounded-r-full ${selected && selected !== segment.id ? 'opacity-30' : ''}`}
            style={{
              width: `${sum > 0 ? (Number(segment.amount) / sum) * 100 : 0}%`,
              background: segment.color,
            }}
          />
        ))}
      </div>
      <ToggleGroup
        aria-label="Parti del prezzo scelto"
        size="sm"
        spacing={1}
        className="flex-wrap"
        value={selected ? [selected] : []}
        onValueChange={([next]) => setSelected(next)}
      >
        {segments.map((segment, index) => (
          <Fragment key={segment.id}>
            <ToggleGroupItem
              value={segment.id}
              className="gap-1.5 text-muted-foreground tabular-nums aria-pressed:bg-muted aria-pressed:text-foreground"
            >
              <span
                aria-hidden="true"
                className="size-2 rounded-full"
                style={{ background: segment.color }}
              />
              {segment.label}
              <strong
                className={`font-semibold ${segment.id === 'left' && left.lt(0) ? 'text-destructive' : 'text-foreground'}`}
              >
                {eur(segment.id === 'left' ? value.left : segment.amount)}
              </strong>
            </ToggleGroupItem>
            {index === 0 ? (
              <span
                className={`mr-3 px-1 text-muted-foreground tabular-nums ${gap.lt(0) ? 'text-destructive' : ''}`}
              >
                obiettivo {eur(value.target)} ({gap.gte(0) ? '+' : ''}
                {eur(gap.toFixed(2))})
              </span>
            ) : null}
          </Fragment>
        ))}
      </ToggleGroup>
      {active ? (
        <div
          data-quote-breakdown-detail
          className="rounded-lg bg-muted/40 px-3 py-2 text-muted-foreground tabular-nums"
        >
          <Rows rows={active.rows} />
          {active.note ? <p className="mt-1 text-xs">{active.note}</p> : null}
        </div>
      ) : null}
      {left.lt(0) ? (
        <p className="text-destructive">
          Il prezzo non copre contributi, imposta e costi: disavanzo{' '}
          {eur(left.abs().toFixed(2))}.
        </p>
      ) : null}
    </div>
  );
}

function TotalMetric({
  label,
  value,
  partial,
  missing,
  alert = false,
  onShowMissing,
  emphasized = false,
}: {
  label: string;
  value: string;
  partial?: boolean;
  missing?: string;
  alert?: boolean;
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
        className={`font-semibold tracking-tight break-words tabular-nums ${emphasized ? 'text-2xl' : 'text-lg'} ${alert ? 'text-destructive' : ''}`}
      >
        {value}
      </dd>
      {partial ? (
        <dd>
          <PartialBadge label={label} onClick={onShowMissing} />
        </dd>
      ) : missing ? (
        <dd
          className={`text-xs ${alert ? 'text-destructive' : 'text-muted-foreground'}`}
        >
          {missing}
        </dd>
      ) : null}
    </div>
  );
}
