import {
  GitBranch,
  ListChecks,
  ListTree,
  ReceiptEuro,
  Route,
} from 'lucide-react';
import {
  calculateItem,
  calculateTravel,
  type Rates,
} from '../../../domain/calculations';
import type {
  FicClientSnapshot,
  QuoteSubItem,
  Site,
  SiteRef,
  TemplateAnswers,
  TemplateItem,
  TravelOverride,
  TravelStep,
  Vehicle,
  VehicleRef,
} from '../../../domain/model';
import {
  isIncluded,
  leafChoices,
  leafSubItem,
  resolveTemplate,
  selectedOptionIds,
  travelDefaults,
  travelLeafIds,
  travelProblems,
  type ResolvedLeaf,
  type StepSource,
} from '../../../domain/template-steps';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Field,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field';
import { SearchableSelect, SelectField } from '@/components/ui/selection-field';
import { Switch } from '@/components/ui/switch';
import { eur, hours, moneyInputValue } from '@/lib/format';
import { siteOptions } from '@/lib/site-options';
import {
  CommitField,
  minutesField,
  parseOptionalMinutes,
  parseOptionalMoney,
} from '../catalog/TemplateProperties';
import { quoteColumns, QuoteTableHeader } from './QuoteItemRow';

/** Site and vehicle for trips without a rule of their own: chosen once, not saved. */
export interface SharedTravel {
  siteId: string;
  vehicleId: string;
}
export interface TravelEnv {
  sites: Site[];
  vehicles: Vehicle[];
  settings: { defaultDepartureSiteId?: string; defaultVehicleId?: string };
  mainSiteId?: string;
  client?: FicClientSnapshot;
}

/** The one resolution insertion, reconfiguration and simulation all show. */
export function configure(
  source: StepSource,
  answers: TemplateAnswers,
  env: TravelEnv,
  shared: SharedTravel,
  itemIds = source.items.map((item) => item.id),
) {
  const resolution = resolveTemplate(source, answers);
  const defaults = travelDefaults(env.settings, env.mainSiteId, shared);
  const leaves = resolution.leaves.filter((leaf) =>
    itemIds.includes(leaf.itemId),
  );
  return {
    resolution,
    defaults,
    leaves,
    itemIds,
    /** What blocks confirming; `trips` narrows the travel checks. */
    problems: (trips = leaves) => [
      ...resolution.missing,
      ...travelProblems(trips, defaults, env),
    ],
  };
}
export type Configuration = ReturnType<typeof configure>;

const without = <T,>(record: Record<string, T>, key: string) =>
  Object.fromEntries(Object.entries(record).filter(([id]) => id !== key));

export function TemplateConfigurator({
  source,
  config,
  answers,
  onAnswersChange,
  shared,
  onSharedChange,
  env,
  rates,
  problems,
  disabled,
}: {
  /** A catalog template or a row's own copy. */
  source: Omit<StepSource, 'items'> & { items: TemplateItem[] };
  config: Configuration;
  answers: TemplateAnswers;
  onAnswersChange: (answers: TemplateAnswers) => void;
  shared: SharedTravel;
  onSharedChange: (shared: SharedTravel) => void;
  env: TravelEnv;
  rates?: Rates;
  problems: string[];
  disabled: boolean;
}) {
  const { resolution, defaults, leaves } = config;
  const set = (patch: Partial<TemplateAnswers>) =>
    onAnswersChange({ ...answers, ...patch });
  const siteName = (id?: string) =>
    env.sites.find((site) => site.id === id)?.name;
  const vehicleName = (id?: string) =>
    env.vehicles.find((vehicle) => vehicle.id === id)?.name;
  const sites = siteOptions(env.sites, env.client);
  const vehicles = env.vehicles.map((vehicle) => ({
    value: vehicle.id,
    label: vehicle.name,
  }));
  const siteRefName = (ref: Exclude<SiteRef, { kind: 'reference' }>) =>
    ref.kind === 'site'
      ? (siteName(ref.siteId) ?? 'Sede non più disponibile')
      : ref.kind === 'quote_main_site'
        ? (siteName(env.mainSiteId) ?? 'Sede principale del preventivo')
        : (siteName(defaults.departureSiteId) ??
          'Sede di partenza predefinita');
  const vehicleRefName = (ref: Exclude<VehicleRef, { kind: 'reference' }>) =>
    ref.kind === 'vehicle'
      ? (vehicleName(ref.vehicleId) ?? 'Veicolo non più disponibile')
      : (vehicleName(env.settings.defaultVehicleId) ?? 'Veicolo predefinito');
  const trips = leaves.filter((leaf) => leaf.step.kind === 'travel');
  // Trips with no rule of their own take the shared site or vehicle.
  const sharedSite = trips.some(
    (leaf) => !leaf.destination && !(leaf.step as TravelStep).destination,
  );
  const sharedVehicle = trips.some((leaf) =>
    leaf.vehicle
      ? leaf.vehicle.kind === 'default'
      : !(leaf.step as TravelStep).vehicle,
  );
  const setValue = (id: string, value?: number | string) =>
    set({
      values:
        value === undefined
          ? without(answers.values, id)
          : { ...answers.values, [id]: value },
    });
  const setOverride = (
    stepId: string,
    key: keyof TravelOverride,
    id: string,
  ) => {
    const next = Object.fromEntries(
      Object.entries({ ...answers.travel[stepId], [key]: id }).filter(
        ([, value]) => value,
      ),
    );
    set({
      travel: Object.keys(next).length
        ? { ...answers.travel, [stepId]: next }
        : without(answers.travel, stepId),
    });
  };
  return (
    <div className="space-y-4">
      {resolution.questions.length ||
      resolution.parameters.length ||
      resolution.references.length ? (
        <div className="grid gap-x-6 gap-y-4 px-3 md:grid-cols-2">
          {resolution.questions.map((step) =>
            step.kind === 'optional' ? (
              <Field key={step.id} orientation="horizontal">
                <Switch
                  id={`template-optional-${step.id}`}
                  checked={isIncluded(step, answers)}
                  disabled={disabled}
                  onCheckedChange={(on) =>
                    set({ optionals: { ...answers.optionals, [step.id]: on } })
                  }
                />
                <FieldLabel htmlFor={`template-optional-${step.id}`}>
                  {step.name}
                </FieldLabel>
              </Field>
            ) : step.mode === 'single' ? (
              <Field key={step.id}>
                <FieldLabel htmlFor={`template-choice-${step.id}`}>
                  {step.name}
                </FieldLabel>
                <SelectField
                  id={`template-choice-${step.id}`}
                  disabled={disabled}
                  value={selectedOptionIds(step, answers)[0] ?? ''}
                  onValueChange={(id) =>
                    set({
                      choices: {
                        ...answers.choices,
                        [step.id]: id ? [id] : [],
                      },
                    })
                  }
                  options={[
                    {
                      value: '',
                      label: step.required ? 'Scegli' : 'Nessuna',
                      disabled: step.required,
                    },
                    ...step.options.map((option) => ({
                      value: option.id,
                      label: option.name,
                    })),
                  ]}
                />
              </Field>
            ) : (
              <FieldSet key={step.id} className="gap-2">
                <FieldLegend variant="label">
                  {step.name}
                  {step.required ? '' : ' (facoltativa)'}
                </FieldLegend>
                {step.options.map((option) => {
                  const chosen = selectedOptionIds(step, answers);
                  const id = `template-choice-${step.id}-${option.id}`;
                  return (
                    <Field key={option.id} orientation="horizontal">
                      <Checkbox
                        id={id}
                        checked={chosen.includes(option.id)}
                        disabled={disabled}
                        onCheckedChange={(on) =>
                          set({
                            choices: {
                              ...answers.choices,
                              // Declared order, whatever the click order.
                              [step.id]: step.options
                                .filter((entry) =>
                                  entry.id === option.id
                                    ? on
                                    : chosen.includes(entry.id),
                                )
                                .map((entry) => entry.id),
                            },
                          })
                        }
                      />
                      <FieldLabel htmlFor={id} className="font-normal">
                        {option.name}
                      </FieldLabel>
                    </Field>
                  );
                })}
              </FieldSet>
            ),
          )}
          {resolution.parameters.map((parameter) => {
            const label = `${parameter.label}${parameter.required ? '' : ' (facoltativo)'}`;
            return parameter.type === 'minutes' ? (
              <CommitField
                key={parameter.id}
                id={`template-value-${parameter.id}`}
                label={label}
                disabled={disabled}
                value={answers.values[parameter.id] as number | undefined}
                format={minutesField.format}
                placeholder={
                  parameter.defaultValue
                    ? `Predefinito: ${hours(parameter.defaultValue)}`
                    : minutesField.placeholder
                }
                parse={parseOptionalMinutes}
                onCommit={(value) => setValue(parameter.id, value)}
              />
            ) : (
              <CommitField
                key={parameter.id}
                id={`template-value-${parameter.id}`}
                label={`${label} (€)`}
                disabled={disabled}
                inputMode="decimal"
                value={answers.values[parameter.id] as string | undefined}
                format={(amount) => moneyInputValue(amount ?? '')}
                placeholder={
                  parameter.defaultValue
                    ? `Predefinito: ${moneyInputValue(parameter.defaultValue)}`
                    : '0,00'
                }
                parse={parseOptionalMoney}
                onCommit={(value) => setValue(parameter.id, value)}
              />
            );
          })}
          {resolution.references.map((reference) => {
            const fallback =
              reference.kind === 'site'
                ? reference.defaultSite && siteRefName(reference.defaultSite)
                : reference.defaultVehicle &&
                  vehicleRefName(reference.defaultVehicle);
            return (
              <Field key={reference.id}>
                <FieldLabel htmlFor={`template-reference-${reference.id}`}>
                  {reference.label}
                </FieldLabel>
                <SearchableSelect
                  id={`template-reference-${reference.id}`}
                  disabled={disabled}
                  value={answers.references[reference.id] ?? ''}
                  onValueChange={(id) =>
                    set({
                      references: id
                        ? { ...answers.references, [reference.id]: id }
                        : without(answers.references, reference.id),
                    })
                  }
                  options={[
                    {
                      value: '',
                      label: fallback
                        ? `Predefinito · ${fallback}`
                        : `Scegli ${reference.label}`,
                      disabled: !fallback,
                    },
                    ...(reference.kind === 'site' ? sites : vehicles),
                  ]}
                />
              </Field>
            );
          })}
        </div>
      ) : null}
      {trips.length ? (
        <FieldSet className="gap-3 px-3">
          <FieldLegend variant="label">Trasferte</FieldLegend>
          {sharedSite || sharedVehicle ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {sharedSite ? (
                <Field>
                  <FieldLabel htmlFor="template-site">
                    Sede per le trasferte
                  </FieldLabel>
                  <SearchableSelect
                    id="template-site"
                    disabled={disabled}
                    value={shared.siteId}
                    onValueChange={(siteId) =>
                      onSharedChange({ ...shared, siteId })
                    }
                    options={[{ value: '', label: 'Scegli sede' }, ...sites]}
                  />
                </Field>
              ) : null}
              {sharedVehicle ? (
                <Field>
                  <FieldLabel htmlFor="template-vehicle">Veicolo</FieldLabel>
                  <SearchableSelect
                    id="template-vehicle"
                    disabled={disabled}
                    value={shared.vehicleId}
                    onValueChange={(vehicleId) =>
                      onSharedChange({ ...shared, vehicleId })
                    }
                    options={[
                      { value: '', label: 'Scegli veicolo' },
                      ...vehicles,
                    ]}
                  />
                </Field>
              ) : null}
            </div>
          ) : null}
          {trips.map((leaf) => {
            const ids = travelLeafIds(leaf, defaults);
            const override = answers.travel[leaf.step.id] ?? {};
            return (
              <div
                key={leaf.step.id}
                data-template-trip={leaf.step.id}
                className="grid gap-2 rounded-md border p-2 sm:grid-cols-3"
              >
                <p className="flex items-center gap-2 text-sm font-medium sm:col-span-3">
                  <Route className="size-3.5 text-muted-foreground" />
                  {leaf.step.description || 'Trasferta'}
                </p>
                {(
                  [
                    ['departureSiteId', 'Partenza', sites, siteName],
                    ['destinationSiteId', 'Destinazione', sites, siteName],
                    ['vehicleId', 'Veicolo', vehicles, vehicleName],
                  ] as const
                ).map(([key, label, options, name]) => (
                  <Field key={key}>
                    <FieldLabel
                      htmlFor={`trip-${key}-${leaf.step.id}`}
                      className="text-xs"
                    >
                      {label}
                    </FieldLabel>
                    <SearchableSelect
                      id={`trip-${key}-${leaf.step.id}`}
                      size="sm"
                      disabled={disabled}
                      value={override[key] ?? ''}
                      onValueChange={(id) => setOverride(leaf.step.id, key, id)}
                      options={[
                        {
                          value: '',
                          label: override[key]
                            ? 'Automatica'
                            : `Automatica · ${name(ids[key]) ?? 'da scegliere'}`,
                        },
                        ...options,
                      ]}
                    />
                  </Field>
                ))}
              </div>
            );
          })}
        </FieldSet>
      ) : null}
      {problems.length ? (
        <ul
          aria-label="Da completare"
          className="space-y-1 px-3 text-sm text-destructive"
        >
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      ) : null}
      <div role="table" aria-label="Anteprima delle sottovoci">
        <QuoteTableHeader />
        <div role="rowgroup">
          {source.items
            .filter((item) => config.itemIds.includes(item.id))
            .map((item) => (
              <TemplatePreviewItem
                key={item.id}
                item={item}
                rates={rates}
                leaves={leaves.filter((leaf) => leaf.itemId === item.id)}
              />
            ))}
        </div>
      </div>
    </div>
  );
}

function TemplatePreviewItem({
  item,
  rates,
  leaves,
}: {
  item: TemplateItem;
  rates?: Rates;
  leaves: ResolvedLeaf[];
}) {
  const owners = leafChoices([item]);
  // UI-only projections for the existing calculators. No identifiers or rows are saved.
  const projectSub = (leaf: ResolvedLeaf): QuoteSubItem => {
    const sub = leafSubItem(leaf);
    if (sub) return sub;
    const {
      departure: _departure,
      destination: _destination,
      vehicle: _vehicle,
      ...travel
    } = leaf.step as TravelStep;
    const totals = calculateTravel(travel);
    return { ...travel, ...(totals.ok ? totals.value : {}) };
  };
  const subItems = leaves.map(projectSub);
  const preview = { ...item, subItems };
  const analysis = calculateItem(preview, rates);
  return (
    <>
      <div
        role="row"
        className={`${quoteColumns} min-h-10 border-b text-sm ${subItems.length ? 'bg-primary/8 ring-1 ring-inset ring-primary/20' : 'bg-muted/30'}`}
      >
        <div role="cell" className="flex justify-center">
          <ListTree className="size-4 text-muted-foreground" />
        </div>
        <div role="cell" className="font-medium">
          {item.name}
        </div>
        <div role="cell" className="text-right tabular-nums">
          {analysis.minutes === undefined ? '' : hours(analysis.minutes)}
        </div>
        <div role="cell" className="text-right tabular-nums">
          {analysis.expenses === undefined ? '' : eur(analysis.expenses)}
        </div>
        <div role="cell" className="text-right tabular-nums">
          {analysis.theoreticalValue === undefined
            ? ''
            : eur(analysis.theoreticalValue)}
          {analysis.theoreticalPartial ? (
            <span className="ml-1 text-xs text-muted-foreground">parziale</span>
          ) : null}
        </div>
        <div role="cell" className="text-right text-muted-foreground" />
        <div role="cell" />
      </div>
      {leaves.map((leaf, index) => {
        const sub = subItems[index]!;
        const choice = owners.get(leaf.step.id)?.choice;
        const subAnalysis = calculateItem(
          { ...preview, subItems: [sub] },
          rates,
        );
        const Icon =
          sub.kind === 'time'
            ? ListChecks
            : sub.kind === 'expense'
              ? ReceiptEuro
              : Route;
        return (
          <div
            role="row"
            key={leaf.step.id}
            className={`${quoteColumns} min-h-9 border-b text-sm`}
          >
            <div
              role="cell"
              className={`flex h-full items-center justify-end pr-3 ${choice ? 'border-r-2 border-primary/40' : 'border-r'}`}
            >
              {choice ? (
                <GitBranch
                  className="mr-2 size-3.5 text-muted-foreground"
                  aria-label={choice.name}
                />
              ) : null}
              <Icon className="size-3.5 text-muted-foreground" />
            </div>
            <div role="cell" className="min-w-0 truncate pl-2">
              <span title={sub.description}>{sub.description}</span>
            </div>
            <div role="cell" className="text-right tabular-nums">
              {subAnalysis.minutes === undefined
                ? ''
                : hours(subAnalysis.minutes)}
            </div>
            <div role="cell" className="text-right tabular-nums">
              {subAnalysis.expenses === undefined
                ? ''
                : eur(subAnalysis.expenses)}
            </div>
            <div role="cell" className="text-right tabular-nums">
              {subAnalysis.theoreticalValue === undefined
                ? ''
                : eur(subAnalysis.theoreticalValue)}
              {subAnalysis.theoreticalPartial ? (
                <span className="ml-1 text-xs text-muted-foreground">
                  parziale
                </span>
              ) : null}
            </div>
            <div role="cell" className="text-right text-muted-foreground" />
            <div role="cell" />
          </div>
        );
      })}
    </>
  );
}
