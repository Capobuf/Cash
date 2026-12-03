import {
  err,
  meta,
  newId,
  ok,
  type QuoteItem,
  type QuoteSubItem,
  type Result,
  type ReusableSubItem,
  type SubItemDefinition,
  type Template,
  type TemplateItem,
  type TemplateParameter,
  type TemplateReference,
  type TemplateStep,
} from './model';
import {
  flattenSteps,
  leafFromDefinition,
  leafFromReusable,
  mapSteps,
  renewIds,
  templateIssues,
} from './template-steps';

export function cloneReusableSubItem(item: ReusableSubItem): ReusableSubItem {
  const {
    id: _id,
    createdAt: _createdAt,
    updatedAt: _updatedAt,
    ...definition
  } = item;
  return { ...structuredClone(definition), ...meta() } as ReusableSubItem;
}

/** Every id renewed, internal references (rules, defaults, parameters) remapped. */
export function cloneTemplate(source: Template, name = source.name): Template {
  return { ...renewIds(source), name };
}

/**
 * Step ids are scoped to the row's own template copy, so a duplicate keeps
 * them; a new instance id makes the copy independent from its siblings.
 */
export function cloneQuoteItem(source: QuoteItem): QuoteItem {
  const copy = { ...structuredClone(source), ...meta() };
  copy.subItems = copy.subItems.map((sub) => ({ ...sub, ...meta() }));
  if (copy.instance) copy.instance.id = newId();
  return copy;
}

type CompleteQuoteSubItem =
  | (Extract<QuoteSubItem, { kind: 'time' }> & { minutes: number })
  | (Extract<QuoteSubItem, { kind: 'expense' }> & { amount: string })
  | Extract<QuoteSubItem, { kind: 'travel' }>;

export function canReuseQuoteSubItem(
  source: QuoteSubItem,
): source is CompleteQuoteSubItem {
  return (
    source.kind === 'travel' ||
    (Boolean(source.description.trim()) &&
      (source.kind === 'time'
        ? source.minutes !== undefined && source.minutes > 0
        : source.amount !== undefined))
  );
}

export function reusableFromQuoteSubItem(
  source: CompleteQuoteSubItem,
): ReusableSubItem {
  if (source.kind === 'time')
    return {
      ...meta(),
      kind: 'time',
      description: source.description,
      minutes: source.minutes,
    };
  if (source.kind === 'expense')
    return {
      ...meta(),
      kind: 'expense',
      description: source.description,
      amount: source.amount,
    };
  return {
    ...meta(),
    kind: 'travel',
    description: source.description,
    roundTrip: source.roundTrip,
    occurrences: source.occurrences,
    ...(source.distanceKmPerOccurrence !== undefined &&
    source.distanceSource === 'manual'
      ? { distanceKmPerOccurrence: source.distanceKmPerOccurrence }
      : {}),
    ...(source.travelMinutesPerOccurrence !== undefined &&
    source.durationSource === 'manual'
      ? { travelMinutesPerOccurrence: source.travelMinutesPerOccurrence }
      : {}),
  };
}

const definitionOf = (sub: CompleteQuoteSubItem): SubItemDefinition => {
  const {
    id: _id,
    createdAt: _createdAt,
    updatedAt: _updatedAt,
    ...definition
  } = reusableFromQuoteSubItem(sub);
  return definition as SubItemDefinition;
};

/** The row's steps with hand edits written back, then subs added by hand. */
function stepsFromRow(item: QuoteItem): TemplateStep[] {
  const edits = new Map(
    item.subItems.flatMap((sub) =>
      sub.origin && sub.manuallyModified && canReuseQuoteSubItem(sub)
        ? [[sub.origin.stepId, sub]]
        : [],
    ),
  );
  const own = item.instance?.items.filter((voce) =>
    item.instance!.itemIds.includes(voce.id),
  );
  const generated: TemplateStep[] = !own
    ? []
    : own.length === 1
      ? own[0]!.steps
      : own.map((voce) => ({
          ...meta(),
          kind: 'group',
          name: voce.name,
          steps: voce.steps,
        }));
  const edited = mapSteps(structuredClone(generated), (step) => {
    const sub = edits.get(step.id);
    if (!sub) return step;
    const { id, createdAt, updatedAt } = step;
    const leaf = leafFromDefinition(definitionOf(sub), {
      id,
      createdAt,
      updatedAt,
    });
    // Template endpoints and vehicle stay: a quote sub only holds snapshots.
    return step.kind === 'travel' && leaf.kind === 'travel'
      ? {
          ...leaf,
          ...(step.departure ? { departure: step.departure } : {}),
          ...(step.destination ? { destination: step.destination } : {}),
          ...(step.vehicle ? { vehicle: step.vehicle } : {}),
        }
      : leaf;
  });
  const steps: TemplateStep[] = [];
  let placed = false;
  for (const sub of item.subItems) {
    if (!sub.origin && canReuseQuoteSubItem(sub))
      steps.push(leafFromReusable(reusableFromQuoteSubItem(sub)));
    else if (sub.origin && !placed) {
      steps.push(...edited);
      placed = true;
    }
  }
  if (!placed) steps.push(...edited);
  return steps;
}

export function templateFromQuote(
  name: string,
  items: QuoteItem[],
): Result<Template> {
  const cleanName = name.trim();
  if (!cleanName)
    return err({
      code: 'VALIDATION',
      field: 'template.name',
      message: 'Il nome del template è obbligatorio.',
    });
  if (!items.length)
    return err({
      code: 'VALIDATION',
      field: 'template.items',
      message: 'Selezionare almeno una voce.',
    });
  // Generated subs left untouched come back from their step, parameters included.
  const incomplete = items
    .flatMap((item) => item.subItems)
    .find(
      (sub) =>
        (!sub.origin || sub.manuallyModified) && !canReuseQuoteSubItem(sub),
    );
  if (incomplete)
    return err({
      code: 'MISSING_DATA',
      field: `quote-sub-${incomplete.id}`,
      message:
        'Completa descrizione e valori delle sottorighe prima di salvarle in un template.',
    });
  // Rows of one insertion share ids; duplicated rows reuse them too, so ids
  // are renewed per insertion before the voci are joined.
  const byInstance = new Map<string, QuoteItem[]>();
  for (const item of items) {
    const key = item.instance?.id ?? item.id;
    byInstance.set(key, [...(byInstance.get(key) ?? []), item]);
  }
  const parameters: TemplateParameter[] = [];
  const references: TemplateReference[] = [];
  const voci: TemplateItem[] = [];
  for (const rows of byInstance.values()) {
    const instance = rows[0]!.instance;
    const part = renewIds({
      parameters: instance?.parameters ?? [],
      references: instance?.references ?? [],
      items: rows.map((item): TemplateItem => ({
        ...meta(),
        name: item.name,
        ...(item.referencePrice
          ? {
              referencePrice: {
                amount: item.referencePrice.amount,
                period: item.referencePrice.period,
              },
            }
          : {}),
        steps: stepsFromRow(item),
      })),
    });
    parameters.push(...part.parameters);
    references.push(...part.references);
    voci.push(...part.items);
  }
  const template: Template = {
    ...meta(),
    name: cleanName,
    parameters,
    references,
    items: voci,
  };
  const issues = templateIssues(template);
  if (issues.length)
    return err({
      code: 'VALIDATION',
      field: 'template.items',
      message:
        'Le voci selezionate dipendono da scelte di voci non selezionate: salvale insieme.',
      details: issues,
    });
  return ok(template);
}

/** Whether a voce can be materialized as work (activity or travel). */
export const voceHasWork = (item: TemplateItem) =>
  flattenSteps(item.steps).some(
    (step) => step.kind === 'time' || step.kind === 'travel',
  );
