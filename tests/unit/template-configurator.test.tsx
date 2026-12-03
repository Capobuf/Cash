import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  meta,
  type ConditionStep,
  type OptionalStep,
  type Site,
  type TemplateAnswers,
  type TemplateParameter,
  type TemplateReference,
  type TravelStep,
} from '../../src/domain/model';
import {
  configure,
  TemplateConfigurator,
  type TravelEnv,
} from '../../src/renderer/components/quotes/TemplateConfigurator';
import {
  answers,
  choice,
  option,
  source,
  time,
  voce,
} from '../fixtures/template-steps';

vi.mock('@/components/ui/selection-field', () => {
  const select = ({
    id,
    value,
    options,
  }: {
    id: string;
    value: string;
    options: { value: string; label: string }[];
  }) =>
    createElement(
      'div',
      { id, 'data-selected-value': value },
      options.map((entry) =>
        createElement('span', { key: entry.value }, entry.label),
      ),
    );
  return { SelectField: select, SearchableSelect: select };
});

describe('configuratore del template', () => {
  const office: Site = { ...meta(), name: 'Ufficio' };
  const shop: Site = { ...meta(), name: 'Negozio PC' };
  const customer: Site = { ...meta(), name: 'Sede cliente' };
  const supplier: TemplateReference = {
    ...meta(),
    label: 'Fornitore',
    kind: 'site',
  };
  const price: TemplateParameter = {
    ...meta(),
    label: 'Costo PC',
    type: 'amount',
    required: true,
  };
  const yes = option('Sì');
  const transfer = choice('Trasferimento dati?', [yes, option('No')]);
  transfer.defaultOptionIds = [transfer.options[1]!.id];
  const complexity = choice('Complessità', [
    option('Base', [time('Trasferimento', 30)]),
  ]);
  const onlyIfYes: ConditionStep = {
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
  const apps: OptionalStep = {
    ...meta(),
    kind: 'optional',
    name: 'Applicazioni di base',
    defaultIncluded: false,
    steps: [time('Applicazioni', 30)],
  };
  const trip = (description: string, extra: Partial<TravelStep>) => ({
    ...meta(),
    kind: 'travel' as const,
    description,
    roundTrip: true,
    occurrences: 1,
    ...extra,
  });
  const pickup = trip('Ritiro', {
    destination: { kind: 'reference', referenceId: supplier.id },
  });
  const delivery = trip('Consegna', {
    destination: { kind: 'quote_main_site' },
  });
  const template = {
    ...meta(),
    name: 'PC',
    ...source(
      [
        voce([
          {
            ...meta(),
            kind: 'expense',
            description: 'PC',
            amount: { parameterId: price.id },
          },
          pickup,
          transfer,
          onlyIfYes,
          apps,
          delivery,
        ]),
      ],
      [price],
      [supplier],
    ),
  };
  const env: TravelEnv = {
    sites: [office, shop, customer],
    vehicles: [{ ...meta(), name: 'Auto' } as TravelEnv['vehicles'][number]],
    settings: { defaultDepartureSiteId: office.id },
    mainSiteId: customer.id,
  };
  const shared = { siteId: customer.id, vehicleId: '' };
  const render = (given: TemplateAnswers) => {
    const config = configure(template, given, env, shared);
    return {
      problems: config.problems(),
      markup: renderToStaticMarkup(
        createElement(TemplateConfigurator, {
          source: template,
          config,
          answers: given,
          onAnswersChange: () => undefined,
          shared,
          onSharedChange: () => undefined,
          env,
          problems: config.problems(),
          disabled: false,
        }),
      ),
    };
  };

  it('mostra solo le domande pertinenti e chiede valori e riferimenti mancanti', () => {
    const { markup, problems } = render(answers());
    expect(markup).toContain('Trasferimento dati?');
    expect(markup).not.toContain('Complessità');
    expect(markup).toContain('Applicazioni di base');
    expect(markup).toContain('Costo PC');
    expect(problems).toEqual(
      expect.arrayContaining([
        'Inserisci Costo PC.',
        'Scegli Fornitore.',
        'Trasferta “Ritiro”: scegli la destinazione.',
      ]),
    );
    expect(
      render(answers({ choices: { [transfer.id]: [yes.id] } })).markup,
    ).toContain('Complessità');
  });

  it('cambia la sola trasferta con override e risolve il fornitore una volta', () => {
    const { markup, problems } = render(
      answers({
        values: { [price.id]: '900.00' },
        references: { [supplier.id]: shop.id },
        travel: { [delivery.id]: { destinationSiteId: office.id } },
      }),
    );
    const destination = (stepId: string) =>
      markup.match(
        new RegExp(
          `id="trip-destinationSiteId-${stepId}" data-selected-value="([^"]*)"`,
        ),
      )?.[1];
    expect(destination(delivery.id)).toBe(office.id);
    expect(destination(pickup.id)).toBe('');
    expect(markup).toContain('Automatica · Negozio PC');
    expect(markup.match(/id="template-reference-/g)).toHaveLength(1);
    expect(problems).toEqual([
      'Trasferta “Ritiro”: scegli il veicolo.',
      'Trasferta “Consegna”: scegli il veicolo.',
    ]);
  });
});
