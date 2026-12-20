import { describe, expect, it } from 'vitest';
import { calculateItem } from '../../src/domain/calculations';
import {
  convertLegacyQuoteItem,
  convertLegacyTemplateItem,
} from '../../src/domain/legacy-templates';
import {
  meta,
  type ChoiceStep,
  type ConditionStep,
  type LeafStep,
  type OptionalStep,
  type QuoteItem,
  type TemplateParameter,
  type TemplateReference,
  type TravelStep,
} from '../../src/domain/model';
import {
  applyReconfiguration,
  leafSubItem,
  planReconfiguration,
  renewIds,
  resolveTemplate,
  templateIssues,
  travelDefaults,
  travelLeafIds,
  travelProblems,
  type ResolvedLeaf,
} from '../../src/domain/template-steps';
import {
  answers,
  choice,
  option,
  row,
  source,
  time,
  voce,
} from '../fixtures/template-steps';
import type { Rates } from '../../src/domain/calculations';

// Expenses at face value: these tests are about time and partial data.
const rate = (hourly: string): Rates => ({ hourly, expenseFactor: '1' });

const descriptions = (leaves: ResolvedLeaf[]) =>
  leaves.map((leaf) => leaf.step.description);
const syncOnly = (leaf: ResolvedLeaf) => {
  const sub = leafSubItem(leaf);
  if (!sub) throw new Error('travel not expected');
  return { ok: true as const, value: sub };
};
const insert = (item: QuoteItem) => {
  const applied = applyReconfiguration(
    item,
    planReconfiguration(item, item.instance!.answers, true),
    false,
    syncOnly,
  );
  if (!applied.ok) throw new Error(applied.error.message);
  return applied.value;
};

describe('resolver dei template', () => {
  it('sostituisce soltanto le sottovoci della scelta cambiata', () => {
    const no = option('No');
    const yes = option('Sì', [time('Firmware', 30)]);
    const firmware = choice('Firmware', [no, yes], {
      defaultOptionIds: [no.id],
    });
    const media = option('Media', [time('RAID', 30)]);
    const raid = choice('RAID', [media], { defaultOptionIds: [media.id] });
    const item = insert(
      row(
        [voce([time('Base', 60), firmware, raid])],
        answers({ choices: { [firmware.id]: [yes.id] } }),
      ),
    );
    expect(item.subItems.map((sub) => sub.description)).toEqual([
      'Base',
      'Firmware',
      'RAID',
    ]);
    const raidSub = item.subItems[2]!;
    const changed = applyReconfiguration(
      item,
      planReconfiguration(
        item,
        answers({ choices: { [firmware.id]: [no.id] } }),
      ),
      false,
      syncOnly,
    );
    expect(changed.ok && changed.value.subItems).toEqual([
      item.subItems[0],
      raidSub,
    ]);
  });

  it('chiede conferma prima di perdere una modifica manuale e la conserva altrimenti', () => {
    const a = option('A', [time('Generata', 10)]);
    const b = option('B');
    const group = choice('G', [a, b], { defaultOptionIds: [a.id] });
    const base = insert(row([voce([group])]));
    const edited: QuoteItem = {
      ...base,
      subItems: [{ ...base.subItems[0]!, manuallyModified: true }],
    };
    const toB = planReconfiguration(
      edited,
      answers({ choices: { [group.id]: [b.id] } }),
    );
    expect(toB.warnings).toHaveLength(1);
    const refused = applyReconfiguration(edited, toB, false, syncOnly);
    expect(!refused.ok && refused.error.code).toBe('CANCELLED');
    expect(
      applyReconfiguration(edited, toB, true, syncOnly).ok &&
        applyReconfiguration(edited, toB, true, syncOnly),
    ).toMatchObject({ value: { subItems: [] } });
  });

  it('richiede una scelta esplicita senza default e accetta Nessuna', () => {
    const none = option('Nessuna');
    const group = choice('Gestione cliente', [none]);
    expect(resolveTemplate(source([voce([group])]), answers()).missing).toEqual(
      ['Scegli un’opzione per Gestione cliente.'],
    );
    const item = insert(
      row([voce([group])], answers({ choices: { [group.id]: [none.id] } })),
    );
    expect(item.subItems).toEqual([]);
    expect(calculateItem(item, rate('100')).blockers).toEqual([]);
  });

  it('materializza tutte e sole le opzioni scelte, una volta e in ordine dichiarato', () => {
    const word = option('Word', [time('Word', 10)]);
    const cad = option('CAD', [time('CAD', 40)]);
    const erp = option('ERP', [time('ERP', 60)]);
    const apps = choice('Applicazioni', [word, cad, erp], {
      mode: 'multiple',
      required: false,
    });
    const items = [voce([apps])];
    expect(
      descriptions(
        resolveTemplate(
          source(items),
          answers({ choices: { [apps.id]: [erp.id, word.id, erp.id] } }),
        ).leaves,
      ),
    ).toEqual(['Word', 'ERP']);
    const empty = resolveTemplate(source(items), answers());
    expect(empty.missing).toEqual([]);
    expect(empty.leaves).toEqual([]);
  });

  it('valuta condizioni AND/OR su scelte di voci diverse e mostra solo le domande pertinenti', () => {
    const yes = option('Sì');
    const no = option('No');
    const transfer = choice('Trasferimento dati?', [yes, no]);
    const vpnNone = option('Nessuna');
    const vpnSimple = option('Semplice', [time('VPN', 30)]);
    const vpn = choice('VPN', [vpnNone, vpnSimple], {
      defaultOptionIds: [vpnNone.id],
    });
    const base = option('Base', [time('Trasferimento', 30)]);
    const complex = option('Complessa', [time('Trasferimento', 120)]);
    const complexity = choice('Complessità', [base, complex]);
    const condition: ConditionStep = {
      ...meta(),
      kind: 'condition',
      name: 'Se trasferimento',
      match: 'all',
      rules: [
        {
          kind: 'choice',
          choiceId: transfer.id,
          optionId: yes.id,
          selected: true,
        },
      ],
      then: [complexity],
      otherwise: [],
    };
    const either: ConditionStep = {
      ...meta(),
      kind: 'condition',
      name: 'Collaudo esteso',
      match: 'any',
      rules: [
        {
          kind: 'choice',
          choiceId: transfer.id,
          optionId: yes.id,
          selected: true,
        },
        {
          kind: 'choice',
          choiceId: vpn.id,
          optionId: vpnSimple.id,
          selected: true,
        },
      ],
      then: [time('Collaudo esteso', 20)],
      otherwise: [time('Collaudo', 10)],
    };
    const items = [
      voce([transfer, condition, vpn], 'Tecnica'),
      voce([either], 'Consegna'),
    ];
    expect(templateIssues(source(items))).toEqual([]);
    const withNo = resolveTemplate(
      source(items),
      answers({ choices: { [transfer.id]: [no.id] } }),
    );
    expect(withNo.questions.map((step) => step.name)).toEqual([
      'Trasferimento dati?',
      'VPN',
    ]);
    expect(withNo.missing).toEqual([]);
    expect(descriptions(withNo.leaves)).toEqual(['Collaudo']);
    const withYes = resolveTemplate(
      source(items),
      answers({
        choices: { [transfer.id]: [yes.id], [complexity.id]: [complex.id] },
      }),
    );
    expect(withYes.leaves.map((leaf) => leaf.minutes)).toEqual([120, 20]);
    const vpnOnly = resolveTemplate(
      source(items),
      answers({
        choices: { [transfer.id]: [no.id], [vpn.id]: [vpnSimple.id] },
      }),
    );
    expect(descriptions(vpnOnly.leaves)).toEqual(['VPN', 'Collaudo esteso']);
  });

  it('rifiuta condizioni su scelte successive o sulla propria scelta', () => {
    const a = option('A');
    const later = choice('Dopo', [a]);
    const rule = {
      kind: 'choice' as const,
      choiceId: later.id,
      optionId: a.id,
      selected: true,
    };
    const forward: ConditionStep = {
      ...meta(),
      kind: 'condition',
      name: 'Prima',
      match: 'all',
      rules: [rule],
      then: [],
      otherwise: [],
    };
    expect(templateIssues(source([voce([forward, later])]))).toHaveLength(1);
    const inner = { ...forward, id: crypto.randomUUID() };
    const self = choice('Sé', [option('A', [inner])]);
    inner.rules = [
      { ...rule, choiceId: self.id, optionId: self.options[0]!.id },
    ];
    expect(templateIssues(source([voce([self])]))).toHaveLength(1);
  });

  it('richiede solo i parametri attivi e non tratta il valore mancante come zero', () => {
    const price: TemplateParameter = {
      ...meta(),
      label: 'prezzo del PC',
      type: 'amount',
      required: true,
    };
    const extra: TemplateParameter = {
      ...meta(),
      label: 'minuti extra',
      type: 'minutes',
      required: false,
    };
    const wrong: TemplateParameter = {
      ...meta(),
      label: 'minuti extra',
      type: 'amount',
      required: false,
    };
    const purchase: LeafStep = {
      ...meta(),
      kind: 'expense',
      description: 'Acquisto PC',
      amount: { parameterId: price.id },
    };
    const optionalWork: OptionalStep = {
      ...meta(),
      kind: 'optional',
      name: 'Lavoro extra',
      defaultIncluded: false,
      steps: [
        {
          ...meta(),
          kind: 'time',
          description: 'Extra',
          minutes: { parameterId: extra.id },
        },
      ],
    };
    const items = [voce([purchase, optionalWork])];
    const params = [price, extra];
    expect(templateIssues(source(items, params))).toEqual([]);
    expect(
      templateIssues(
        source(
          [voce([{ ...purchase, amount: { parameterId: extra.id } }])],
          params,
        ),
      ),
    ).toHaveLength(1);
    expect(templateIssues(source(items, [price, wrong]))).toHaveLength(1);
    const missing = resolveTemplate(source(items, params), answers());
    expect(missing.missing).toEqual(['Inserisci prezzo del PC.']);
    expect(missing.parameters).toEqual([price]);
    const given = resolveTemplate(
      source(items, params),
      answers({
        values: { [price.id]: '899.00' },
        optionals: { [optionalWork.id]: true },
      }),
    );
    expect(given.missing).toEqual([]);
    expect(given.leaves.map((leaf) => leaf.amount ?? leaf.minutes)).toEqual([
      '899.00',
      undefined,
    ]);
    expect(leafSubItem(given.leaves[1]!)).not.toHaveProperty('minutes');
  });

  it('risolve una volta un riferimento condiviso, con override per singola trasferta', () => {
    const supplier: TemplateReference = {
      ...meta(),
      label: 'Fornitore',
      kind: 'site',
    };
    const travel = (
      description: string,
      extra: Partial<TravelStep> = {},
    ): TravelStep => ({
      ...meta(),
      kind: 'travel',
      description,
      roundTrip: true,
      occurrences: 1,
      departure: { kind: 'default_departure' },
      destination: { kind: 'reference', referenceId: supplier.id },
      ...extra,
    });
    const pickup = travel('Ritiro');
    const returnTrip = travel('Reso');
    const delivery = travel('Consegna', {
      destination: { kind: 'quote_main_site' },
    });
    const items = [voce([pickup, returnTrip, delivery])];
    const unresolved = resolveTemplate(
      source(items, [], [supplier]),
      answers(),
    );
    expect(unresolved.missing).toEqual(['Scegli Fornitore.']);
    expect(unresolved.references).toEqual([supplier]);
    const siteId = crypto.randomUUID();
    const resolved = resolveTemplate(
      source(items, [], [supplier]),
      answers({ references: { [supplier.id]: siteId } }),
    );
    expect(resolved.leaves.map((leaf) => leaf.destination)).toEqual([
      { kind: 'site', siteId },
      { kind: 'site', siteId },
      { kind: 'quote_main_site' },
    ]);
    const inactive = choice('Ritiro?', [option('No'), option('Sì', [pickup])]);
    inactive.defaultOptionIds = [inactive.options[0]!.id];
    expect(
      resolveTemplate(source([voce([inactive])], [], [supplier]), answers())
        .missing,
    ).toEqual([]);
    // The override replaces the shared choice for that trip only.
    const elsewhere = crypto.randomUUID();
    const overridden = resolveTemplate(
      source(items, [], [supplier]),
      answers({
        references: { [supplier.id]: siteId },
        travel: { [returnTrip.id]: { destinationSiteId: elsewhere } },
      }),
    );
    expect(overridden.leaves.map((leaf) => leaf.destination)).toEqual([
      { kind: 'site', siteId },
      { kind: 'site', siteId: elsewhere },
      { kind: 'quote_main_site' },
    ]);
    // A reference only overridden trips use is not asked for.
    expect(
      resolveTemplate(
        source([voce([pickup])], [], [supplier]),
        answers({ travel: { [pickup.id]: { destinationSiteId: elsewhere } } }),
      ).missing,
    ).toEqual([]);
  });

  it('ricalcola soltanto le trasferte toccate dal riferimento o dall’override', () => {
    const supplier: TemplateReference = {
      ...meta(),
      label: 'Fornitore',
      kind: 'site',
    };
    const trip = (description: string): TravelStep => ({
      ...meta(),
      kind: 'travel',
      description,
      roundTrip: true,
      occurrences: 1,
      destination: { kind: 'reference', referenceId: supplier.id },
    });
    const pickup = trip('Ritiro');
    const returnTrip = trip('Reso');
    const [a, b, c] = [1, 2, 3].map(() => crypto.randomUUID());
    const item = row(
      [voce([pickup, returnTrip])],
      answers({
        references: { [supplier.id]: a! },
        travel: { [returnTrip.id]: { destinationSiteId: c! } },
      }),
    );
    item.instance!.references = [supplier];
    item.subItems = [pickup, returnTrip].map((step) => ({
      ...meta(),
      kind: 'travel',
      description: step.description,
      roundTrip: true,
      occurrences: 1,
      origin: { stepId: step.id },
    }));
    const created = (next: Parameters<typeof planReconfiguration>[1]) =>
      planReconfiguration(item, next).create.map(
        (leaf) => leaf.step.description,
      );
    const given = item.instance!.answers;
    expect(created({ ...given, references: { [supplier.id]: b! } })).toEqual([
      'Ritiro',
    ]);
    expect(
      created({
        ...given,
        travel: { [returnTrip.id]: { destinationSiteId: a! } },
      }),
    ).toEqual(['Reso']);
    expect(created({ ...given, travel: {} })).toEqual(['Reso']);
  });

  it('risolve sedi e veicolo delle trasferte senza sostituire quelli mancanti', () => {
    const [office, main, shared, van] = [1, 2, 3, 4].map(() =>
      crypto.randomUUID(),
    );
    const leafOf = (extra: Partial<TravelStep> = {}) =>
      resolveTemplate(
        source([
          voce([
            {
              ...meta(),
              kind: 'travel',
              description: 'Visita',
              roundTrip: true,
              occurrences: 1,
              ...extra,
            },
          ]),
        ]),
        answers(),
      ).leaves[0]!;
    const settings = { defaultDepartureSiteId: office, defaultVehicleId: van };
    const plain = leafOf();
    expect(travelLeafIds(plain, travelDefaults(settings, main))).toEqual({
      departureSiteId: office,
      destinationSiteId: main,
      vehicleId: van,
    });
    // The shared site only feeds trips without a rule of their own.
    const toMain = leafOf({ destination: { kind: 'quote_main_site' } });
    const defaults = travelDefaults(settings, main, { siteId: shared! });
    expect(travelLeafIds(plain, defaults).destinationSiteId).toBe(shared);
    expect(travelLeafIds(toMain, defaults).destinationSiteId).toBe(main);
    const known = {
      sites: [office, shared].map((id) => ({ id: id! })),
      vehicles: [{ id: van! }],
    };
    expect(travelProblems([plain, toMain], defaults, known)).toEqual([
      'Trasferta “Visita”: scegli la destinazione.',
    ]);
    expect(
      travelProblems(
        [leafOf({ departure: { kind: 'site', siteId: main! } })],
        travelDefaults({}, undefined),
        known,
      ),
    ).toEqual([
      'Trasferta “Visita”: scegli la partenza.',
      'Trasferta “Visita”: scegli la destinazione.',
      'Trasferta “Visita”: scegli il veicolo.',
    ]);
  });

  it('non ricrea sottovoci eliminate e lascia le righe manuali dopo la loro ancora', () => {
    const a = option('A', [time('A1', 10)]);
    const b = option('B', [time('B1', 20)]);
    const group = choice('Fase', [a, b], { defaultOptionIds: [a.id] });
    const other = choice('Altro', [option('X', [time('X1', 5)])]);
    other.defaultOptionIds = [other.options[0]!.id];
    const inserted = insert(row([voce([time('Base', 60), group, other])]));
    const manual = {
      ...meta(),
      kind: 'time' as const,
      description: 'Manuale',
      minutes: 1,
    };
    const [baseSub, a1, x1] = inserted.subItems;
    // Base deleted by hand, a manual row added after A1.
    const edited: QuoteItem = { ...inserted, subItems: [a1!, manual, x1!] };
    const changed = applyReconfiguration(
      edited,
      planReconfiguration(edited, answers({ choices: { [group.id]: [b.id] } })),
      false,
      syncOnly,
    );
    expect(baseSub).toBeDefined();
    expect(
      changed.ok && changed.value.subItems.map((sub) => sub.description),
    ).toEqual(['B1', 'X1', 'Manuale']);
  });

  it('rinnova gli id rimappando condizioni, default e risposte', () => {
    const yes = option('Sì');
    const ask = choice('Domanda', [yes], { defaultOptionIds: [yes.id] });
    const condition: ConditionStep = {
      ...meta(),
      kind: 'condition',
      name: 'Se sì',
      match: 'all',
      rules: [
        { kind: 'choice', choiceId: ask.id, optionId: yes.id, selected: true },
      ],
      then: [time('Lavoro', 10)],
      otherwise: [],
    };
    const original = {
      ...source([voce([ask, condition])]),
      answers: answers({ choices: { [ask.id]: [yes.id] } }),
    };
    const copy = renewIds(original);
    const [askCopy, conditionCopy] = copy.items[0]!.steps as [
      ChoiceStep,
      ConditionStep,
    ];
    expect(askCopy.id).not.toBe(ask.id);
    expect(askCopy.defaultOptionIds).toEqual([askCopy.options[0]!.id]);
    expect(conditionCopy.rules[0]).toMatchObject({
      choiceId: askCopy.id,
      optionId: askCopy.options[0]!.id,
    });
    expect(copy.answers.choices).toEqual({
      [askCopy.id]: [askCopy.options[0]!.id],
    });
    expect(templateIssues(copy)).toEqual([]);
  });
});

describe('conversione dei template dello schema 13', () => {
  const definition = {
    kind: 'time' as const,
    description: 'RAID',
    minutes: 30,
  };
  const optionA = {
    ...meta(),
    name: 'Media',
    subItems: [definition, { ...definition, description: 'Test', minutes: 5 }],
  };
  const optionB = { ...meta(), name: 'Nessuna', subItems: [] };
  const group = {
    ...meta(),
    name: 'RAID',
    options: [optionA, optionB],
    defaultOptionId: optionA.id,
  };

  it('conserva ordine, id e default; scarta il prezzo di riferimento', () => {
    const base = {
      ...meta(),
      kind: 'time' as const,
      description: 'Base',
      minutes: 60,
    };
    const converted = convertLegacyTemplateItem({
      ...meta(),
      name: 'Server',
      referencePrice: { amount: '100.00', period: '2026-01' },
      subItems: [base],
      variantGroups: [group],
    });
    expect(converted).not.toHaveProperty('referencePrice');
    expect(converted.steps[0]).toMatchObject({
      id: base.id,
      minutes: { value: 60 },
    });
    expect(converted.steps[1]).toMatchObject({
      id: group.id,
      kind: 'choice',
      mode: 'single',
      required: true,
      defaultOptionIds: [optionA.id],
    });
    expect(templateIssues(source([converted]))).toEqual([]);
  });

  it('converte le righe di preventivo senza cambiare valori e collega la provenienza', () => {
    const variantSub = (
      description: string,
      minutes: number,
      definitionIndex?: number,
    ) => ({
      ...meta(),
      kind: 'time' as const,
      description,
      minutes,
      variantOwner: {
        groupId: group.id,
        optionId: optionA.id,
        ...(definitionIndex === undefined ? {} : { definitionIndex }),
      },
    });
    const empty = { ...meta(), name: 'Vuoto', options: [optionB] };
    const fixed = {
      ...meta(),
      kind: 'time' as const,
      description: 'Base',
      minutes: 60,
    };
    const legacy = {
      ...meta(),
      name: 'Server',
      chosenPrice: '300.00',
      subItems: [fixed, variantSub('RAID', 45), variantSub('Test', 5)],
      variantGroups: [group, empty],
      variantSelections: [{ groupId: group.id, optionId: optionA.id }],
    };
    const converted = convertLegacyQuoteItem(legacy);
    expect(
      converted.subItems.map(({ origin: _origin, ...sub }) => sub),
    ).toEqual(
      legacy.subItems.map((sub) => {
        const { variantOwner: _owner, ...rest } = sub as typeof sub & {
          variantOwner?: unknown;
        };
        return rest;
      }),
    );
    expect(converted.subItems[0]).not.toHaveProperty('origin');
    expect(converted.instance!.answers.choices).toEqual({
      [group.id]: [optionA.id],
      [empty.id]: [],
    });
    const leaves = resolveTemplate(
      converted.instance!,
      converted.instance!.answers,
    );
    expect(leaves.missing).toEqual(['Scegli un’opzione per Vuoto.']);
    expect(
      converted.subItems.slice(1).map((sub) => sub.origin?.stepId),
    ).toEqual(leaves.leaves.map((leaf) => leaf.step.id));
    expect(calculateItem(converted, rate('60'))).toEqual(
      calculateItem({ ...legacy, subItems: converted.subItems }, rate('60')),
    );
  });
});
