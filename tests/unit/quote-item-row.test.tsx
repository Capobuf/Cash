import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  createEmptyDocument,
  meta,
  type QuoteItem,
  type QuoteSubItem,
} from '../../src/domain/model';
import {
  convertLegacyQuoteItem,
  type LegacyQuoteItem,
  type LegacyVariantGroup,
} from '../../src/domain/legacy-templates';
import {
  answers,
  choice,
  option,
  row,
  time,
  voce,
} from '../fixtures/template-steps';
import {
  QuoteItemRow,
  type QuoteItemActions,
} from '../../src/renderer/components/quotes/QuoteItemRow';

/** Built in the v0.1.8 shape and converted like the schema 14 migration. */
function legacyNas() {
  const option = { ...meta(), name: 'Nessuna', subItems: [] };
  const group = {
    ...meta(),
    name: 'Configurazione iniziale / storage / RAID',
    options: [option],
  };
  return {
    ...meta(),
    name: 'Installazione/configurazione NAS',
    chosenPrice: '0.00',
    subItems: [
      {
        ...meta(),
        kind: 'time' as const,
        description: 'Installazione',
        minutes: 60,
      },
    ] as LegacyQuoteItem['subItems'],
    variantGroups: [group] as LegacyVariantGroup[],
    variantSelections: [{ groupId: group.id, optionId: option.id }],
  };
}
const nasItem = (): QuoteItem => convertLegacyQuoteItem(legacyNas());

function actions(): QuoteItemActions {
  return {
    changeType: vi.fn(),
    makeGeneric: vi.fn(),
    replaceWithTemplate: vi.fn(),
    rename: vi.fn(),
    saveSimpleSub: vi.fn(),
    updateChosenPrice: vi.fn(),
    editSub: vi.fn(),
    saveSub: vi.fn(),
    changeVariant: vi.fn(),
    configure: vi.fn(),
    addSub: vi.fn(),
    addCatalog: vi.fn(),
    duplicate: vi.fn(),
    changeKind: vi.fn(),
    requestDelete: vi.fn(),
  };
}

describe('azioni della voce del preventivo', () => {
  it.each<QuoteSubItem>([
    { ...meta(), kind: 'time', description: 'Installazione', minutes: 60 },
    {
      ...meta(),
      kind: 'expense',
      description: 'Installazione',
      amount: '20.00',
    },
    {
      ...meta(),
      kind: 'travel',
      description: 'Installazione',
      roundTrip: true,
      occurrences: 1,
    },
  ])(
    'mostra solo la principale per una singola $kind anche se espansa',
    (sub) => {
      const item: QuoteItem = {
        ...meta(),
        name: 'Installazione',
        subItems: [sub],
      };
      const html = renderToStaticMarkup(
        <QuoteItemRow
          item={item}
          doc={createEmptyDocument()}
          actions={actions()}
          expanded
        />,
      );
      expect(html.match(/role="row"/g)).toHaveLength(1);
      expect(html).not.toContain('data-quote-sub=');
      expect(html).not.toContain('data-quote-parent=');
      expect(html).not.toContain('Apri o chiudi');
      expect(html).toContain(`id="quote-sub-${sub.id}"`);
      if (sub.kind === 'time')
        expect(html).toContain('Durata di Installazione');
      if (sub.kind === 'expense')
        expect(html).toContain('Spese di Installazione');
      if (sub.kind === 'travel')
        expect(html).toContain('Configura trasferta di Installazione');
    },
  );

  it('evidenzia i dati mancanti sulla riga semplice senza mostrare la sottoriga', () => {
    const sub: QuoteSubItem = {
      ...meta(),
      kind: 'time',
      description: 'Installazione',
    };
    const item: QuoteItem = {
      ...meta(),
      name: 'Installazione',
      subItems: [sub],
    };
    const html = renderToStaticMarkup(
      <QuoteItemRow
        item={item}
        doc={createEmptyDocument()}
        actions={actions()}
        missingTargets={[
          {
            id: `quote-sub-${sub.id}`,
            itemId: item.id,
            message: 'Durata mancante',
          },
        ]}
      />,
    );
    expect(html.match(/role="row"/g)).toHaveLength(1);
    expect(html).toContain('Durata mancante');
    expect(html).toContain(`aria-describedby="quote-missing-${item.id}"`);
    expect(html).not.toContain('data-quote-sub=');
  });

  it('mostra i dettagli con due sottorighe e torna a una riga quando ne rimane una', () => {
    const item: QuoteItem = {
      ...meta(),
      name: 'Installazione',
      subItems: [
        { ...meta(), kind: 'time', description: 'Lavoro', minutes: 60 },
        {
          ...meta(),
          kind: 'expense',
          description: 'Materiali',
          amount: '20.00',
        },
      ],
    };
    const render = () =>
      renderToStaticMarkup(
        <QuoteItemRow
          item={item}
          doc={createEmptyDocument()}
          actions={actions()}
          expanded
        />,
      );
    expect(render().match(/data-quote-sub=/g)).toHaveLength(2);
    expect(render()).toContain('Apri o chiudi Installazione');
    item.subItems.pop();
    expect(render().match(/role="row"/g)).toHaveLength(1);
    expect(render()).not.toContain('Apri o chiudi');
  });

  it('mostra nome editabile e azioni contestuali nella riga senza dialog', () => {
    const item = {
      ...meta(),
      name: 'Installazione',
      subItems: [],
    };
    const html = renderToStaticMarkup(
      <QuoteItemRow
        item={item}
        doc={createEmptyDocument()}
        actions={{
          changeType: vi.fn(),
          makeGeneric: vi.fn(),
          replaceWithTemplate: vi.fn(),
          rename: vi.fn(),
          saveSimpleSub: vi.fn(),
          updateChosenPrice: vi.fn(),
          editSub: vi.fn(),
          saveSub: vi.fn(),
          changeVariant: vi.fn(),
          configure: vi.fn(),
          configure: vi.fn(),
          addSub: vi.fn(),
          addCatalog: vi.fn(),
          duplicate: vi.fn(),
          changeKind: vi.fn(),
          requestDelete: vi.fn(),
        }}
      />,
    );

    expect(html).toContain('aria-label="Nome voce Installazione"');
    expect(html).toContain('aria-label="Azioni voce Installazione"');
    expect(html).toContain('aria-label="Aggiungi sottoriga a Installazione"');
    expect(html).not.toContain('aria-label="Azioni per Installazione"');
  });

  it('nasconde varianti e attività nella voce chiusa mantenendo il riepilogo', () => {
    const html = renderToStaticMarkup(
      <QuoteItemRow
        item={nasItem()}
        rates={{ hourly: '100.00', expenseFactor: '1' }}
        doc={createEmptyDocument()}
        actions={actions()}
      />,
    );

    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('Configurazione iniziale / storage / RAID');
    expect(html).not.toContain('Attività e costi');
    expect(html).toContain('Installazione/configurazione NAS');
    expect(html).toContain('Prezzo scelto');
    expect(html).toContain('Prezzo consigliato');
    expect(html).toContain(
      'aria-label="Nome voce Installazione/configurazione NAS"',
    );
  });

  it('rivela varianti e selezione quando si apre un dato tecnico mancante', () => {
    const legacy = legacyNas();
    const item = convertLegacyQuoteItem(legacy);
    const html = renderToStaticMarkup(
      <QuoteItemRow
        item={item}
        rates={{ hourly: '100.00', expenseFactor: '1' }}
        doc={createEmptyDocument()}
        actions={actions()}
        missingTargets={[
          {
            id: `quote-technical-${item.id}`,
            itemId: item.id,
            message: 'Completa le attività.',
          },
        ]}
      />,
    );

    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('Configurazione iniziale / storage / RAID');
    expect(html).toContain(`value="${legacy.variantSelections[0]!.optionId}"`);
    expect(html).toContain('data-quote-sub=');
    expect(html).toContain('Completa le attività.');
  });
  it('affianca ogni selettore alle proprie spese senza mescolare gruppi o duplicare il prezzo scelto', () => {
    const legacy = legacyNas();
    const firstGroup = legacy.variantGroups[0]!;
    // Variant subs come from their option's definitions.
    firstGroup.options[0]!.subItems.push({
      kind: 'expense',
      description: 'Dischi RAID',
      amount: '100.00',
    });
    const secondOption = {
      ...meta(),
      name: 'Esteso',
      subItems: [
        {
          kind: 'expense' as const,
          description: 'Licenza supporto',
          amount: '20.00',
        },
      ],
    };
    const secondGroup = {
      ...meta(),
      name: 'Supporto',
      options: [secondOption],
    };
    legacy.variantGroups.push(secondGroup);
    legacy.variantSelections.push({
      groupId: secondGroup.id,
      optionId: secondOption.id,
    });
    const firstExpense = {
      ...meta(),
      kind: 'expense' as const,
      description: 'Dischi RAID',
      amount: '100.00',
      variantOwner: {
        groupId: firstGroup.id,
        optionId: firstGroup.options[0]!.id,
        definitionIndex: 0,
      },
    };
    const secondExpense = {
      ...meta(),
      kind: 'expense' as const,
      description: 'Licenza supporto',
      amount: '20.00',
      variantOwner: {
        groupId: secondGroup.id,
        optionId: secondOption.id,
        definitionIndex: 0,
      },
    };
    legacy.subItems.push(secondExpense, firstExpense);
    const item = convertLegacyQuoteItem(legacy);
    const html = renderToStaticMarkup(
      <QuoteItemRow
        item={item}
        rates={{ hourly: '50.00', expenseFactor: '1' }}
        doc={createEmptyDocument()}
        actions={actions()}
        missingTargets={[
          {
            id: `quote-technical-${item.id}`,
            itemId: item.id,
            message: 'Dettagli',
          },
        ]}
      />,
    );
    const firstSelector = html.indexOf(
      `data-quote-variant-selector="${firstGroup.id}"`,
    );
    const secondSelector = html.indexOf(
      `data-quote-variant-selector="${secondGroup.id}"`,
    );
    const firstRow = html.indexOf(`id="quote-sub-${firstExpense.id}"`);
    const secondRow = html.indexOf(`id="quote-sub-${secondExpense.id}"`);
    expect(secondRow).toBeLessThan(secondSelector);
    expect(secondSelector).toBeLessThan(firstRow);
    expect(firstRow).toBeLessThan(firstSelector);
    expect(html.slice(firstRow)).toContain(
      `id="variant-${item.id}-${firstGroup.id}"`,
    );
    expect(html.slice(firstRow)).toContain('Importo Dischi RAID');
    expect(html).toContain(
      `aria-describedby="variant-${item.id}-${firstGroup.id}-label"`,
    );
    expect(html).toContain(
      `aria-describedby="variant-${item.id}-${secondGroup.id}-label"`,
    );
    expect(html.match(/aria-label="Prezzo scelto di /g)).toHaveLength(1);
    expect(item.subItems.at(-1)!.id).toBe(firstExpense.id);
  });

  it('non offre il menu a scelta singola per una scelta multipla: perderebbe le altre opzioni', () => {
    const office = option('Office', [time('Office', 10)]);
    const erp = option('Gestionale', [time('Gestionale', 40)]);
    const apps = choice('Applicazioni', [office, erp], { mode: 'multiple' });
    const plan = option('Base', [time('Gestione', 15)]);
    const single = choice('Gestione', [plan]);
    const item = row(
      [voce([apps, single])],
      answers({
        choices: { [apps.id]: [office.id, erp.id], [single.id]: [plan.id] },
      }),
    );
    item.subItems = [office, erp, plan].map((entry) => ({
      ...meta(),
      kind: 'time',
      description: entry.name,
      minutes: 10,
      origin: { stepId: entry.steps[0]!.id },
    }));
    const html = renderToStaticMarkup(
      <QuoteItemRow
        item={item}
        doc={createEmptyDocument()}
        actions={actions()}
        expanded
      />,
    );
    expect(html).toContain('value="Office"');
    expect(html).toContain('value="Gestionale"');
    expect(html).not.toContain(`variant-${item.id}-${apps.id}`);
    expect(html).toContain(`id="variant-${item.id}-${single.id}"`);
  });
});
