import { z } from 'zod';
import {
  err,
  meta,
  ok,
  type CashError,
  type Result,
  type SubItemDefinition,
  type Template,
} from './model';
import { cloneTemplate } from './catalog';
import { convertLegacyTemplateItem } from './legacy-templates';
import { templateSchema } from './schema';

const nonEmptyString = z
  .string()
  .refine((value) => value.trim().length > 0, 'stringa non vuota richiesta');
const nonNegativeDecimal = (maxDecimals: number) =>
  z
    .string()
    .regex(
      new RegExp(`^(?:0|[1-9]\\d*)(?:\\.\\d{1,${maxDecimals}})?$`),
      `decimale non negativo con massimo ${maxDecimals} decimali richiesto`,
    );

const timeDefinitionSchema = z
  .object({
    kind: z.literal('time'),
    description: nonEmptyString,
    minutes: z.number().int().positive(),
  })
  .strict();

const expenseDefinitionSchema = z
  .object({
    kind: z.literal('expense'),
    description: nonEmptyString,
    amount: nonNegativeDecimal(2),
  })
  .strict();

const travelDefinitionSchema = z
  .object({
    kind: z.literal('travel'),
    description: nonEmptyString,
    roundTrip: z.boolean(),
    occurrences: z.number().int().positive(),
    distanceKmPerOccurrence: nonNegativeDecimal(1).optional(),
    travelMinutesPerOccurrence: z.number().int().positive().optional(),
  })
  .strict();

const definitionSchema = z.discriminatedUnion('kind', [
  timeDefinitionSchema,
  expenseDefinitionSchema,
  travelDefinitionSchema,
]);

const optionSchema = z
  .object({
    name: nonEmptyString,
    subItems: z.array(definitionSchema),
  })
  .strict();

const normalizedName = (name: string): string =>
  name.trim().toLocaleLowerCase('it');

const groupSchema = z
  .object({
    name: nonEmptyString,
    defaultOption: z.string().optional(),
    options: z.array(optionSchema).min(1),
  })
  .strict()
  .superRefine((group, ctx) => {
    const names = new Set<string>();
    for (const [index, option] of group.options.entries()) {
      const key = normalizedName(option.name);
      if (names.has(key))
        ctx.addIssue({
          code: 'custom',
          path: ['options', index, 'name'],
          message: 'nome opzione duplicato nel gruppo',
        });
      names.add(key);
    }
    if (
      group.defaultOption !== undefined &&
      !group.options.some((option) => option.name === group.defaultOption)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['defaultOption'],
        message: 'opzione predefinita inesistente',
      });
    }
  });

const itemSchema = z
  .object({
    name: nonEmptyString,
    subItems: z.array(definitionSchema),
    variantGroups: z.array(groupSchema),
  })
  .strict()
  .superRefine((item, ctx) => {
    const groupNames = new Set<string>();
    for (const [index, group] of item.variantGroups.entries()) {
      const key = normalizedName(group.name);
      if (groupNames.has(key))
        ctx.addIssue({
          code: 'custom',
          path: ['variantGroups', index, 'name'],
          message: 'nome gruppo variante duplicato',
        });
      groupNames.add(key);
    }
    const hasWork =
      item.subItems.some(
        (subItem) => subItem.kind === 'time' || subItem.kind === 'travel',
      ) ||
      item.variantGroups.some((group) =>
        group.options.some((option) =>
          option.subItems.some(
            (subItem) => subItem.kind === 'time' || subItem.kind === 'travel',
          ),
        ),
      );
    if (!hasWork)
      ctx.addIssue({
        code: 'custom',
        path: ['subItems'],
        message:
          'la voce richiede almeno un elemento time o travel, sempre incluso o in una variante',
      });
  });

const packedTemplateSchema = z
  .object({
    name: nonEmptyString,
    items: z.array(itemSchema).min(1),
  })
  .strict();

/** v1: voci with variant groups, converted on import. v2: templates as Cash stores them. */
export const templatePackSchema = z
  .discriminatedUnion('formatVersion', [
    z
      .object({
        format: z.literal('cash-template-pack'),
        formatVersion: z.literal(1),
        templates: z.array(packedTemplateSchema).min(1),
      })
      .strict(),
    z
      .object({
        format: z.literal('cash-template-pack'),
        formatVersion: z.literal(2),
        templates: z.array(templateSchema).min(1),
      })
      .strict(),
  ])
  .superRefine((pack, ctx) => {
    const names = new Set<string>();
    for (const [index, template] of pack.templates.entries()) {
      const key = normalizedName(template.name);
      if (names.has(key))
        ctx.addIssue({
          code: 'custom',
          path: ['templates', index, 'name'],
          message: 'nome template duplicato nel pack',
        });
      names.add(key);
    }
  });

export type TemplatePack = z.infer<typeof templatePackSchema>;

const issuePath = (path: PropertyKey[]): string =>
  path.reduce<string>(
    (result, part) =>
      typeof part === 'number'
        ? `${result}[${part}]`
        : `${result}${result ? '.' : ''}${String(part)}`,
    '',
  );

function validationError(error: z.ZodError): CashError {
  const details = error.issues.slice(0, 8).map((issue) => {
    const path = issuePath(issue.path);
    return path ? `${path}: ${issue.message}` : issue.message;
  });
  return {
    code: 'VALIDATION',
    field: issuePath(error.issues[0]?.path ?? []),
    message: 'Il file non rispetta il formato cash-template-pack.',
    action:
      'Correggi il file JSON e selezionalo nuovamente. Nessun template è stato importato.',
    details,
  };
}

export function parseTemplatePack(input: unknown): Result<TemplatePack> {
  const parsed = templatePackSchema.safeParse(input);
  return parsed.success ? ok(parsed.data) : err(validationError(parsed.error));
}

export interface TemplatePackConflict {
  templateIndex: number;
  name: string;
  existingTemplateIds: string[];
}

export function findTemplatePackConflicts(
  pack: TemplatePack,
  existing: readonly Template[],
): TemplatePackConflict[] {
  return pack.templates.flatMap((template, templateIndex) => {
    const key = normalizedName(template.name);
    const matches = existing.filter(
      (candidate) => normalizedName(candidate.name) === key,
    );
    return matches.length
      ? [
          {
            templateIndex,
            name: template.name,
            existingTemplateIds: matches.map((candidate) => candidate.id),
          },
        ]
      : [];
  });
}

const materializeDefinition = (
  definition: z.infer<typeof definitionSchema>,
): SubItemDefinition => structuredClone(definition);

/**
 * Indexes of the templates naming sites or vehicles this archive lacks. They
 * are imported as they are: the template asks for them when used.
 */
export function packTemplatesWithMissingResources(
  pack: TemplatePack,
  known: { sites: { id: string }[]; vehicles: { id: string }[] },
): Set<number> {
  const ids = new Set([...known.sites, ...known.vehicles].map(({ id }) => id));
  const named = (node: unknown): string[] =>
    Array.isArray(node)
      ? node.flatMap(named)
      : node && typeof node === 'object'
        ? Object.entries(node).flatMap(([key, value]) =>
            (key === 'siteId' || key === 'vehicleId') &&
            typeof value === 'string'
              ? [value]
              : named(value),
          )
        : [];
  return new Set(
    pack.templates.flatMap((template, index) =>
      named(template).some((id) => !ids.has(id)) ? [index] : [],
    ),
  );
}

export function materializeTemplatePack(
  pack: TemplatePack,
  templateIndexes = pack.templates.map((_, index) => index),
): Template[] {
  // New ids, with conditions, defaults, parameters and references remapped.
  if (pack.formatVersion === 2)
    return templateIndexes.map((index) =>
      cloneTemplate(pack.templates[index]!),
    );
  return templateIndexes.map((templateIndex) => {
    const packed = pack.templates[templateIndex]!;
    return {
      ...meta(),
      name: packed.name,
      parameters: [],
      references: [],
      items: packed.items.map((item) =>
        convertLegacyTemplateItem({
          ...meta(),
          name: item.name,
          subItems: item.subItems.map((subItem) => ({
            ...meta(),
            ...materializeDefinition(subItem),
          })),
          variantGroups: item.variantGroups.map((group) => {
            const options = group.options.map((option) => ({
              ...meta(),
              name: option.name,
              subItems: option.subItems.map(materializeDefinition),
            }));
            const defaultIndex =
              group.defaultOption === undefined
                ? -1
                : group.options.findIndex(
                    (option) => option.name === group.defaultOption,
                  );
            return {
              ...meta(),
              name: group.name,
              options,
              ...(defaultIndex >= 0
                ? { defaultOptionId: options[defaultIndex]!.id }
                : {}),
            };
          }),
        }),
      ),
    };
  });
}
