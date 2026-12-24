import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createEmptyDocument,
  createFiscalPreset2026,
  err,
  meta,
  ok,
  type CashDocument,
  type FuelEvidence,
  type Quote,
  type QuoteSubItem,
  type ReusableSubItem,
  type ChoiceStep,
  type TravelStep,
} from '../../src/domain/model';
import { emptyAnswers } from '../../src/domain/template-steps';
import { answers, choice, row, time, voce } from '../fixtures/template-steps';
import { snapshotProfile } from '../../src/domain/refresh';
import { quoteTitle } from '../../src/domain/quotes';
import type { ArchiveSession } from '../../src/shared/archive';
import { AppState } from '../../src/renderer/state';
import { useQuoteController } from '../../src/renderer/hooks/use-quote-controller';
import { toast } from '../../src/renderer/components/ui/toast';

function session(document: CashDocument, path = 'Cash.json'): ArchiveSession {
  return {
    path,
    document,
    readOnly: false,
    token: {
      documentId: document.documentId,
      revision: document.revision,
    },
  };
}

function setup(hasToken = true, configure?: (document: CashDocument) => void) {
  const document = createEmptyDocument();
  const profile = createFiscalPreset2026();
  profile.confirmed = true;
  profile.desiredMonthlyNet = '3000.00';
  document.profiles.push(profile);
  const snapshot = snapshotProfile(profile, '0.00');
  if (!snapshot.ok) throw new Error(snapshot.error.message);
  const vehicle = {
    ...meta(),
    name: 'Auto',
    fuel: 'Benzina' as const,
    consumption: '20',
    consumptionUnit: 'km/l' as const,
    annualKm: '10000',
    annualInsurance: '500',
    annualTax: '200',
    annualMaintenance: '300',
  };
  document.vehicles.push(vehicle);
  document.settings = {
    fuelTerritory: 'Lazio',
    defaultVehicleId: vehicle.id,
    fic: {
      enabled: true,
      company: { id: '1', name: 'Studio' },
      product: { id: '2', name: 'Consulenza' },
    },
  };
  const travel: Extract<ReusableSubItem, { kind: 'travel' }> = {
    ...meta(),
    kind: 'travel',
    description: 'Visita',
    roundTrip: true,
    occurrences: 1,
    distanceKmPerOccurrence: '40.0',
    travelMinutesPerOccurrence: 60,
  };
  const leaf = (): TravelStep => ({ ...structuredClone(travel), ...meta() });
  const option = { ...meta(), name: 'Visita', steps: [leaf()] };
  const group = choice('Modalità', [option], { defaultOptionIds: [option.id] });
  // Nothing chosen yet: the Trasferta below was added by hand.
  const item = {
    ...row([voce([group], 'Lavoro')], answers({ choices: { [group.id]: [] } })),
    name: 'Lavoro',
    chosenPrice: '100.00',
    subItems: [
      {
        ...travel,
        ...meta(),
        vehicleId: vehicle.id,
        totalDistanceKm: '40.0',
        totalMinutes: 60,
      },
    ],
  };
  const client = {
    source: 'fatture_in_cloud' as const,
    companyId: '1',
    clientId: '3',
    displayName: 'Cliente',
  };
  const quote: Quote = {
    number: 1,
    ...meta(),
    date: '2026-10-02',
    profileId: profile.id,
    profileSnapshot: snapshot.value,
    client,
    items: [item],
    snapshotRevision: 0,
    exportAttempts: [],
  };
  document.quotes.push(quote);
  document.nextQuoteNumber = 2;
  const template = {
    ...meta(),
    name: 'Modello',
    parameters: [],
    references: [],
    items: [voce([leaf()], 'Lavoro')],
  };
  document.catalog.templates.push(template);
  let complete!: () => void;
  const pending = new Promise<void>((resolve) => {
    complete = resolve;
  });
  const fuel: FuelEvidence = {
    fuel: 'Benzina',
    mode: 'SELF',
    territory: 'Lazio',
    network: 'NON_AUTOSTRADALE',
    price: '1.900',
    priceUnit: 'EUR/l',
    referenceDate: '2026-10-01',
    acquiredAt: '2026-10-02T10:00:00Z',
  };
  const save = vi.fn<Window['cash']['archive']['save']>(async (path, saved) =>
    ok(session({ ...saved, revision: saved.revision + 1 }, path)),
  );
  const verifyProduct = vi.fn(async () => {
    await pending;
    return ok({ id: '2', name: 'Consulenza' });
  });
  const exportQuote = vi.fn<Window['cash']['fic']['exportQuote']>(async () =>
    ok({ outcome: 'success', remoteDocumentId: 'remote-1' }),
  );
  vi.stubGlobal('window', {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    cash: {
      setDirty: vi.fn(),
      archive: { save },
      mimit: {
        latestFuelPrice: vi.fn(async () => {
          await pending;
          return ok(fuel);
        }),
      },
      fic: { verifyProduct, exportQuote },
    },
  });
  const state = new AppState();
  configure?.(document);
  state.acceptNativeSession(session(document));
  const setActiveQuoteId = vi.fn();
  let controller!: ReturnType<typeof useQuoteController>;
  function Harness() {
    controller = useQuoteController({
      doc: document,
      hasToken,
      appState: state,
      activeQuoteId: quote.id,
      setActiveQuoteId,
      requestDelete: vi.fn(),
    });
    return null;
  }
  renderToStaticMarkup(<Harness />);
  const operations = {
    saveTravel: () => controller.saveTravel(item.id, travel),
    addReusable: () => controller.addReusable(item.id, travel),
    switchVariant: () =>
      controller.reconfigureItem(
        item.id,
        answers({ choices: { [group.id]: [option.id] } }),
        {},
        true,
      ),
    insertTemplate: () =>
      controller.insertTemplate(template.id, emptyAnswers(), {}),
    performRefresh: () => controller.performRefresh(),
    performExport: () =>
      controller.performExport(client, [
        { itemIds: [item.id], description: item.name },
      ]),
  };
  return {
    state,
    document,
    quote,
    complete,
    operations,
    save,
    verifyProduct,
    exportQuote,
    controller,
    setActiveQuoteId,
    item,
  };
}

describe('conversione del tipo di righe e sottorighe', () => {
  it('svuota una riga complessa conservando identità, nome, prezzo e posizione', async () => {
    const { state, controller, item, save } = setup(true, (doc) => {
      doc.quotes[0]!.layout = [
        {
          kind: 'container',
          id: meta().id,
          name: 'Sede',
          itemIds: [doc.quotes[0]!.items[0]!.id],
        },
      ];
    });
    const before = structuredClone(state.document!.quotes[0]!);
    expect(controller.makeItemGeneric(item)).toBe(true);
    const after = state.document!.quotes[0]!;
    expect(after.items[0]).toMatchObject({
      id: item.id,
      createdAt: item.createdAt,
      name: item.name,
      chosenPrice: item.chosenPrice,
      subItems: [],
    });
    expect(after.layout).toEqual(before.layout);
    await state.save();
    expect(save.mock.calls.at(-1)![1].quotes[0]!.items[0]!.subItems).toEqual(
      [],
    );
  });

  it('non rende generica una riga modificata dopo la richiesta di conferma o in sola lettura', () => {
    const { state, controller, item } = setup();
    const expected = structuredClone(item);
    controller.renameItem(item.id, 'Aggiornata');
    const before = structuredClone(state.document);
    expect(controller.makeItemGeneric(expected)).toBe(false);
    expect(state.document).toEqual(before);
    state.session!.readOnly = true;
    expect(
      controller.makeItemGeneric(state.document!.quotes[0]!.items[0]!),
    ).toBe(false);
    expect(state.document).toEqual(before);
  });

  it.each(['implicit', 'root', 'container'] as const)(
    'accorpa un template in una riga mantenendo identita, posizione e prezzo (%s)',
    async (position) => {
      const { controller, state, document, item, save } = setup(true, (doc) => {
        const quote = doc.quotes[0]!;
        const sibling = {
          ...meta(),
          name: 'Successiva',
          subItems: [],
        };
        quote.items.push(sibling);
        if (position === 'root')
          quote.layout = quote.items.map((entry) => ({
            kind: 'item',
            itemId: entry.id,
          }));
        if (position === 'container')
          quote.layout = [
            {
              kind: 'container',
              id: meta().id,
              name: 'Sede',
              itemIds: quote.items.map((entry) => entry.id),
            },
          ];
        doc.catalog.templates[0]!.items = ['Prima', 'Seconda'].map((name) =>
          voce([time(name, 30)], name),
        );
      });
      expect(
        await controller.insertTemplate(
          document.catalog.templates[0]!.id,
          emptyAnswers(),
          {},
          undefined,
          undefined,
          item,
        ),
      ).toBe(true);
      const after = state.document!.quotes[0]!;
      const first = after.items.find((entry) => entry.id === item.id)!;
      expect(first).toMatchObject({
        id: item.id,
        name: 'Modello',
        chosenPrice: '100.00',
        createdAt: item.createdAt,
        subItems: [
          { kind: 'time', description: 'Prima', minutes: 30 },
          { kind: 'time', description: 'Seconda', minutes: 30 },
        ],
      });
      expect(after.items).toHaveLength(2);
      const order = after.layout
        ? after.layout.flatMap((entry) =>
            entry.kind === 'item' ? [entry.itemId] : entry.itemIds,
          )
        : after.items.map((entry) => entry.id);
      expect(order).toEqual([item.id, document.quotes[0]!.items[1]!.id]);
      if (position === 'container') expect(after.layout).toHaveLength(1);
      await state.save();
      expect(save.mock.calls.at(-1)![1].quotes[0]!.layout).toEqual(
        after.layout,
      );
    },
  );

  it('mantiene la riga originale se cambia durante la preparazione del template', async () => {
    const { state, controller, item, document, complete } = setup();
    const pending = controller.insertTemplate(
      document.catalog.templates[0]!.id,
      emptyAnswers(),
      {},
      undefined,
      undefined,
      item,
    );
    controller.renameItem(item.id, 'Aggiornata');
    await state.save();
    const before = structuredClone(state.document);
    complete();
    expect(await pending).toBe(false);
    expect(state.document).toEqual(before);
  });

  const sources: QuoteSubItem[] = [
    { ...meta(), kind: 'time', description: 'Intervento', minutes: 90 },
    { ...meta(), kind: 'expense', description: 'Intervento', amount: '25.00' },
    {
      ...meta(),
      kind: 'travel',
      description: 'Intervento',
      roundTrip: false,
      occurrences: 2,
      distanceKmPerOccurrence: '30',
      travelMinutesPerOccurrence: 45,
      totalDistanceKm: '60',
      totalMinutes: 90,
      vehicleCostPerKm: '0.333333',
      totalCost: '20.00',
    },
  ];
  for (const source of sources) {
    for (const kind of ['time', 'expense', 'travel'] as const) {
      if (source.kind === kind) continue;
      it(`converte ${source.kind} in ${kind}, conserva identità e prezzo e salva senza campi residui`, async () => {
        const { state, controller, item, save } = setup();
        expect(
          state.mutate((doc) => {
            delete doc.quotes[0]!.items[0]!.instance;
            doc.quotes[0]!.items[0]!.subItems = [source];
          }),
        ).toBe(true);
        const expected = state.document!.quotes[0]!.items[0]!.subItems[0]!;
        expect(await controller.changeItemType(item.id, kind, expected)).toBe(
          source.id,
        );
        const changed = state.document!.quotes[0]!.items[0]!;
        expect(changed.chosenPrice).toBe('100.00');
        expect(changed.name).toBe(item.name);
        expect(changed.subItems).toHaveLength(1);
        expect(changed.subItems[0]).toMatchObject({
          kind,
          id: source.id,
          createdAt: source.createdAt,
          description: source.description,
        });
        for (const key of [
          'minutes',
          'amount',
          'distanceKmPerOccurrence',
          'travelMinutesPerOccurrence',
          'totalDistanceKm',
          'totalMinutes',
          'totalCost',
          'fuelEvidence',
        ]) {
          expect(changed.subItems[0]).not.toHaveProperty(key);
        }
        if (kind === 'travel')
          expect(changed.subItems[0]).toMatchObject({
            roundTrip: true,
            occurrences: 1,
          });
        await state.save();
        expect(
          save.mock.calls.at(-1)![1].quotes[0]!.items[0]!.subItems[0]!.kind,
        ).toBe(kind);
      });
    }
  }

  it('crea una sottoriga persistente anche convertendo una riga generica vuota', async () => {
    const { state, controller, item } = setup();
    state.mutate((doc) => {
      const target = doc.quotes[0]!.items[0]!;
      target.subItems = [];
      delete target.instance;
    });
    expect(await controller.changeItemType(item.id, 'expense')).toBeTruthy();
    expect(state.document!.quotes[0]!.items[0]!.subItems).toMatchObject([
      { kind: 'expense', description: item.name },
    ]);
  });

  it('converte una sottoriga variante senza cambiare le altre e segnala la modifica manuale', async () => {
    const { state, controller, item } = setup();
    state.mutate((doc) => {
      const target = doc.quotes[0]!.items[0]!;
      const modes = target.instance!.items[0]!.steps[0] as ChoiceStep;
      target.instance!.answers.choices[modes.id] = [modes.options[0]!.id];
      target.subItems[0]!.origin = {
        stepId: modes.options[0]!.steps[0]!.id,
      };
      target.subItems.push(sources[0]!);
    });
    const before = structuredClone(state.document!.quotes[0]!.items[0]!);
    const source = before.subItems[0]!;
    expect(
      await controller.changeItemType(item.id, 'expense', source, source.id),
    ).toBe(source.id);
    const after = state.document!.quotes[0]!.items[0]!;
    expect(after.subItems[0]).toMatchObject({
      origin: source.origin,
      manuallyModified: true,
    });
    expect(after.subItems[1]).toEqual(before.subItems[1]);
    expect(after.instance).toEqual(before.instance);
  });

  it('rifiuta la conversione di un aggregato e le conferme riferite a dati superati', async () => {
    const { state, controller, item } = setup();
    const source = structuredClone(
      state.document!.quotes[0]!.items[0]!.subItems[0]!,
    );
    const original = structuredClone(state.document);
    expect(await controller.changeItemType(item.id, 'expense', source)).toBe(
      false,
    );
    expect(state.document).toEqual(original);
    state.mutate((doc) => {
      doc.quotes[0]!.items[0]!.subItems[0]!.description = 'Aggiornata';
    });
    const changed = structuredClone(state.document);
    expect(
      await controller.changeItemType(item.id, 'expense', source, source.id),
    ).toBe(false);
    expect(state.document).toEqual(changed);
    expect(state.error?.code).toBe('CONFLICT');
  });

  it('rifiuta la conversione in sola lettura e dopo un cambio di archivio', async () => {
    const { state, controller, item } = setup();
    const source = state.document!.quotes[0]!.items[0]!.subItems[0]!;
    const original = structuredClone(state.document);
    state.session!.readOnly = true;
    expect(
      await controller.changeItemType(item.id, 'expense', source, source.id),
    ).toBe(false);
    state.session!.readOnly = false;
    state.acceptNativeSession(session(state.document!, 'other.json'));
    expect(
      await controller.changeItemType(item.id, 'expense', source, source.id),
    ).toBe(false);
    expect(state.document).toEqual(original);
  });
});

describe('contesto delle operazioni asincrone sui preventivi', () => {
  it('assegna numeri diversi anche a due creazioni consecutive prima di un nuovo render', async () => {
    const { state, controller, setActiveQuoteId } = setup();
    expect(controller.newQuote()).toBe(true);
    expect(controller.newQuote()).toBe(true);
    await state.save();
    expect(state.document!.quotes.map((quote) => quote.number)).toEqual([
      1, 2, 3,
    ]);
    expect(state.document!.nextQuoteNumber).toBe(4);
    expect(setActiveQuoteId).toHaveBeenCalledTimes(2);
    expect(setActiveQuoteId.mock.calls[0]![0]).not.toBe(
      setActiveQuoteId.mock.calls[1]![0],
    );
  });

  it('una creazione rifiutata in sola lettura non modifica il progressivo', () => {
    const { state, controller, setActiveQuoteId } = setup();
    state.session!.readOnly = true;
    expect(controller.newQuote()).toBe(false);
    expect(state.document!.nextQuoteNumber).toBe(2);
    expect(state.document!.quotes).toHaveLength(1);
    expect(setActiveQuoteId).not.toHaveBeenCalled();
  });
  it('updates item and aggregate timestamps without changing identities', () => {
    const { state, controller, quote, item, document } = setup();
    const time = new Date(Date.now() + 1000);
    vi.setSystemTime(time);
    expect(controller.updateChosenPrice(item.id, '150')).toBe(true);
    const changed = state.document!.quotes[0]!;
    expect(changed).toMatchObject({
      id: quote.id,
      createdAt: quote.createdAt,
      updatedAt: time.toISOString(),
    });
    expect(changed.items[0]).toMatchObject({
      id: item.id,
      createdAt: item.createdAt,
      updatedAt: time.toISOString(),
      chosenPrice: '150.00',
    });
    expect(changed.items[0]!.subItems[0]!.updatedAt).toBe(
      item.subItems[0]!.updatedAt,
    );
    expect(state.document!.vehicles[0]!.updatedAt).toBe(
      document.vehicles[0]!.updatedAt,
    );
  });
  it.each([
    'saveTravel',
    'addReusable',
    'switchVariant',
    'insertTemplate',
    'performRefresh',
    'performExport',
  ] as const)('touches the quote after %s', async (operation) => {
    const { state, operations, complete, quote } = setup();
    const time = new Date(Date.now() + 1000);
    vi.setSystemTime(time);
    complete();
    expect(await operations[operation]()).toBe(true);
    expect(state.document!.quotes[0]).toMatchObject({
      id: quote.id,
      createdAt: quote.createdAt,
      updatedAt: time.toISOString(),
    });
  });
  it('senza token locale blocca ricerca ed export ma consente modifiche locali', async () => {
    const { state, controller, operations, verifyProduct, exportQuote } =
      setup(false);
    await controller.searchRemoteClients('Cliente');
    expect(state.error?.code).toBe('CREDENTIALS');
    expect(await operations.performExport()).toBe(false);
    expect(verifyProduct).not.toHaveBeenCalled();
    expect(exportQuote).not.toHaveBeenCalled();
    expect(controller.addItem('Lavoro offline')).toBe(true);
    expect(state.document?.quotes[0]?.client?.displayName).toBe('Cliente');
  });
  it('richiede conferma esplicita per associare un profilo di un altro anno', () => {
    const { state, document, controller, quote } = setup();
    const profile = createFiscalPreset2026();
    Object.assign(profile, {
      year: 2025,
      confirmed: true,
      desiredMonthlyNet: '3000.00',
    });
    document.profiles.push(profile);
    expect(controller.updateQuote({ profileId: profile.id })).toBe(
      'year-mismatch',
    );
    expect(state.document?.quotes[0]?.profileId).toBe(quote.profileId);
    expect(controller.updateQuote({ profileId: profile.id }, true)).toBe(
      'updated',
    );
    expect(state.document?.quotes[0]?.profileSnapshot?.year).toBe(2025);
  });
  it('data, sede e provvigione non rifanno la fotografia del profilo', () => {
    const { state, document, controller, quote, save } = setup();
    const taken = structuredClone(quote.profileSnapshot);
    // An unchanged field saves nothing at all.
    expect(controller.updateQuote({ commission: '' })).toBe('updated');
    expect(controller.updateQuote({ date: quote.date })).toBe('updated');
    expect(save).not.toHaveBeenCalled();
    // The profile changes, then goes: only «Aggiorna» or a new choice may tell the quote.
    document.profiles[0]!.desiredMonthlyNet = '9000.00';
    expect(controller.updateQuote({ commission: '10' })).toBe('updated');
    document.profiles.length = 0;
    expect(controller.updateQuote({ date: '2026-10-03' })).toBe('updated');
    expect(controller.updateQuote({ mainSiteId: '' })).toBe('updated');
    expect(state.document!.quotes[0]).toMatchObject({
      date: '2026-10-03',
      commission: '10.00',
      profileId: quote.profileId,
      profileSnapshot: taken,
    });
  });
  it.each([false, true])(
    'salva una trasferta verso un fornitore (cliente presente: %s)',
    async (withClient) => {
      const { state, document, quote, complete, controller, item } = setup();
      if (!withClient) delete quote.client;
      const departure = { ...meta(), name: 'Laboratorio' };
      const supplier = { ...meta(), name: 'Fornitore ABC' };
      document.sites.push(departure, supplier);
      complete();
      expect(
        await controller.saveTravel(item.id, {
          description: 'Ritiro server',
          departureSiteId: departure.id,
          destinationSiteId: supplier.id,
          roundTrip: true,
          occurrences: 1,
          distanceKmPerOccurrence: '40.0',
          travelMinutesPerOccurrence: 60,
        }),
      ).toBe(true);
      expect(
        state.document?.quotes[0]?.items[0]?.subItems.at(-1),
      ).toMatchObject({
        kind: 'travel',
        departure: { sourceId: departure.id },
        destination: { sourceId: supplier.id },
      });
    },
  );
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const operations = [
    'saveTravel',
    'addReusable',
    'switchVariant',
    'insertTemplate',
    'performRefresh',
    'performExport',
  ] as const;
  it.each(operations)(
    '%s non modifica un altro archivio neppure con gli stessi UUID entità',
    async (operation) => {
      const test = setup();
      const result = test.operations[operation]();
      const other = {
        ...structuredClone(test.document),
        documentId: meta().id,
      };
      test.state.acceptNativeSession(session(other, 'Other.json'));
      const before = structuredClone(test.state.document);
      test.complete();
      await expect(result).resolves.toBe(false);
      expect(test.state.document).toEqual(before);
      expect(test.state.error?.code).toBe('CONFLICT');
      expect(test.exportQuote).not.toHaveBeenCalled();
    },
  );
  it.each(operations)(
    '%s gestisce la rimozione del preventivo senza eccezioni',
    async (operation) => {
      const test = setup();
      const result = test.operations[operation]();
      test.state.mutate((document) => {
        document.quotes = [];
      });
      test.complete();
      await expect(result).resolves.toBe(false);
      expect(test.state.document?.quotes).toEqual([]);
      expect(test.state.error?.code).toBe('CONFLICT');
    },
  );
  it.each(operations)(
    '%s mantiene il normale flusso nello stesso contesto',
    async (operation) => {
      const test = setup();
      const before = structuredClone(test.state.document);
      const result = test.operations[operation]();
      test.complete();
      await expect(result).resolves.toBe(true);
      expect(test.state.document).not.toEqual(before);
      expect(test.state.error).toBeNull();
    },
  );
  it('non sovrascrive modifiche al preventivo arrivate durante il refresh', async () => {
    const test = setup();
    const result = test.operations.performRefresh();
    test.state.mutate((document) => {
      document.quotes[0]!.items[0]!.name = 'Modificato';
    });
    test.complete();
    await expect(result).resolves.toBe(false);
    expect(test.state.document?.quotes[0]?.items[0]?.name).toBe('Modificato');
  });
  it('rileva un cambio archivio seguito dalla riapertura dello stesso documento', async () => {
    const test = setup();
    const result = test.operations.saveTravel();
    test.state.acceptNativeSession(
      session(createEmptyDocument(), 'Other.json'),
    );
    test.state.acceptNativeSession(session(test.document));
    test.complete();
    await expect(result).resolves.toBe(false);
    expect(test.state.document).toEqual(test.document);
  });
  it('non invia a FIC se cambia archivio durante il salvataggio del tentativo', async () => {
    const test = setup();
    let started!: () => void;
    const saving = new Promise<void>((resolve) => {
      started = resolve;
    });
    let finish!: () => void;
    const pendingSave = new Promise<void>((resolve) => {
      finish = resolve;
    });
    test.save.mockImplementationOnce(async (path, document) => {
      started();
      await pendingSave;
      return ok(session(document, path));
    });
    const result = test.operations.performExport();
    test.complete();
    await saving;
    test.state.acceptNativeSession(
      session(createEmptyDocument(), 'Other.json'),
    );
    const before = structuredClone(test.state.document);
    finish();
    await expect(result).resolves.toBe(false);
    expect(test.exportQuote).not.toHaveBeenCalled();
    expect(test.state.document).toEqual(before);
    expect(test.state.error?.code).toBe('CONFLICT');
  });
  it('non registra la risposta export in un archivio aperto durante l’invio', async () => {
    const test = setup();
    let started!: () => void;
    const sending = new Promise<void>((resolve) => {
      started = resolve;
    });
    let finish!: () => void;
    const pendingExport = new Promise<void>((resolve) => {
      finish = resolve;
    });
    test.exportQuote.mockImplementationOnce(async () => {
      started();
      await pendingExport;
      return ok({ outcome: 'success', remoteDocumentId: 'remote-1' });
    });
    const result = test.operations.performExport();
    test.complete();
    await sending;
    expect(test.state.document?.quotes[0]?.exportAttempts[0]?.outcome).toBe(
      'pending',
    );
    test.state.acceptNativeSession(
      session(createEmptyDocument(), 'Other.json'),
    );
    const before = structuredClone(test.state.document);
    finish();
    await expect(result).resolves.toBe(false);
    expect(test.state.document).toEqual(before);
    expect(test.state.error?.code).toBe('EXPORT_UNCERTAIN');
    expect(test.state.error?.details).toContain('Documento FIC: remote-1');
    expect(test.exportQuote).toHaveBeenCalledOnce();
  });
});

describe('persistenza dell’esito export', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-02T10:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('registra un blocco prima della POST come rifiutato e conserva l’errore tipizzato', async () => {
    const test = setup();
    const error = {
      code: 'RATE_LIMIT' as const,
      source: 'FattureInCloud' as const,
      message: 'Attendi 60 secondi.',
    };
    test.exportQuote.mockResolvedValue(
      ok({
        outcome: 'rejected',
        requestSent: false,
        diagnostic: 'Non inviato: Attendi 60 secondi.',
        error,
      }),
    );
    expect(await test.operations.performExport()).toBe(false);
    expect(test.verifyProduct).not.toHaveBeenCalled();
    expect(test.state.document?.quotes[0]?.exportAttempts[0]).toMatchObject({
      outcome: 'rejected',
      diagnostic: expect.stringContaining('Non inviato'),
    });
    expect(test.state.error).toEqual(error);
    expect(test.exportQuote).toHaveBeenCalledOnce();
  });

  it('mostra il rifiuto nel modale senza una seconda notifica sul retro', async () => {
    const test = setup();
    const addToast = vi.spyOn(toast, 'add');
    try {
      const error = {
        code: 'VALIDATION' as const,
        source: 'FattureInCloud' as const,
        message: 'Operazione rifiutata: dati non validi. (HTTP 422)',
        details: ['entity.name: The entity.name field must not be empty.'],
      };
      test.exportQuote.mockResolvedValue(
        ok({
          outcome: 'rejected',
          requestSent: true,
          error,
          diagnostic: error.message,
        }),
      );
      expect(await test.operations.performExport()).toBe(false);
      expect(test.state.error).toEqual(error);
      expect(addToast).not.toHaveBeenCalled();
      expect(test.state.document?.quotes[0]?.exportAttempts[0]?.outcome).toBe(
        'rejected',
      );
      test.state.setError(error);
      expect(addToast).toHaveBeenCalledOnce();
    } finally {
      addToast.mockRestore();
    }
  });

  it('restituisce successo solo dopo il salvataggio finale e registra la data della risposta', async () => {
    const test = setup();
    let started!: () => void;
    const saving = new Promise<void>((resolve) => {
      started = resolve;
    });
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    test.save
      .mockImplementationOnce(async (path, document) =>
        ok(session(document, path)),
      )
      .mockImplementationOnce(async (path, document) => {
        started();
        await pending;
        return ok(session(document, path));
      });
    test.exportQuote.mockImplementationOnce(async () => {
      vi.setSystemTime(new Date('2026-10-02T10:01:00Z'));
      return ok({ outcome: 'success', remoteDocumentId: 'remote-1' });
    });
    let completed = false;
    const result = test.operations.performExport().then((value) => {
      completed = true;
      return value;
    });
    test.complete();
    await saving;
    expect(completed).toBe(false);
    expect(
      test.save.mock.calls[0]?.[1].quotes[0]?.exportAttempts[0]?.outcome,
    ).toBe('pending');
    expect(
      test.save.mock.calls[1]?.[1].quotes[0]?.exportAttempts[0],
    ).toMatchObject({
      outcome: 'success',
      remoteDocumentId: 'remote-1',
      createdAt: '2026-10-02T10:00:00.000Z',
      updatedAt: '2026-10-02T10:01:00.000Z',
    });
    finish();
    await expect(result).resolves.toBe(true);
    expect(test.state.status).toBe('Salvato');
    expect(test.exportQuote).toHaveBeenCalledOnce();
  });

  it.each(['IO', 'CONFLICT'] as const)(
    'conserva la risposta da verificare se il salvataggio finale fallisce con %s',
    async (code) => {
      const test = setup();
      test.save
        .mockImplementationOnce(async (path, document) =>
          ok(session(document, path)),
        )
        .mockResolvedValueOnce(
          err({ code, message: 'Salvataggio non riuscito' }),
        );
      const result = test.operations.performExport();
      test.complete();
      await expect(result).resolves.toBe(false);
      expect(test.state.document?.quotes[0]?.exportAttempts[0]).toMatchObject({
        outcome: 'uncertain',
        remoteDocumentId: 'remote-1',
      });
      expect(test.state.error?.code).toBe('EXPORT_UNCERTAIN');
      expect(test.state.error?.action).toContain('Controlla Fatture in Cloud');
      expect(test.state.error?.details).toContain('Salvataggio non riuscito');
      await vi.runAllTimersAsync();
      expect(test.save).toHaveBeenCalledTimes(2);
      expect(test.exportQuote).toHaveBeenCalledOnce();
      if (code === 'IO') {
        await test.state.save();
        expect(test.save).toHaveBeenCalledTimes(3);
        expect(
          test.save.mock.calls[2]?.[1].quotes[0]?.exportAttempts[0]?.outcome,
        ).toBe('uncertain');
        expect(test.state.status).toBe('Salvato');
        expect(test.exportQuote).toHaveBeenCalledOnce();
      }
    },
  );

  it('persiste un esito remoto incerto e lo mostra senza reinviare', async () => {
    const test = setup();
    test.exportQuote.mockResolvedValueOnce(
      ok({ outcome: 'uncertain', diagnostic: 'Timeout dopo invio' }),
    );
    const result = test.operations.performExport();
    test.complete();
    await expect(result).resolves.toBe(false);
    expect(
      test.save.mock.calls[1]?.[1].quotes[0]?.exportAttempts[0],
    ).toMatchObject({ outcome: 'uncertain', diagnostic: 'Timeout dopo invio' });
    expect(test.state.status).toBe('Salvato');
    expect(test.state.error?.code).toBe('EXPORT_UNCERTAIN');
    expect(test.exportQuote).toHaveBeenCalledOnce();
  });

  it('rende esplicita un’eccezione durante il salvataggio della risposta', async () => {
    const test = setup();
    test.save
      .mockImplementationOnce(async (path, document) =>
        ok(session(document, path)),
      )
      .mockRejectedValueOnce(new Error('IPC interrotto'));
    const result = test.operations.performExport();
    test.complete();
    await expect(result).resolves.toBe(false);
    expect(test.state.document?.quotes[0]?.exportAttempts[0]).toMatchObject({
      outcome: 'uncertain',
      remoteDocumentId: 'remote-1',
    });
    expect(test.state.error?.code).toBe('EXPORT_UNCERTAIN');
    expect(test.exportQuote).toHaveBeenCalledOnce();
  });
});

describe('esito delle modifiche ai preventivi', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('rinomina, aggiorna updatedAt e ripristina il titolo automatico senza alterare i dati del preventivo', async () => {
    const { controller, state, document, save } = setup();
    const before = structuredClone(document.quotes[0]!);
    vi.setSystemTime(new Date(Date.now() + 1000));
    expect(controller.renameQuote('  Configurazione rete sede nord  ')).toBe(
      true,
    );
    const renamed = state.document!.quotes[0]!;
    expect(renamed.customTitle).toBe('Configurazione rete sede nord');
    expect(renamed.updatedAt).not.toBe(before.updatedAt);
    expect({
      ...renamed,
      customTitle: undefined,
      updatedAt: before.updatedAt,
    }).toEqual(before);
    await state.save();
    expect(save.mock.calls.at(-1)?.[1].quotes[0]!.customTitle).toBe(
      renamed.customTitle,
    );
    expect(
      controller.updateClient({
        ...before.client!,
        displayName: 'Altro cliente',
      }),
    ).toBe(true);
    expect(quoteTitle(state.document!.quotes[0]!)).toBe(renamed.customTitle);
    expect(controller.renameQuote(' \t ')).toBe(true);
    expect(state.document!.quotes[0]!).not.toHaveProperty('customTitle');
    expect(quoteTitle(state.document!.quotes[0]!)).toBe(
      `Altro cliente - Preventivo #${before.number}`,
    );
    expect(controller.renameQuote('Nuovo titolo')).toBe(true);
    expect(controller.renameQuote('')).toBe(true);
    expect(state.document!.nextQuoteNumber).toBe(document.nextQuoteNumber);
  });

  it.each(['readOnly', 'conflict', 'pending'])(
    'blocca la rinomina se l’archivio non è modificabile: %s',
    (mode) => {
      const test = setup();
      if (mode === 'readOnly')
        test.state.acceptNativeSession({
          ...session(test.document),
          readOnly: true,
        });
      if (mode === 'conflict') test.state.status = 'Conflitto esterno';
      if (mode === 'pending')
        Object.assign(test.state, { restoringBackup: true });
      expect(test.controller.renameQuote('Titolo')).toBe(false);
      expect(test.state.document).toEqual(test.document);
    },
  );

  it.each(['10,999', '10.999', '-1', 'NaN', 'Infinity'])(
    'rifiuta gli importi non validi %s prima di modificare il preventivo',
    (amount) => {
      const { controller, item, state, document } = setup();
      const mutate = vi.spyOn(state, 'mutate');
      expect(controller.updateQuote({ commission: amount })).toBe('invalid');
      expect(controller.updateChosenPrice(item.id, amount)).toBe(false);
      expect(
        controller.saveSimpleSub(item.id, {
          kind: 'expense',
          description: 'Spesa',
          amount,
        }),
      ).toBe(false);
      expect(mutate).not.toHaveBeenCalled();
      expect(state.error?.code).toBe('VALIDATION');
      expect(state.document).toEqual(document);
    },
  );

  it('persiste gli importi validi del preventivo senza cambiare il valore', () => {
    const { controller, item, state } = setup();
    expect(controller.updateQuote({ commission: '10,9' })).toBe('updated');
    expect(controller.updateChosenPrice(item.id, '100.2')).toBe(true);
    expect(
      controller.saveSimpleSub(item.id, {
        kind: 'expense',
        description: 'Spesa',
        amount: '10,9',
      }),
    ).toBe(true);
    const quote = state.document!.quotes[0]!;
    expect(quote.commission).toBe('10.90');
    expect(quote.items[0]?.chosenPrice).toBe('100.20');
    const expense = quote.items[0]!.subItems.find(
      (sub) => sub.kind === 'expense',
    )!;
    expect(expense).toMatchObject({ amount: '10.90' });
    expect(
      controller.saveSimpleSub(
        item.id,
        { kind: 'expense', description: 'Spesa modificata', amount: '20,25' },
        expense.id,
      ),
    ).toBe(true);
    expect(
      state.document!.quotes[0]!.items[0]!.subItems.find(
        (sub) => sub.id === expense.id,
      ),
    ).toMatchObject({ amount: '20.25' });
  });

  it('salva una voce senza nome e propone il nome del percorso per una trasferta senza descrizione', async () => {
    const { controller, item, state } = setup();

    expect(
      await controller.saveTravel(item.id, {
        description: '   ',
        roundTrip: true,
        occurrences: 1,
      }),
    ).toBe(true);
    expect(state.document!.quotes[0]!.items[0]!.subItems.at(-1)).toMatchObject({
      kind: 'travel',
      description: 'Trasferta - Partenza <--> Destinazione',
    });

    expect(controller.addItem('   ')).toBe(true);
    expect(state.document!.quotes[0]!.items.at(-1)?.name).toBe('');
  });

  it('non segnala aggiornamento o seleziona un nuovo preventivo in sola lettura', () => {
    const test = setup();
    test.state.acceptNativeSession({
      ...session(test.document),
      readOnly: true,
    });
    expect(test.controller.updateQuote({ commission: '10' })).toBe('invalid');
    expect(test.controller.newQuote()).toBe(false);
    expect(test.setActiveQuoteId).not.toHaveBeenCalled();
    expect(test.state.document).toEqual(test.document);
  });

  it('propaga il rifiuto dello schema senza alterare il preventivo', () => {
    const test = setup();
    expect(test.controller.updateQuote({ date: '2026-99-99' })).toBe('invalid');
    expect(test.state.error?.code).toBe('VALIDATION');
    expect(test.state.document).toEqual(test.document);
  });

  it('seleziona il nuovo preventivo solo dopo averlo inserito', () => {
    const test = setup();
    expect(test.controller.newQuote()).toBe(true);
    const selected = test.setActiveQuoteId.mock.calls[0]?.[0];
    expect(
      test.state.document?.quotes.some((quote) => quote.id === selected),
    ).toBe(true);
  });

  it('propaga false da tutti i comandi che salvano o chiudono un editor', async () => {
    const test = setup();
    const mutate = vi.spyOn(test.state, 'mutate').mockReturnValue(false);
    const { controller, item } = test;
    const commands = [
      () => controller.renameQuote('Titolo'),
      () => controller.addItem('Nuova voce'),
      () => controller.renameItem(item.id, 'Nome aggiornato'),
      () => controller.updateChosenPrice(item.id, '200'),
      () =>
        controller.saveSimpleSub(item.id, {
          kind: 'time',
          description: 'Lavoro',
          minutes: 60,
        }),
      () => controller.saveSubToCatalog(item.id, item.subItems[0]!.id),
      () => controller.saveTemplate('Modello', [item.id]),
      ...Object.values(test.operations),
    ];
    test.complete();
    for (const command of commands) {
      mutate.mockClear();
      expect(await command()).toBe(false);
      expect(mutate).toHaveBeenCalledOnce();
    }
    expect(test.state.document).toEqual(test.document);
    expect(test.exportQuote).not.toHaveBeenCalled();
  });
});
it.each(['none', 'same', 'other', 'other-company'] as const)(
  'validates main site client ownership: %s',
  async (kind) => {
    const test = setup();
    const client = test.quote.client!;
    const site = {
      ...meta(),
      name: 'Office',
      ...(kind === 'none'
        ? {}
        : {
            client: {
              ...client,
              clientId: kind === 'other' ? 'different' : client.clientId,
              companyId:
                kind === 'other-company' ? 'different' : client.companyId,
            },
          }),
    };
    test.document.sites.push(site);
    const accepted = kind === 'none' || kind === 'same';
    expect(test.controller.updateQuote({ mainSiteId: site.id })).toBe(
      accepted ? 'updated' : 'invalid',
    );
    await test.state.save();
    expect(test.state.document?.quotes[0]?.mainSite?.sourceId).toBe(
      accepted ? site.id : undefined,
    );
  },
);
it('only permits independent sites without a quote client and clears incompatible sites on client change', async () => {
  const test = setup();
  const site = { ...meta(), name: 'Office', client: test.quote.client! };
  test.document.sites.push(site);
  expect(test.controller.updateQuote({ mainSiteId: site.id })).toBe('updated');
  await test.state.save();
  expect(test.controller.updateClient(undefined)).toBe(true);
  await test.state.save();
  expect(test.state.document?.quotes[0]?.mainSite).toBeUndefined();
  test.quote.client = undefined;
  expect(test.controller.updateQuote({ mainSiteId: site.id })).toBe('invalid');
  const independent = { ...meta(), name: 'Other site' };
  test.document.sites.push(independent);
  expect(test.controller.updateQuote({ mainSiteId: independent.id })).toBe(
    'updated',
  );
  await test.state.save();
});
it.each(['success', 'rejected', 'uncertain'] as const)(
  'persists and visibly reports export outcome %s',
  async (outcome) => {
    const test = setup();
    const diagnostic =
      outcome === 'success' ? undefined : 'HTTP 422: Invalid client data';
    test.exportQuote.mockResolvedValue(
      ok({
        outcome,
        diagnostic,
        ...(outcome === 'success' ? { remoteDocumentId: 'remote-1' } : {}),
      }),
    );
    const sending = test.operations.performExport();
    test.complete();
    expect(await sending).toBe(outcome === 'success');
    expect(test.state.document?.quotes[0]?.exportAttempts[0]).toMatchObject({
      outcome,
      diagnostic,
    });
    if (outcome === 'success') expect(test.state.error).toBeNull();
    else {
      expect(
        [test.state.error?.message, ...(test.state.error?.details ?? [])].join(
          ' ',
        ),
      ).toContain(diagnostic);
      if (outcome === 'uncertain')
        expect(test.state.error?.action).toContain(
          'Controlla Fatture in Cloud',
        );
    }
    expect(test.exportQuote).toHaveBeenCalledOnce();
  },
);
