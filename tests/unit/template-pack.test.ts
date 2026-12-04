import { describe, expect, it } from 'vitest';
import {
  meta,
  type ChoiceStep,
  type ConditionStep,
  type ExpenseStep,
  type LeafStep,
  type Template,
  type TemplateParameter,
  type TemplateReference,
  type TravelStep,
} from '../../src/domain/model';
import { templateSchema } from '../../src/domain/schema';
import {
  findTemplatePackConflicts,
  materializeTemplatePack,
  packTemplatesWithMissingResources,
  parseTemplatePack,
  type TemplatePack,
} from '../../src/domain/template-pack';
import { flattenSteps } from '../../src/domain/template-steps';
import { choice, option, time, voce } from '../fixtures/template-steps';

const minimalPack = (): unknown => ({
  format: 'cash-template-pack',
  formatVersion: 1,
  templates: [
    {
      name: 'Configurazione server',
      items: [
        {
          name: 'Installazione',
          subItems: [
            { kind: 'time', description: 'Preparazione', minutes: 30 },
          ],
          variantGroups: [],
        },
      ],
    },
  ],
});

const parseValid = (input: unknown): TemplatePack => {
  const parsed = parseTemplatePack(input);
  if (!parsed.ok)
    throw new Error(parsed.error.details?.join('\n') ?? parsed.error.message);
  return parsed.value;
};

const parseV1 = (input: unknown) => {
  const pack = parseValid(input);
  if (pack.formatVersion !== 1) throw new Error('pack v1 atteso');
  return pack;
};

const variantPack = (): unknown => ({
  format: 'cash-template-pack',
  formatVersion: 1,
  templates: [
    {
      name: 'Server',
      items: [
        {
          name: 'RAID',
          subItems: [{ kind: 'time', description: 'Preparazione', minutes: 5 }],
          variantGroups: [
            {
              name: 'Configurazione',
              defaultOption: 'Media',
              options: [
                {
                  name: 'Base',
                  subItems: [
                    { kind: 'time', description: 'RAID base', minutes: 10 },
                  ],
                },
                {
                  name: 'Media',
                  subItems: [
                    { kind: 'time', description: 'RAID media', minutes: 30 },
                  ],
                },
                {
                  name: 'Avanzata',
                  subItems: [
                    { kind: 'time', description: 'RAID avanzata', minutes: 60 },
                  ],
                },
                { name: 'Nessuna', subItems: [] },
              ],
            },
          ],
        },
      ],
    },
  ],
});

describe('cash-template-pack v1', () => {
  it('accetta un pack minimo valido', () => {
    const parsed = parseTemplatePack(minimalPack());
    expect(parsed.ok).toBe(true);
  });

  it('accetta le varianti Base, Media e Avanzata', () => {
    const pack = parseV1(variantPack());
    expect(
      pack.templates[0]?.items[0]?.variantGroups[0]?.options.map(
        (option) => option.name,
      ),
    ).toEqual(['Base', 'Media', 'Avanzata', 'Nessuna']);
  });

  it('rappresenta Nessuna come opzione con subItems vuoto', () => {
    const pack = parseV1(variantPack());
    expect(pack.templates[0]?.items[0]?.variantGroups[0]?.options[3]).toEqual({
      name: 'Nessuna',
      subItems: [],
    });
  });

  it('materializza nuove identità e collega il default alla nuova opzione', () => {
    const templates = materializeTemplatePack(parseValid(variantPack()));
    const template = templates[0]!;
    const item = template.items[0]!;
    const [base, group] = item.steps as [LeafStep, ChoiceStep];
    expect(base).toMatchObject({ kind: 'time', minutes: { value: 5 } });
    expect(group).toMatchObject({ kind: 'choice', mode: 'single' });
    const ids = [
      template.id,
      item.id,
      ...flattenSteps(item.steps).map((step) => step.id),
      ...group.options.map((option) => option.id),
    ];
    expect(ids).toHaveLength(11);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every((id) => /^[0-9a-f-]{36}$/i.test(id))).toBe(true);
    expect(
      group.options
        .filter((option) => group.defaultOptionIds.includes(option.id))
        .map((option) => option.name),
    ).toEqual(['Media']);
  });

  it('rifiuta campi sconosciuti anche negli oggetti annidati', () => {
    const input = minimalPack() as {
      templates: Array<{ items: Array<Record<string, unknown>> }>;
    };
    input.templates[0]!.items[0]!.unexpected = true;
    const parsed = parseTemplatePack(input);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok)
      expect(parsed.error.details?.join(' ')).toContain(
        'templates[0].items[0]',
      );
  });

  it('rifiuta formato e versione errati', () => {
    expect(
      parseTemplatePack({
        ...(minimalPack() as object),
        format: 'cash-archive',
      }).ok,
    ).toBe(false);
    expect(
      parseTemplatePack({ ...(minimalPack() as object), formatVersion: 2 }).ok,
    ).toBe(false);
  });

  it('rifiuta un defaultOption inesistente', () => {
    const input = variantPack() as {
      templates: Array<{
        items: Array<{ variantGroups: Array<{ defaultOption: string }> }>;
      }>;
    };
    input.templates[0]!.items[0]!.variantGroups[0]!.defaultOption =
      'Inesistente';
    expect(parseTemplatePack(input).ok).toBe(false);
  });

  it('rifiuta una durata time minore o uguale a zero', () => {
    const input = minimalPack() as {
      templates: Array<{
        items: Array<{ subItems: Array<{ minutes: number }> }>;
      }>;
    };
    input.templates[0]!.items[0]!.subItems[0]!.minutes = 0;
    expect(parseTemplatePack(input).ok).toBe(false);
  });

  it('rifiuta una voce senza alcun time o travel', () => {
    const input = minimalPack() as {
      templates: Array<{ items: Array<{ subItems: unknown[] }> }>;
    };
    input.templates[0]!.items[0]!.subItems = [
      { kind: 'expense', description: 'Materiale', amount: '10.00' },
    ];
    expect(parseTemplatePack(input).ok).toBe(false);
  });

  it('rifiuta nomi opzione duplicati ignorando case e whitespace esterno', () => {
    const input = variantPack() as {
      templates: Array<{
        items: Array<{
          variantGroups: Array<{ options: Array<{ name: string }> }>;
        }>;
      }>;
    };
    input.templates[0]!.items[0]!.variantGroups[0]!.options[1]!.name = ' base ';
    expect(parseTemplatePack(input).ok).toBe(false);
  });

  it('rileva il conflitto con un template esistente ignorando case e whitespace esterno', () => {
    const existing: Template = {
      ...meta(),
      name: '  configurazione SERVER ',
      parameters: [],
      references: [],
      items: [voce([time('Lavoro', 1)])],
    };
    const conflicts = findTemplatePackConflicts(parseValid(minimalPack()), [
      existing,
    ]);
    expect(conflicts).toEqual([
      {
        templateIndex: 0,
        name: 'Configurazione server',
        existingTemplateIds: [existing.id],
      },
    ]);
  });

  it('materializza più template senza collisioni', () => {
    const input = minimalPack() as {
      templates: Array<Record<string, unknown>>;
    };
    input.templates.push({
      name: 'Assistenza',
      items: [
        {
          name: 'Intervento',
          subItems: [],
          variantGroups: [
            {
              name: 'Modalità',
              options: [
                {
                  name: 'Remoto',
                  subItems: [
                    { kind: 'time', description: 'Supporto', minutes: 45 },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    const templates = materializeTemplatePack(parseValid(input));
    expect(templates.map((template) => template.name)).toEqual([
      'Configurazione server',
      'Assistenza',
    ]);
    expect(new Set(templates.map((template) => template.id)).size).toBe(2);
  });
});

describe('cash-template-pack v2', () => {
  // A template as Cash stores it: parameters, shared references, a choice and
  // a condition on it, a trip to a site this archive may not have.
  const storedTemplate = () => {
    const amount: TemplateParameter = {
      ...meta(),
      label: 'Prezzo PC',
      required: true,
      type: 'amount',
    };
    const supplier: TemplateReference = {
      ...meta(),
      label: 'Fornitore',
      kind: 'site',
    };
    const purchase: ExpenseStep = {
      ...meta(),
      kind: 'expense',
      description: 'Acquisto PC',
      amount: { parameterId: amount.id },
    };
    const pickup: TravelStep = {
      ...meta(),
      kind: 'travel',
      description: 'Ritiro computer',
      roundTrip: true,
      occurrences: 1,
      departure: { kind: 'site', siteId: crypto.randomUUID() },
      destination: { kind: 'reference', referenceId: supplier.id },
    };
    const yes = option('Sì', [time('Trasferimento', 30)]);
    const transfer = choice('Trasferimento dati?', [yes, option('No')], {
      defaultOptionIds: [yes.id],
    });
    const check: ConditionStep = {
      ...meta(),
      kind: 'condition',
      name: 'Verifica',
      match: 'all',
      rules: [
        {
          kind: 'choice',
          choiceId: transfer.id,
          optionId: yes.id,
          selected: true,
        },
      ],
      then: [time('Verifica dati', 10)],
      otherwise: [],
    };
    const template: Template = {
      ...meta(),
      name: 'Fornitura PC',
      parameters: [amount],
      references: [supplier],
      items: [voce([purchase, pickup, transfer, check])],
    };
    return template;
  };
  const v2Pack = (template: Template) =>
    JSON.parse(
      JSON.stringify({
        format: 'cash-template-pack',
        formatVersion: 2,
        templates: [template],
      }),
    ) as unknown;

  it('importa passaggi, scelte, condizioni, parametri e riferimenti con nuovi ID', () => {
    const stored = storedTemplate();
    const [imported] = materializeTemplatePack(parseValid(v2Pack(stored)));
    expect(templateSchema.safeParse(imported).success).toBe(true);
    const [purchase, pickup, transfer, check] = imported!.items[0]!.steps as [
      ExpenseStep,
      TravelStep,
      ChoiceStep,
      ConditionStep,
    ];
    const oldIds = new Set(
      JSON.stringify(stored).match(/[0-9a-f]{8}-[0-9a-f-]{27}/g),
    );
    const newIds = [
      imported!.id,
      imported!.parameters[0]!.id,
      imported!.references[0]!.id,
      ...flattenSteps(imported!.items[0]!.steps).map((step) => step.id),
      ...transfer.options.map((entry) => entry.id),
    ];
    expect(newIds.some((id) => oldIds.has(id))).toBe(false);
    expect(purchase.amount).toEqual({
      parameterId: imported!.parameters[0]!.id,
    });
    expect(pickup.destination).toEqual({
      kind: 'reference',
      referenceId: imported!.references[0]!.id,
    });
    expect(transfer.defaultOptionIds).toEqual([transfer.options[0]!.id]);
    expect(check.rules).toEqual([
      {
        kind: 'choice',
        choiceId: transfer.id,
        optionId: transfer.options[0]!.id,
        selected: true,
      },
    ]);
  });

  it('rifiuta un pack v2 con una condizione verso una scelta inesistente', () => {
    const stored = storedTemplate();
    const check = stored.items[0]!.steps[3] as ConditionStep;
    check.rules = [
      {
        kind: 'choice',
        choiceId: crypto.randomUUID(),
        optionId: crypto.randomUUID(),
        selected: true,
      },
    ];
    expect(parseTemplatePack(v2Pack(stored)).ok).toBe(false);
  });

  it('lascia da scegliere le sedi assenti nell’archivio, senza sostituirle', () => {
    const stored = storedTemplate();
    const pack = parseValid(v2Pack(stored));
    const siteId = (
      (stored.items[0]!.steps[1] as TravelStep).departure as { siteId: string }
    ).siteId;
    expect(
      packTemplatesWithMissingResources(pack, { sites: [], vehicles: [] }),
    ).toEqual(new Set([0]));
    expect(
      packTemplatesWithMissingResources(pack, {
        sites: [{ id: siteId }],
        vehicles: [],
      }),
    ).toEqual(new Set());
    const [imported] = materializeTemplatePack(pack);
    expect((imported!.items[0]!.steps[1] as TravelStep).departure).toEqual({
      kind: 'site',
      siteId,
    });
  });
});
