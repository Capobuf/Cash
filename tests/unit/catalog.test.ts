import { describe, expect, it } from 'vitest';
import {
  cloneReusableSubItem,
  cloneTemplate,
  reusableFromQuoteSubItem,
  templateFromQuote,
} from '../../src/domain/catalog';
import {
  meta,
  type ChoiceStep,
  type QuoteItem,
  type ReusableSubItem,
  type Template,
  type TemplateItem,
  type TravelStep,
} from '../../src/domain/model';
import { resolveTemplate } from '../../src/domain/template-steps';
import {
  answers,
  choice,
  option,
  row,
  time,
  voce,
} from '../fixtures/template-steps';

const template = (items: TemplateItem[]): Template => ({
  ...meta(),
  name: 'Template',
  parameters: [],
  references: [],
  items,
});

describe('copie indipendenti', () => {
  it('non trasforma sottorighe tecniche incomplete in template apparentemente completi', () => {
    const item = {
      ...meta(),
      name: 'Lavoro',
      subItems: [{ ...meta(), kind: 'time' as const, description: '' }],
    };
    expect(templateFromQuote('Template', [item])).toMatchObject({
      ok: false,
      error: { code: 'MISSING_DATA' },
    });
    expect(item.subItems[0]).not.toHaveProperty('minutes');
  });

  it('rinnova tutte le identità senza propagare modifiche', () => {
    const sub: ReusableSubItem = {
      ...meta(),
      kind: 'time',
      description: 'Gestione',
      minutes: 30,
    };
    const copy = cloneReusableSubItem(sub);
    copy.description = 'Altro';
    expect(copy.id).not.toBe(sub.id);
    expect(sub.description).toBe('Gestione');
  });
  it('rinnova template, voci, scelte, opzioni e default', () => {
    const yes = option('Sì');
    const source = template([
      voce([choice('Firmware', [yes], { defaultOptionIds: [yes.id] })]),
    ]);
    const copy = cloneTemplate(source);
    const copied = copy.items[0]!.steps[0] as ChoiceStep;
    expect(copy.id).not.toBe(source.id);
    expect(copy.items[0]!.id).not.toBe(source.items[0]!.id);
    expect(copied.id).not.toBe(source.items[0]!.steps[0]!.id);
    expect(copied.options[0]!.id).not.toBe(yes.id);
    expect(copied.defaultOptionIds).toEqual([copied.options[0]!.id]);
  });
  it('salva sottovoci e template senza Sedi, Veicolo o dati automatici di routing', () => {
    const group = choice('G', [option('Sì')]);
    const travel = {
      ...meta(),
      kind: 'travel' as const,
      description: 'Viaggio',
      departure: { sourceId: meta().id, name: 'P' },
      destination: { sourceId: meta().id, name: 'D' },
      vehicleId: meta().id,
      vehicleName: 'Auto',
      roundTrip: true,
      occurrences: 2,
      distanceKmPerOccurrence: '40.0',
      travelMinutesPerOccurrence: 40,
      distanceSource: 'route' as const,
      durationSource: 'route' as const,
      totalMinutes: 80,
      totalDistanceKm: '80.0',
      vehicleCostPerKm: '0.5',
      totalCost: '40.00',
      fuelEvidence: {
        fuel: 'Benzina' as const,
        mode: 'SELF' as const,
        territory: 'Lazio',
        network: 'NON_AUTOSTRADALE' as const,
        price: '1.800',
        priceUnit: 'EUR/l' as const,
        referenceDate: '2026-09-08',
        acquiredAt: '2026-09-08T00:00:00.000Z',
      },
    };
    const reusable = reusableFromQuoteSubItem(travel);
    expect(reusable).toEqual(
      expect.objectContaining({
        kind: 'travel',
        roundTrip: true,
        occurrences: 2,
      }),
    );
    expect(reusable).not.toHaveProperty('departure');
    expect(reusable).not.toHaveProperty('vehicleId');
    expect(reusable).not.toHaveProperty('distanceKmPerOccurrence');
    const source: QuoteItem = {
      ...row([voce([group])]),
      name: 'Voce',
      subItems: [travel],
    };
    const built = templateFromQuote('T', [source]);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const [leaf, copied] = built.value.items[0]!.steps;
    expect(built.value.items[0]?.id).not.toBe(source.id);
    expect(leaf).toMatchObject({ kind: 'travel', roundTrip: true });
    expect(leaf).not.toHaveProperty('departure');
    expect(leaf).not.toHaveProperty('vehicle');
    expect(copied).toMatchObject({ kind: 'choice', name: 'G' });
    expect(copied!.id).not.toBe(group.id);
  });
  it('riporta nell’opzione corretta le modifiche manuali generate dalla variante', () => {
    const leaf = time('Originale', 30);
    const full = option('Completa', [leaf]);
    const group = choice('Servizio', [full], { defaultOptionIds: [full.id] });
    const source: QuoteItem = {
      ...row([voce([group])], answers({ choices: { [group.id]: [full.id] } })),
      subItems: [
        {
          ...meta(),
          kind: 'time',
          description: 'Personalizzata',
          minutes: 45,
          origin: { stepId: leaf.id },
          manuallyModified: true,
        },
      ],
    };
    const built = templateFromQuote('Personalizzato', [source]);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const copied = built.value.items[0]!.steps[0] as ChoiceStep;
    expect(copied.options[0]!.steps[0]).toMatchObject({
      kind: 'time',
      description: 'Personalizzata',
      minutes: { value: 45 },
    });
    expect(copied.options[0]!.steps[0]!.id).not.toBe(leaf.id);
  });
});

/** The insert dialog asks for Sede and Veicolo only when a Trasferta applies. */
describe('contesto Trasferte dei template', () => {
  const travel = (): TravelStep => ({
    ...meta(),
    kind: 'travel',
    description: 'Viaggio',
    roundTrip: true,
    occurrences: 1,
  });
  const kinds = (source: Template, given = answers()) =>
    resolveTemplate(source, given).leaves.map((leaf) => leaf.step.kind);

  it('richiede il contesto per una Trasferta sempre inclusa', () => {
    expect(kinds(template([voce([travel()])]))).toEqual(['travel']);
  });

  it('ignora la Trasferta presente soltanto in un’opzione non selezionata', () => {
    const remote = option('Remoto', [time('Attività', 30)]);
    const onSite = option('In sede', [travel()]);
    const group = choice('Modalità', [remote, onSite], {
      defaultOptionIds: [remote.id],
    });
    expect(kinds(template([voce([group])]))).toEqual(['time']);
  });

  it('richiede il contesto per la Trasferta dell’opzione scelta esplicitamente', () => {
    const remote = option('Remoto', [time('Attività', 30)]);
    const onSite = option('In sede', [travel()]);
    const group = choice('Modalità', [remote, onSite]);
    expect(
      kinds(
        template([voce([group])]),
        answers({ choices: { [group.id]: [onSite.id] } }),
      ),
    ).toEqual(['travel']);
  });

  it('valuta i default di più Varianti e più Voci', () => {
    const remote = option('Remoto', [time('Attività', 30)]);
    const onSite = option('In sede', [travel()]);
    expect(
      kinds(
        template([
          voce(
            [choice('Assistenza', [remote], { defaultOptionIds: [remote.id] })],
            'Analisi',
          ),
          voce(
            [
              choice('Installazione', [onSite], {
                defaultOptionIds: [onSite.id],
              }),
            ],
            'Installazione',
          ),
        ]),
      ),
    ).toEqual(['time', 'travel']);
  });
});
