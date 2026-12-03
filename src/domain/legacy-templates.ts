import {
  newId,
  type ChoiceStep,
  type EntityMeta,
  type PriceReference,
  type QuoteItem,
  type QuoteSubItem,
  type ReusableSubItem,
  type SubItemDefinition,
  type TemplateItem,
  type TemplateStep,
} from './model';
import { leafFromDefinition } from './template-steps';

// Shapes written by schema 13 (v0.1.8), read only by the migration and pack v1.
export interface LegacyVariantGroup extends EntityMeta {
  name: string;
  options: (EntityMeta & { name: string; subItems: SubItemDefinition[] })[];
  defaultOptionId?: string;
}
export interface LegacyTemplateItem extends EntityMeta {
  name: string;
  referencePrice?: { amount: string; period: string };
  subItems: ReusableSubItem[];
  variantGroups: LegacyVariantGroup[];
}
type LegacySubItem = QuoteSubItem & {
  variantOwner?: {
    groupId: string;
    optionId: string;
    definitionIndex?: number;
  };
};
export interface LegacyQuoteItem extends EntityMeta {
  name: string;
  subItems: LegacySubItem[];
  variantGroups: LegacyVariantGroup[];
  variantSelections: { groupId: string; optionId: string }[];
  referencePrice?: PriceReference;
  chosenPrice?: string;
}

/** Same ids for the group and its options; definitions get new step ids. */
function choiceFromGroup(group: LegacyVariantGroup): {
  choice: ChoiceStep;
  leafIds: Map<string, string>;
} {
  const leafIds = new Map<string, string>();
  const choice: ChoiceStep = {
    id: group.id,
    createdAt: group.createdAt,
    updatedAt: group.updatedAt,
    kind: 'choice',
    name: group.name,
    mode: 'single',
    // Schema 13 always required an option before materializing.
    required: true,
    defaultOptionIds: group.defaultOptionId ? [group.defaultOptionId] : [],
    options: group.options.map((option) => ({
      id: option.id,
      createdAt: option.createdAt,
      updatedAt: option.updatedAt,
      name: option.name,
      steps: option.subItems.map((definition, index) => {
        const id = newId();
        leafIds.set(`${group.id}:${option.id}:${index}`, id);
        return leafFromDefinition(definition, {
          id,
          createdAt: option.createdAt,
          updatedAt: option.updatedAt,
        });
      }),
    })),
  };
  return { choice, leafIds };
}

/** Base subs first, then one single choice per group: the order schema 13 materialized. */
export function convertLegacyTemplateItem(
  item: LegacyTemplateItem,
): TemplateItem {
  return {
    id: item.id,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    name: item.name,
    ...(item.referencePrice ? { referencePrice: item.referencePrice } : {}),
    steps: [
      ...item.subItems.map(({ id, createdAt, updatedAt, ...definition }) =>
        leafFromDefinition(definition as SubItemDefinition, {
          id,
          createdAt,
          updatedAt,
        }),
      ),
      ...item.variantGroups.map((group) => choiceFromGroup(group).choice),
    ],
  };
}

/**
 * Values, order and totals unchanged: variant subs get the provenance of the
 * converted choice; groups never chosen keep no answer.
 */
export function convertLegacyQuoteItem(item: LegacyQuoteItem): QuoteItem {
  const {
    variantGroups,
    variantSelections,
    subItems: legacySubs,
    ...rest
  } = item;
  const strip = ({ variantOwner: _owner, ...sub }: LegacySubItem) =>
    sub as QuoteSubItem;
  if (!variantGroups.length)
    return { ...rest, subItems: legacySubs.map(strip) };
  const converted = variantGroups.map(choiceFromGroup);
  const leafIds = new Map(converted.flatMap(({ leafIds }) => [...leafIds]));
  const voce: TemplateItem = {
    id: newId(),
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    name: item.name,
    steps: converted.map(({ choice }) => choice),
  };
  const seen = new Map<string, number>();
  return {
    ...rest,
    subItems: legacySubs.map((sub) => {
      const owner = sub.variantOwner;
      if (!owner) return strip(sub);
      const key = `${owner.groupId}:${owner.optionId}`;
      const index = owner.definitionIndex ?? seen.get(key) ?? 0;
      seen.set(key, index + 1);
      const stepId = leafIds.get(`${key}:${index}`);
      return { ...strip(sub), ...(stepId ? { origin: { stepId } } : {}) };
    }),
    instance: {
      id: newId(),
      parameters: [],
      references: [],
      items: [voce],
      itemIds: [voce.id],
      answers: {
        choices: Object.fromEntries(
          variantGroups.map((group) => [
            group.id,
            variantSelections
              .filter((selection) => selection.groupId === group.id)
              .map((selection) => selection.optionId),
          ]),
        ),
        optionals: {},
        values: {},
        references: {},
      },
    },
  };
}

function plainDefinition(step: TemplateStep): SubItemDefinition | undefined {
  if (step.kind === 'time')
    return 'value' in step.minutes
      ? {
          kind: 'time',
          description: step.description,
          minutes: step.minutes.value,
        }
      : undefined;
  if (step.kind === 'expense')
    return 'value' in step.amount
      ? {
          kind: 'expense',
          description: step.description,
          amount: step.amount.value,
        }
      : undefined;
  if (
    step.kind !== 'travel' ||
    step.departure ||
    step.destination ||
    step.vehicle
  )
    return undefined;
  return {
    kind: 'travel',
    description: step.description,
    roundTrip: step.roundTrip,
    occurrences: step.occurrences,
    ...(step.distanceKmPerOccurrence !== undefined
      ? { distanceKmPerOccurrence: step.distanceKmPerOccurrence }
      : {}),
    ...(step.travelMinutesPerOccurrence !== undefined
      ? { travelMinutesPerOccurrence: step.travelMinutesPerOccurrence }
      : {}),
  };
}

/**
 * The schema-13 shape of a voce, when its steps fit it: fixed leaves, then
 * required single choices of plain leaves. `convertLegacyTemplateItem` turns
 * it back into the same steps (ids of leaves inside options are renewed).
 * shortcut: lets the pre-Builder editor work on steps; remove when the
 * Builder/Lista editor replaces TemplateWorkspace (issue #102, Fase 2).
 */
export function legacyEditorView(
  item: TemplateItem,
): LegacyTemplateItem | undefined {
  const { id, createdAt, updatedAt, name, referencePrice } = item;
  const subItems: ReusableSubItem[] = [];
  const variantGroups: LegacyVariantGroup[] = [];
  for (const step of item.steps) {
    const definition = plainDefinition(step);
    if (definition) {
      if (variantGroups.length) return undefined;
      subItems.push({
        ...definition,
        id: step.id,
        createdAt: step.createdAt,
        updatedAt: step.updatedAt,
      } as ReusableSubItem);
      continue;
    }
    if (step.kind !== 'choice' || step.mode !== 'single' || !step.required)
      return undefined;
    const options: LegacyVariantGroup['options'] = [];
    for (const option of step.options) {
      const definitions = option.steps.map(plainDefinition);
      if (definitions.some((entry) => !entry)) return undefined;
      options.push({
        id: option.id,
        createdAt: option.createdAt,
        updatedAt: option.updatedAt,
        name: option.name,
        subItems: definitions as SubItemDefinition[],
      });
    }
    variantGroups.push({
      id: step.id,
      createdAt: step.createdAt,
      updatedAt: step.updatedAt,
      name: step.name,
      options,
      ...(step.defaultOptionIds[0]
        ? { defaultOptionId: step.defaultOptionIds[0] }
        : {}),
    });
  }
  return {
    id,
    createdAt,
    updatedAt,
    name,
    ...(referencePrice ? { referencePrice } : {}),
    subItems,
    variantGroups,
  };
}
