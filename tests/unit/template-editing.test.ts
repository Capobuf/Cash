import { describe, expect, it } from 'vitest';
import {
  meta,
  type ConditionStep,
  type GroupStep,
  type Template,
  type TemplateItem,
} from '../../src/domain/model';
import {
  deleteStep,
  draftIssues,
  duplicateStep,
  findStep,
  insertStep,
  locateStep,
  moveStep,
  moveStepBy,
  moveTargets,
  newStep,
  precedingQuestions,
  renameQuickActivities,
  stepDependents,
  voceDependents,
} from '../../src/domain/template-editing';
import { flattenSteps } from '../../src/domain/template-steps';
import { choice, option, time, voce } from '../fixtures/template-steps';

const template = (items: TemplateItem[]): Template => ({
  ...meta(),
  name: 'PC',
  parameters: [],
  references: [],
  items,
});

function scenario() {
  const yes = option('Sì');
  const no = option('No');
  const transfer = choice('Trasferimento dati', [yes, no]);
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
    then: [time('Copia dati', 30)],
    otherwise: [],
  };
  const setup = time('Configurazione', 30);
  const first = voce([setup, transfer, condition], 'Configurazione');
  return { tpl: template([first]), first, setup, transfer, yes, condition };
}

describe('operazioni del template per ID', () => {
  it('inserisce, sposta e cancella senza toccare il template originale', () => {
    const { tpl, first, setup } = scenario();
    const before = JSON.stringify(tpl);
    const added = newStep('expense');
    const inserted = insertStep(tpl, { ownerId: first.id }, 0, added);
    expect(locateStep(inserted, added.id)?.index).toBe(0);
    const moved = moveStepBy(inserted, added.id, 1);
    expect(moved.ok && locateStep(moved.value, added.id)?.index).toBe(1);
    expect(moved.ok && locateStep(moved.value, setup.id)?.index).toBe(0);
    const deleted = deleteStep(inserted, added.id);
    expect(findStep(deleted, added.id)).toBeUndefined();
    expect(JSON.stringify(tpl)).toBe(before);
  });

  it('duplica con nuovi ID e rimappa i riferimenti interni', () => {
    const { first, transfer, condition } = scenario();
    const group: GroupStep = {
      ...meta(),
      kind: 'group',
      name: 'Dati',
      steps: [transfer, condition],
    };
    const grouped = template([{ ...first, steps: [group] }]);
    const copy = duplicateStep(grouped, group.id);
    const [, clone] = copy.items[0]!.steps as GroupStep[];
    const [clonedChoice, clonedCondition] = clone!.steps as [
      typeof transfer,
      ConditionStep,
    ];
    expect(clone!.id).not.toBe(group.id);
    expect(clonedChoice.id).not.toBe(transfer.id);
    const rule = clonedCondition.rules[0]!;
    expect(rule.kind === 'choice' && rule.choiceId).toBe(clonedChoice.id);
    expect(rule.kind === 'choice' && rule.optionId).toBe(
      clonedChoice.options[0]!.id,
    );
    const ids = copy.items.flatMap((item) =>
      flattenSteps(item.steps).map((step) => step.id),
    );
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('rifiuta spostamenti dentro sé stessi o che rompono una condizione', () => {
    const { tpl, first, transfer, yes, condition } = scenario();
    expect(moveStep(tpl, transfer.id, { ownerId: yes.id }, 0).ok).toBe(false);
    const after = moveStep(tpl, transfer.id, { ownerId: first.id }, 3);
    expect(after.ok).toBe(false);
    expect(after.ok ? '' : after.error.message).toContain('Spostamento');
    expect(stepDependents(tpl, transfer.id).map((step) => step.id)).toEqual([
      condition.id,
    ]);
    expect(voceDependents(tpl, first.id)).toEqual([]);
  });

  it('lascia invariato il template se il blocco torna nella stessa posizione', () => {
    const { tpl, first, setup } = scenario();
    for (const index of [0, 1]) {
      const same = moveStep(tpl, setup.id, { ownerId: first.id }, index);
      expect(same.ok && same.value).toBe(tpl);
    }
  });

  it('offre per “Sposta in” solo le altre liste valide, alla fine', () => {
    const { tpl, setup, transfer, yes, condition } = scenario();
    const no = transfer.options[1]!;
    expect(moveTargets(tpl, setup.id)).toEqual([
      { ref: { ownerId: yes.id }, index: 0 },
      { ref: { ownerId: no.id }, index: 0 },
      { ref: { ownerId: condition.id, branch: 'then' }, index: 1 },
      { ref: { ownerId: condition.id, branch: 'otherwise' }, index: 0 },
    ]);
    // Inside its own options or after the condition reading it: never offered.
    expect(moveTargets(tpl, transfer.id)).toEqual([]);
  });

  it('propone alle condizioni solo le scelte concluse prima', () => {
    const { tpl, transfer, yes, condition } = scenario();
    const inner: ConditionStep = {
      ...meta(),
      kind: 'condition',
      name: 'Interna',
      match: 'any',
      rules: [],
      then: [],
      otherwise: [],
    };
    const nested = insertStep(tpl, { ownerId: yes.id }, 0, inner);
    expect(precedingQuestions(nested, inner.id)).toEqual([]);
    expect(
      precedingQuestions(tpl, condition.id).map((step) => step.id),
    ).toEqual([transfer.id]);
  });

  it('lega i problemi al blocco da completare', () => {
    const { tpl, first } = scenario();
    expect(draftIssues(tpl)).toEqual([]);
    const blankTime = newStep('time');
    const edited = insertStep(tpl, { ownerId: first.id }, 0, blankTime);
    expect(
      draftIssues(edited)
        .filter((issue) => issue.id === blankTime.id)
        .map((issue) => issue.message),
    ).toEqual(['Inserisci la descrizione.', 'Inserisci la durata.']);
    const empty = template([voce([], '')]);
    expect(draftIssues({ ...empty, name: ' ' }).map((i) => i.message)).toEqual(
      expect.arrayContaining([
        'Inserisci il nome del template.',
        'Inserisci il nome della voce nel preventivo.',
        'serve almeno un’attività o una trasferta, anche dentro una scelta.',
      ]),
    );
  });
});

describe('nome delle attività rapide di una scelta', () => {
  const names = (step: ReturnType<typeof choice>) =>
    step.options.map((entry) =>
      flattenSteps(entry.steps).map((leaf) =>
        leaf.kind === 'time' ? leaf.description : leaf.kind,
      ),
    );

  it('con più opzioni ogni riga prende il nome dell’opzione, con una sola quello della domanda', () => {
    const single = choice('Applicazioni', [
      option('Office', [time('Applicazioni', 10)]),
      option('CAD', [time('Applicazioni', 55)]),
    ]);
    const multiple = renameQuickActivities(single, {
      ...single,
      mode: 'multiple',
    });
    expect(names(multiple)).toEqual([['Office'], ['CAD']]);
    expect(names(renameQuickActivities(multiple, single))).toEqual([
      ['Applicazioni'],
      ['Applicazioni'],
    ]);
  });

  it('segue le rinomine senza toccare nomi scelti a mano o opzioni con più passaggi', () => {
    const step = choice(
      'Applicazioni',
      [
        option('Office', [time('Office', 10)]),
        option('CAD', [time('Licenza e collaudo', 55)]),
        option('Suite', [time('Suite', 5), time('Prova', 5)]),
      ],
      { mode: 'multiple' },
    );
    const renamed = renameQuickActivities(step, {
      ...step,
      options: step.options.map((entry) => ({
        ...entry,
        name: `${entry.name} 2`,
      })),
    });
    expect(names(renamed)).toEqual([
      ['Office 2'],
      ['Licenza e collaudo'],
      ['Suite', 'Prova'],
    ]);
  });
});
