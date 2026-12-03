import {
  err,
  meta,
  newId,
  nowIso,
  ok,
  touch,
  type ChoiceStep,
  type ConditionRule,
  type DecimalString,
  type EntityMeta,
  type LeafStep,
  type ReusableSubItem,
  type SubItemDefinition,
  type OptionalStep,
  type QuoteItem,
  type QuoteSubItem,
  type Result,
  type SiteRef,
  type TemplateAnswers,
  type TemplateParameter,
  type TemplateReference,
  type TemplateStep,
  type TravelStep,
  type ValueSource,
  type VehicleRef,
} from './model';

/** What steps are resolved against: a catalog template or a row's own copy. */
export interface StepSource {
  parameters: TemplateParameter[];
  references: TemplateReference[];
  items: { id: string; name: string; steps: TemplateStep[] }[];
}

export const emptyAnswers = (): TemplateAnswers => ({
  choices: {},
  optionals: {},
  values: {},
  references: {},
  travel: {},
});

const normalize = (value: string) => value.trim().toLocaleLowerCase('it');

export const isLeaf = (step: TemplateStep): step is LeafStep =>
  step.kind === 'time' || step.kind === 'expense' || step.kind === 'travel';

/** Child step lists in visit order. */
export function childSteps(step: TemplateStep): TemplateStep[][] {
  switch (step.kind) {
    case 'group':
    case 'optional':
      return [step.steps];
    case 'choice':
      return step.options.map((option) => option.steps);
    case 'condition':
      return [step.then, step.otherwise];
    default:
      return [];
  }
}

/** Rebuilds the tree bottom-up, passing every step (children first) to `fn`. */
export function mapSteps(
  steps: TemplateStep[],
  fn: (step: TemplateStep) => TemplateStep,
): TemplateStep[] {
  const map = (list: TemplateStep[]) => mapSteps(list, fn);
  return steps.map((step) => {
    switch (step.kind) {
      case 'group':
      case 'optional':
        return fn({ ...step, steps: map(step.steps) });
      case 'choice':
        return fn({
          ...step,
          options: step.options.map((option) => ({
            ...option,
            steps: map(option.steps),
          })),
        });
      case 'condition':
        return fn({
          ...step,
          then: map(step.then),
          otherwise: map(step.otherwise),
        });
      default:
        return fn(step);
    }
  });
}

export function leafFromDefinition(
  definition: SubItemDefinition,
  entity: EntityMeta,
): LeafStep {
  if (definition.kind === 'time')
    return {
      ...entity,
      kind: 'time',
      description: definition.description,
      minutes: { value: definition.minutes },
    };
  if (definition.kind === 'expense')
    return {
      ...entity,
      kind: 'expense',
      description: definition.description,
      amount: { value: definition.amount },
    };
  return {
    ...entity,
    kind: 'travel',
    description: definition.description,
    roundTrip: definition.roundTrip,
    occurrences: definition.occurrences,
    ...(definition.distanceKmPerOccurrence !== undefined
      ? { distanceKmPerOccurrence: definition.distanceKmPerOccurrence }
      : {}),
    ...(definition.travelMinutesPerOccurrence !== undefined
      ? { travelMinutesPerOccurrence: definition.travelMinutesPerOccurrence }
      : {}),
  };
}

/** An independent copy of a catalog element: no link back to it. */
export function leafFromReusable({
  id: _id,
  createdAt: _createdAt,
  updatedAt: _updatedAt,
  ...definition
}: ReusableSubItem): LeafStep {
  return leafFromDefinition(definition as SubItemDefinition, meta());
}

/** Every step, depth-first in visit order. */
export function flattenSteps(steps: TemplateStep[]): TemplateStep[] {
  return steps.flatMap((step) => [
    step,
    ...childSteps(step).flatMap(flattenSteps),
  ]);
}

export const choiceCount = (items: { steps: TemplateStep[] }[]) =>
  items
    .flatMap((item) => flattenSteps(item.steps))
    .filter((step) => step.kind === 'choice').length;

const stepLabel = (step: TemplateStep) =>
  `“${isLeaf(step) ? step.description || 'Trasferta' : step.name}”`;

/** A problem found in a template; `id` is the step it belongs to, when there is one. */
export interface TemplateIssue {
  id?: string;
  message: string;
}

export const templateIssues = (source: StepSource): string[] =>
  templateIssueList(source).map((issue) => issue.message);

/**
 * Structural rules shared by templates, packs and row copies. Conditions may
 * only read choices and optionals visited before them, so cycles and
 * self-references cannot be expressed.
 */
export function templateIssueList(source: StepSource): TemplateIssue[] {
  const issues: TemplateIssue[] = [];
  const report = (step: TemplateStep, message: string) =>
    issues.push({ id: step.id, message: `${stepLabel(step)}: ${message}` });
  const ids = new Set<string>();
  const claim = (id: string) => {
    if (ids.has(id))
      issues.push({ message: `Identificativo duplicato: ${id}.` });
    ids.add(id);
  };
  const parameters = new Map(
    source.parameters.map((entry) => [entry.id, entry]),
  );
  const references = new Map(
    source.references.map((entry) => [entry.id, entry]),
  );
  source.parameters.forEach((entry) => claim(entry.id));
  source.references.forEach((entry) => claim(entry.id));
  const choices = new Map<string, ChoiceStep>();
  const optionals = new Set<string>();
  const checkValue = (
    value: ValueSource<unknown>,
    type: TemplateParameter['type'],
    step: TemplateStep,
  ) => {
    if (
      'parameterId' in value &&
      parameters.get(value.parameterId)?.type !== type
    )
      report(step, `parametro mancante o di tipo diverso.`);
  };
  const checkReference = (
    ref: SiteRef | VehicleRef | undefined,
    kind: TemplateReference['kind'],
    step: TemplateStep,
  ) => {
    if (
      ref?.kind === 'reference' &&
      references.get(ref.referenceId)?.kind !== kind
    )
      report(step, `riferimento mancante o di tipo diverso.`);
  };
  const checkRule = (rule: ConditionRule, step: TemplateStep) => {
    if (rule.kind === 'choice') {
      const choice = choices.get(rule.choiceId);
      if (!choice?.options.some((option) => option.id === rule.optionId))
        report(
          step,
          `la condizione deve riferirsi a una scelta precedente e a una sua opzione.`,
        );
    } else if (!optionals.has(rule.optionalId))
      report(step, `la condizione deve riferirsi a un opzionale precedente.`);
  };
  const visit = (steps: TemplateStep[]) => {
    for (const step of steps) {
      claim(step.id);
      if (step.kind === 'time') checkValue(step.minutes, 'minutes', step);
      else if (step.kind === 'expense') checkValue(step.amount, 'amount', step);
      else if (step.kind === 'travel') {
        checkReference(step.departure, 'site', step);
        checkReference(step.destination, 'site', step);
        checkReference(step.vehicle, 'vehicle', step);
      } else if (step.kind === 'choice') {
        if (!step.options.length) report(step, `serve almeno un’opzione.`);
        const names = new Set<string>();
        for (const option of step.options) {
          claim(option.id);
          if (names.has(normalize(option.name)))
            report(step, `nomi opzione duplicati.`);
          names.add(normalize(option.name));
        }
        if (
          step.defaultOptionIds.some(
            (id) => !step.options.some((option) => option.id === id),
          ) ||
          new Set(step.defaultOptionIds).size !== step.defaultOptionIds.length
        )
          report(step, `predefinito non valido.`);
        if (step.mode === 'single' && step.defaultOptionIds.length > 1)
          report(step, `una scelta singola ha al massimo un predefinito.`);
      } else if (step.kind === 'condition') {
        if (!step.rules.length) report(step, `serve almeno una regola.`);
        step.rules.forEach((rule) => checkRule(rule, step));
      }
      childSteps(step).forEach(visit);
      // Registered after the children: a branch cannot test its own choice.
      if (step.kind === 'choice') choices.set(step.id, step);
      if (step.kind === 'optional') optionals.add(step.id);
    }
  };
  for (const item of source.items) {
    claim(item.id);
    visit(item.steps);
  }
  return issues;
}

/** A leaf reached by the answers, with parameters and references applied. */
export interface ResolvedLeaf {
  itemId: string;
  step: LeafStep;
  minutes?: number;
  amount?: DecimalString;
  /** Never a reference; absent = the shared travel context. */
  departure?: Exclude<SiteRef, { kind: 'reference' }>;
  destination?: Exclude<SiteRef, { kind: 'reference' }>;
  vehicle?: Exclude<VehicleRef, { kind: 'reference' }>;
}
export interface Resolution {
  leaves: ResolvedLeaf[];
  /** Choices and optionals reached, in order: the questions to show. */
  questions: (ChoiceStep | OptionalStep)[];
  parameters: TemplateParameter[];
  references: TemplateReference[];
  /** Answers still needed before the template can be materialized. */
  missing: string[];
}

export function selectedOptionIds(
  step: ChoiceStep,
  answers: TemplateAnswers,
): string[] {
  const chosen = (answers.choices[step.id] ?? step.defaultOptionIds).filter(
    (id) => step.options.some((option) => option.id === id),
  );
  return step.mode === 'single' ? chosen.slice(0, 1) : chosen;
}

export const isIncluded = (step: OptionalStep, answers: TemplateAnswers) =>
  answers.optionals[step.id] ?? step.defaultIncluded;

/** Pure: which steps apply, which questions are pertinent, what is missing. */
export function resolveTemplate(
  source: StepSource,
  answers: TemplateAnswers,
): Resolution {
  const parameters = new Map(
    source.parameters.map((entry) => [entry.id, entry]),
  );
  const references = new Map(
    source.references.map((entry) => [entry.id, entry]),
  );
  const usedParameters = new Set<string>();
  const usedReferences = new Set<string>();
  const selected = new Map<string, Set<string>>();
  const included = new Map<string, boolean>();
  const result: Resolution = {
    leaves: [],
    questions: [],
    parameters: [],
    references: [],
    missing: [],
  };
  const value = <T>(source: ValueSource<T>): T | undefined => {
    if ('value' in source) return source.value;
    usedParameters.add(source.parameterId);
    return (answers.values[source.parameterId] ??
      parameters.get(source.parameterId)?.defaultValue) as T | undefined;
  };
  const site = (ref?: SiteRef) => {
    if (ref?.kind !== 'reference') return ref;
    usedReferences.add(ref.referenceId);
    const bound = answers.references[ref.referenceId];
    const reference = references.get(ref.referenceId);
    if (bound) return { kind: 'site' as const, siteId: bound };
    return reference?.kind === 'site' ? reference.defaultSite : undefined;
  };
  const vehicle = (ref?: VehicleRef) => {
    if (ref?.kind !== 'reference') return ref;
    usedReferences.add(ref.referenceId);
    const bound = answers.references[ref.referenceId];
    const reference = references.get(ref.referenceId);
    if (bound) return { kind: 'vehicle' as const, vehicleId: bound };
    return reference?.kind === 'vehicle' ? reference.defaultVehicle : undefined;
  };
  // Choices not reached count as nothing selected.
  const passes = (rule: ConditionRule) =>
    rule.kind === 'choice'
      ? (selected.get(rule.choiceId)?.has(rule.optionId) ?? false) ===
        rule.selected
      : (included.get(rule.optionalId) ?? false) === rule.included;
  const visit = (itemId: string, steps: TemplateStep[]) => {
    for (const step of steps) {
      if (step.kind === 'time')
        result.leaves.push({ itemId, step, minutes: value(step.minutes) });
      else if (step.kind === 'expense')
        result.leaves.push({ itemId, step, amount: value(step.amount) });
      else if (step.kind === 'travel') {
        // An override replaces the rule, so its reference is not asked for.
        const override = answers.travel[step.id];
        const departure = override?.departureSiteId
          ? { kind: 'site' as const, siteId: override.departureSiteId }
          : site(step.departure);
        const destination = override?.destinationSiteId
          ? { kind: 'site' as const, siteId: override.destinationSiteId }
          : site(step.destination);
        const chosenVehicle = override?.vehicleId
          ? { kind: 'vehicle' as const, vehicleId: override.vehicleId }
          : vehicle(step.vehicle);
        result.leaves.push({
          itemId,
          step,
          ...(departure ? { departure } : {}),
          ...(destination ? { destination } : {}),
          ...(chosenVehicle ? { vehicle: chosenVehicle } : {}),
        });
      } else if (step.kind === 'group') visit(itemId, step.steps);
      else if (step.kind === 'choice') {
        result.questions.push(step);
        const chosen = selectedOptionIds(step, answers);
        selected.set(step.id, new Set(chosen));
        if (step.required && !chosen.length)
          result.missing.push(`Scegli un’opzione per ${step.name}.`);
        for (const option of step.options)
          if (chosen.includes(option.id)) visit(itemId, option.steps);
      } else if (step.kind === 'optional') {
        result.questions.push(step);
        const on = isIncluded(step, answers);
        included.set(step.id, on);
        if (on) visit(itemId, step.steps);
      } else {
        const outcomes = step.rules.map(passes);
        const pass =
          step.match === 'all'
            ? outcomes.every(Boolean)
            : outcomes.some(Boolean);
        visit(itemId, pass ? step.then : step.otherwise);
      }
    }
  };
  for (const item of source.items) visit(item.id, item.steps);
  for (const parameter of source.parameters)
    if (usedParameters.has(parameter.id)) {
      result.parameters.push(parameter);
      if (
        parameter.required &&
        (answers.values[parameter.id] ?? parameter.defaultValue) === undefined
      )
        result.missing.push(`Inserisci ${parameter.label}.`);
    }
  for (const reference of source.references)
    if (usedReferences.has(reference.id)) {
      result.references.push(reference);
      const fallback =
        reference.kind === 'site'
          ? reference.defaultSite
          : reference.defaultVehicle;
      if (!answers.references[reference.id] && !fallback)
        result.missing.push(`Scegli ${reference.label}.`);
    }
  return result;
}

/** Time and expense leaves need no I/O; travel goes through the renderer. */
export function leafSubItem(
  leaf: ResolvedLeaf,
): Exclude<QuoteSubItem, { kind: 'travel' }> | undefined {
  const origin = { stepId: leaf.step.id };
  if (leaf.step.kind === 'time')
    return {
      ...meta(),
      kind: 'time',
      description: leaf.step.description,
      origin,
      ...(leaf.minutes !== undefined ? { minutes: leaf.minutes } : {}),
    };
  if (leaf.step.kind === 'expense')
    return {
      ...meta(),
      kind: 'expense',
      description: leaf.step.description,
      origin,
      ...(leaf.amount !== undefined ? { amount: leaf.amount } : {}),
    };
  return undefined;
}

/** Where a travel leaf without a rule of its own goes, and what the rules point to. */
export interface TravelDefaults {
  /** The settings' departure site. */
  departureSiteId?: string;
  mainSiteId?: string;
  /** The shared travel site, else the main site. */
  destinationSiteId?: string;
  /** The shared vehicle, else the settings' one. */
  vehicleId?: string;
}

export const travelDefaults = (
  settings: { defaultDepartureSiteId?: string; defaultVehicleId?: string },
  mainSiteId: string | undefined,
  shared: { siteId?: string; vehicleId?: string } = {},
): TravelDefaults => ({
  departureSiteId: settings.defaultDepartureSiteId,
  mainSiteId,
  destinationSiteId: shared.siteId || mainSiteId,
  vehicleId: shared.vehicleId || settings.defaultVehicleId,
});

/**
 * Site and vehicle ids a travel leaf uses. An explicit rule that cannot be
 * resolved gives undefined: callers report it, never replace it.
 */
export function travelLeafIds(leaf: ResolvedLeaf, defaults: TravelDefaults) {
  const step = leaf.step as TravelStep;
  const siteId = (ref: NonNullable<ResolvedLeaf['departure']>) =>
    ref.kind === 'site'
      ? ref.siteId
      : ref.kind === 'quote_main_site'
        ? defaults.mainSiteId
        : defaults.departureSiteId;
  // A rule still unresolved (a reference with nothing chosen) never falls back.
  return {
    departureSiteId: leaf.departure
      ? siteId(leaf.departure)
      : step.departure
        ? undefined
        : defaults.departureSiteId,
    destinationSiteId: leaf.destination
      ? siteId(leaf.destination)
      : step.destination
        ? undefined
        : defaults.destinationSiteId,
    vehicleId:
      leaf.vehicle?.kind === 'vehicle'
        ? leaf.vehicle.vehicleId
        : leaf.vehicle || !step.vehicle
          ? defaults.vehicleId
          : undefined,
  };
}

/** Active trips missing a known destination or vehicle, or whose own departure rule is unknown. */
export function travelProblems(
  leaves: ResolvedLeaf[],
  defaults: TravelDefaults,
  known: { sites: { id: string }[]; vehicles: { id: string }[] },
): string[] {
  return leaves.flatMap((leaf) => {
    const step = leaf.step;
    if (step.kind !== 'travel') return [];
    const ids = travelLeafIds(leaf, defaults);
    const name = `Trasferta “${step.description || 'senza nome'}”`;
    const site = (id?: string) => known.sites.some((entry) => entry.id === id);
    return [
      (leaf.departure || step.departure) && !site(ids.departureSiteId)
        ? `${name}: scegli la partenza.`
        : '',
      site(ids.destinationSiteId) ? '' : `${name}: scegli la destinazione.`,
      known.vehicles.some((entry) => entry.id === ids.vehicleId)
        ? ''
        : `${name}: scegli il veicolo.`,
    ].filter(Boolean);
  });
}

export interface ReconfigurationPlan {
  answers: TemplateAnswers;
  /** The row's leaves, in template order. */
  leaves: ResolvedLeaf[];
  missing: string[];
  /** Leaves needing a new sub: newly applicable, or changed and not edited by hand. */
  create: ResolvedLeaf[];
  /** Hand-edited subs whose step no longer applies. */
  warnings: string[];
}

const leafKey = (leaf: ResolvedLeaf) => JSON.stringify(leaf);
const rowLeaves = (item: QuoteItem, resolution: Resolution) =>
  resolution.leaves.filter((leaf) =>
    item.instance!.itemIds.includes(leaf.itemId),
  );

/**
 * Hand edits are overrides: a step that still applies keeps its sub; a step
 * that applied before and has no sub was deleted by hand and stays deleted.
 * `initial` plans a fresh insertion.
 */
export function planReconfiguration(
  item: QuoteItem,
  answers: TemplateAnswers,
  initial = false,
): ReconfigurationPlan {
  const instance = item.instance!;
  const next = resolveTemplate(instance, answers);
  const leaves = rowLeaves(item, next);
  const before = initial
    ? new Map<string, string>()
    : new Map(
        rowLeaves(item, resolveTemplate(instance, instance.answers)).map(
          (leaf) => [leaf.step.id, leafKey(leaf)],
        ),
      );
  const subs = new Map(
    item.subItems.flatMap((sub) =>
      sub.origin ? [[sub.origin.stepId, sub]] : [],
    ),
  );
  const active = new Set(leaves.map((leaf) => leaf.step.id));
  return {
    answers,
    leaves,
    missing: next.missing,
    create: leaves.filter((leaf) => {
      const sub = subs.get(leaf.step.id);
      if (!before.has(leaf.step.id)) return !sub;
      return (
        sub !== undefined &&
        !sub.manuallyModified &&
        before.get(leaf.step.id) !== leafKey(leaf)
      );
    }),
    warnings: item.subItems
      .filter(
        (sub) =>
          sub.origin && !active.has(sub.origin.stepId) && sub.manuallyModified,
      )
      .map((sub) => `La modifica manuale a “${sub.description}” verrà persa.`),
  };
}

/**
 * Applies a plan atomically. Subs added by hand stay after the generated sub
 * they followed; generated subs follow the template order.
 */
export function applyReconfiguration(
  item: QuoteItem,
  plan: ReconfigurationPlan,
  confirmed: boolean,
  materialize: (leaf: ResolvedLeaf) => Result<QuoteSubItem>,
): Result<QuoteItem> {
  if (plan.missing.length)
    return err({
      code: 'MISSING_DATA',
      message: plan.missing[0]!,
      details: plan.missing,
    });
  if (plan.warnings.length && !confirmed)
    return err({
      code: 'CANCELLED',
      message: 'Conferma necessaria prima di perdere modifiche manuali.',
      details: plan.warnings,
    });
  const created = new Map<string, QuoteSubItem>();
  for (const leaf of plan.create) {
    const sub = materialize(leaf);
    if (!sub.ok) return sub;
    created.set(leaf.step.id, {
      ...sub.value,
      origin: { stepId: leaf.step.id },
    });
  }
  const generated = new Map<string, QuoteSubItem>();
  const manual = new Map<string, QuoteSubItem[]>();
  let anchor = '';
  for (const sub of item.subItems) {
    if (sub.origin) {
      anchor = sub.origin.stepId;
      generated.set(anchor, sub);
    } else manual.set(anchor, [...(manual.get(anchor) ?? []), sub]);
  }
  const subItems = [...(manual.get('') ?? [])];
  const placed = new Set<string>(['']);
  for (const leaf of plan.leaves) {
    const sub = created.get(leaf.step.id) ?? generated.get(leaf.step.id);
    if (sub) subItems.push(sub);
    subItems.push(...(manual.get(leaf.step.id) ?? []));
    placed.add(leaf.step.id);
  }
  for (const [key, subs] of manual)
    if (!placed.has(key)) subItems.push(...subs);
  const next = structuredClone(item);
  next.subItems = subItems;
  next.instance!.answers = structuredClone(plan.answers);
  return ok(touch(next));
}

/**
 * New ids for every entity inside `value`, rewriting every reference to them
 * (rules, defaults, parameters, references, answer keys).
 */
export function renewIds<T>(value: T): T {
  const ids = new Map<string, string>();
  const collect = (node: unknown): void => {
    if (Array.isArray(node)) node.forEach(collect);
    else if (node && typeof node === 'object') {
      const record = node as Record<string, unknown>;
      if (typeof record.id === 'string' && 'createdAt' in record)
        ids.set(record.id, newId());
      Object.values(record).forEach(collect);
    }
  };
  collect(value);
  const time = nowIso();
  const rewrite = (node: unknown): unknown => {
    if (typeof node === 'string') return ids.get(node) ?? node;
    if (Array.isArray(node)) return node.map(rewrite);
    if (!node || typeof node !== 'object') return node;
    const record = Object.fromEntries(
      Object.entries(node).map(([key, entry]) => [
        ids.get(key) ?? key,
        rewrite(entry),
      ]),
    );
    if (ids.has((node as { id?: string }).id ?? ''))
      Object.assign(record, { createdAt: time, updatedAt: time });
    return record;
  };
  return rewrite(value) as T;
}

/** The nearest choice and option enclosing each leaf: groups a row's subs under their question. */
export function leafChoices(
  items: { steps: TemplateStep[] }[],
): Map<string, { choice: ChoiceStep; optionId: string }> {
  const owners = new Map<string, { choice: ChoiceStep; optionId: string }>();
  const visit = (
    steps: TemplateStep[],
    owner?: { choice: ChoiceStep; optionId: string },
  ) => {
    for (const step of steps) {
      if (isLeaf(step)) {
        if (owner) owners.set(step.id, owner);
      } else if (step.kind === 'choice')
        step.options.forEach((option) =>
          visit(option.steps, { choice: step, optionId: option.id }),
        );
      else childSteps(step).forEach((list) => visit(list, owner));
    }
  };
  items.forEach((item) => visit(item.steps));
  return owners;
}

/**
 * Single choices of the row's own voci that its answers reach, in order. In a
 * row merging several voci the label names the voce: "LAN · Configurazione".
 */
export function rowChoices(item: QuoteItem): ChoiceStep[] {
  const instance = item.instance;
  if (!instance) return [];
  const reached = new Set(
    resolveTemplate(instance, instance.answers).questions.map(
      (step) => step.id,
    ),
  );
  const own = instance.items.filter((voce) =>
    instance.itemIds.includes(voce.id),
  );
  return own.flatMap((voce) =>
    flattenSteps(voce.steps)
      .filter(
        (step): step is ChoiceStep =>
          step.kind === 'choice' &&
          step.mode === 'single' &&
          reached.has(step.id),
      )
      .map((step) =>
        own.length > 1
          ? { ...step, name: `${voce.name} · ${step.name}` }
          : step,
      ),
  );
}
