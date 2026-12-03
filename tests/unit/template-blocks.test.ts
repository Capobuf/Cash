import { describe, expect, it } from 'vitest';
import {
  meta,
  type ConditionStep,
  type OptionalStep,
  type Template,
} from '../../src/domain/model';
import {
  listLabel,
  stepSummary,
} from '../../src/renderer/components/catalog/template-blocks';
import { choice, option, time, voce } from '../fixtures/template-steps';

describe('testi dei blocchi condivisi da Builder e Lista', () => {
  const yes = option('Sì');
  const transfer = choice('Trasferimento dati', [yes, option('No')]);
  const apps: OptionalStep = {
    ...meta(),
    kind: 'optional',
    name: 'App di base',
    defaultIncluded: false,
    steps: [],
  };
  const condition: ConditionStep = {
    ...meta(),
    kind: 'condition',
    name: '',
    match: 'any',
    rules: [
      {
        kind: 'choice',
        choiceId: transfer.id,
        optionId: yes.id,
        selected: true,
      },
      { kind: 'optional', optionalId: apps.id, included: false },
    ],
    then: [time('Copia dati', 30)],
    otherwise: [],
  };
  const item = voce([transfer, apps, condition], 'PC');
  const template: Template = {
    ...meta(),
    name: 'PC',
    parameters: [],
    references: [],
    items: [item],
  };

  it('scrive le regole della condizione in chiaro', () => {
    expect(stepSummary(condition, template)).toBe(
      'Se Trasferimento dati = Sì o App di base escluso',
    );
    expect(
      stepSummary({ ...condition, match: 'all', rules: [] }, template),
    ).toBe('Nessuna regola');
  });

  it('dà un nome a ogni lista di destinazione', () => {
    expect(listLabel(template, { ownerId: item.id })).toBe(
      'Livello principale',
    );
    expect(listLabel(template, { ownerId: yes.id })).toBe(
      'Trasferimento dati › Sì',
    );
    expect(
      listLabel(template, { ownerId: condition.id, branch: 'otherwise' }),
    ).toBe('Condizione › Altrimenti');
    expect(
      listLabel(
        { ...template, items: [item, voce([], 'Extra')] },
        {
          ownerId: item.id,
        },
      ),
    ).toBe('Voce “PC”');
  });
});
