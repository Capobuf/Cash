import {
  newId,
  type ChoiceStep,
  type EntityMeta,
  type QuoteItem,
  type QuoteSubItem,
  type ReusableSubItem,
  type SubItemDefinition,
  type TemplateItem,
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
  /** Dropped on conversion: the feature no longer exists. */
  referencePrice?: unknown;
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
  /** Dropped on conversion: the feature no longer exists. */
  referencePrice?: unknown;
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
    referencePrice: _dropped,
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
        travel: {},
      },
    },
  };
}
