import { voceHasWork } from './catalog';
import {
  err,
  meta,
  ok,
  touch,
  type ChoiceOption,
  type ChoiceStep,
  type ConditionStep,
  type OptionalStep,
  type Result,
  type Template,
  type TemplateItem,
  type TemplateStep,
} from './model';
import {
  childSteps,
  flattenSteps,
  isLeaf,
  renewIds,
  templateIssueList,
  type TemplateIssue,
} from './template-steps';

/** A step list: a voce, a group or optional, a choice option or a condition branch. */
export interface ListRef {
  ownerId: string;
  branch?: 'then' | 'otherwise';
}

function childLists(step: TemplateStep): [ListRef, TemplateStep[]][] {
  switch (step.kind) {
    case 'group':
    case 'optional':
      return [[{ ownerId: step.id }, step.steps]];
    case 'choice':
      return step.options.map((option) => [
        { ownerId: option.id },
        option.steps,
      ]);
    case 'condition':
      return [
        [{ ownerId: step.id, branch: 'then' }, step.then],
        [{ ownerId: step.id, branch: 'otherwise' }, step.otherwise],
      ];
    default:
      return [];
  }
}

/** Every step list of the template, parents before children. */
export function stepLists(
  template: Pick<Template, 'items'>,
): { ref: ListRef; steps: TemplateStep[] }[] {
  const lists: { ref: ListRef; steps: TemplateStep[] }[] = [];
  const visit = (ref: ListRef, steps: TemplateStep[]) => {
    lists.push({ ref, steps });
    for (const step of steps)
      for (const [childRef, child] of childLists(step)) visit(childRef, child);
  };
  for (const item of template.items) visit({ ownerId: item.id }, item.steps);
  return lists;
}

const sameList = (a: ListRef, b: ListRef) =>
  a.ownerId === b.ownerId && a.branch === b.branch;

export const findList = (template: Pick<Template, 'items'>, ref: ListRef) =>
  stepLists(template).find((list) => sameList(list.ref, ref))?.steps;

export function locateStep(template: Pick<Template, 'items'>, id: string) {
  for (const { ref, steps } of stepLists(template)) {
    const index = steps.findIndex((step) => step.id === id);
    if (index >= 0) return { ref, steps, index, step: steps[index]! };
  }
  return undefined;
}

export const findStep = (template: Pick<Template, 'items'>, id: string) =>
  locateStep(template, id)?.step;

/** Ids of the step, its options and everything nested in it. */
function subtreeIds(step: TemplateStep): Set<string> {
  return new Set(
    flattenSteps([step]).flatMap((entry) => [
      entry.id,
      ...(entry.kind === 'choice'
        ? entry.options.map((option) => option.id)
        : []),
    ]),
  );
}

/** Edits a copy: the caller's template is never mutated. */
function edit(template: Template, mutate: (draft: Template) => void): Template {
  const draft = structuredClone(template);
  mutate(draft);
  return touch(draft);
}

export function newStep(kind: TemplateStep['kind']): TemplateStep {
  switch (kind) {
    // 0 and '' are "not entered yet": the draft stays invalid until filled.
    case 'time':
      return { ...meta(), kind, description: '', minutes: { value: 0 } };
    case 'expense':
      return { ...meta(), kind, description: '', amount: { value: '' } };
    case 'travel':
      return {
        ...meta(),
        kind,
        description: '',
        roundTrip: true,
        occurrences: 1,
      };
    case 'group':
      return { ...meta(), kind, name: '', steps: [] };
    case 'choice':
    case 'optional':
    case 'condition':
      return newLogicStep(kind);
  }
}

function newLogicStep(kind: 'choice' | 'optional' | 'condition'): TemplateStep {
  if (kind === 'optional')
    return { ...meta(), kind, name: '', defaultIncluded: false, steps: [] };
  if (kind === 'condition')
    return {
      ...meta(),
      kind,
      name: '',
      match: 'all',
      rules: [],
      then: [],
      otherwise: [],
    };
  return {
    ...meta(),
    kind,
    name: '',
    mode: 'single',
    required: true,
    defaultOptionIds: [],
    options: [
      { ...meta(), name: '', steps: [] },
      { ...meta(), name: '', steps: [] },
    ],
  };
}

export const insertStep = (
  template: Template,
  ref: ListRef,
  index: number,
  step: TemplateStep,
) =>
  edit(template, (draft) => {
    findList(draft, ref)?.splice(index, 0, step);
  });

/** Replaces the step with the same id. */
export const replaceStep = (template: Template, step: TemplateStep) =>
  edit(template, (draft) => {
    const found = locateStep(draft, step.id);
    if (found) found.steps[found.index] = touch(structuredClone(step));
  });

/** Names what tells the rows apart: the question, or each option when several can be chosen. */
export function quickActivityName(
  choice: Pick<ChoiceStep, 'name' | 'mode'>,
  option: Pick<ChoiceOption, 'name'>,
): string {
  const [first, second] =
    choice.mode === 'multiple' ? [option, choice] : [choice, option];
  return first.name.trim() || second.name.trim();
}

/** Quick activities still carrying their automatic name follow the renamed choice. */
export function renameQuickActivities(
  previous: ChoiceStep,
  next: ChoiceStep,
): ChoiceStep {
  return {
    ...next,
    options: next.options.map((option) => {
      const before = previous.options.find((entry) => entry.id === option.id);
      const [only] = option.steps;
      if (
        !before ||
        option.steps.length !== 1 ||
        only?.kind !== 'time' ||
        only.description !== quickActivityName(previous, before)
      )
        return option;
      const description = quickActivityName(next, option);
      return description === only.description
        ? option
        : { ...option, steps: [touch({ ...only, description })] };
    }),
  };
}

export const updateVoce = (template: Template, item: TemplateItem) =>
  edit(template, (draft) => {
    const index = draft.items.findIndex((entry) => entry.id === item.id);
    if (index >= 0) draft.items[index] = touch(structuredClone(item));
  });

export const addVoce = (template: Template, item: TemplateItem) =>
  edit(template, (draft) => {
    draft.items.push(item);
  });

export const deleteVoce = (template: Template, id: string) =>
  edit(template, (draft) => {
    draft.items = draft.items.filter((item) => item.id !== id);
  });

export const duplicateStep = (template: Template, id: string) =>
  edit(template, (draft) => {
    const found = locateStep(draft, id);
    if (found) found.steps.splice(found.index + 1, 0, renewIds(found.step));
  });

export const deleteStep = (template: Template, id: string) =>
  edit(template, (draft) => {
    const found = locateStep(draft, id);
    found?.steps.splice(found.index, 1);
  });

const issueKeys = (template: Template) =>
  new Set(templateIssueList(template).map((issue) => issue.message));

/**
 * Moves a step to `index` of the target list (index counted before the
 * removal). Refused when the target is inside the step itself or when the
 * move breaks a condition, e.g. a choice moved after the condition reading it.
 */
export function moveStep(
  template: Template,
  id: string,
  ref: ListRef,
  index: number,
): Result<Template> {
  const found = locateStep(template, id);
  if (!found)
    return err({ code: 'VALIDATION', message: 'Blocco non trovato.' });
  // Dropped next to itself: same template, so no undo step and no dirty state.
  if (
    sameList(found.ref, ref) &&
    (index === found.index || index === found.index + 1)
  )
    return ok(template);
  if (subtreeIds(found.step).has(ref.ownerId))
    return err({
      code: 'VALIDATION',
      message: 'Un blocco non può essere spostato dentro sé stesso.',
    });
  const before = issueKeys(template);
  const next = edit(template, (draft) => {
    const source = locateStep(draft, id)!;
    const [step] = source.steps.splice(source.index, 1);
    const target = findList(draft, ref)!;
    const at =
      sameList(source.ref, ref) && source.index < index ? index - 1 : index;
    target.splice(Math.max(0, Math.min(at, target.length)), 0, step!);
  });
  const added = [...issueKeys(next)].find((issue) => !before.has(issue));
  return added
    ? err({ code: 'VALIDATION', message: `Spostamento non valido. ${added}` })
    : ok(next);
}

/**
 * Other lists the step can move to, at their end: never inside itself and
 * never where a condition would break.
 */
export function moveTargets(
  template: Template,
  id: string,
): { ref: ListRef; index: number }[] {
  const found = locateStep(template, id);
  if (!found) return [];
  return stepLists(template)
    .filter(
      ({ ref, steps }) =>
        !sameList(ref, found.ref) &&
        moveStep(template, id, ref, steps.length).ok,
    )
    .map(({ ref, steps }) => ({ ref, index: steps.length }));
}

/** Moves a step one place up or down inside its own list. */
export function moveStepBy(template: Template, id: string, delta: -1 | 1) {
  const found = locateStep(template, id);
  if (!found)
    return err({ code: 'VALIDATION', message: 'Blocco non trovato.' });
  const target = found.index + delta;
  if (target < 0 || target >= found.steps.length) return ok(template);
  return moveStep(template, id, found.ref, delta > 0 ? target + 1 : target);
}

/**
 * Conditions outside `owner` whose rules read the given choices, options or
 * optionals: they break if those are deleted.
 */
export function dependentConditions(
  template: Pick<Template, 'items'>,
  ids: Set<string>,
  owner?: TemplateStep,
): ConditionStep[] {
  const inside = owner ? subtreeIds(owner) : new Set<string>();
  return template.items
    .flatMap((item) => flattenSteps(item.steps))
    .filter(
      (step): step is ConditionStep =>
        step.kind === 'condition' &&
        !inside.has(step.id) &&
        step.rules.some((rule) =>
          rule.kind === 'choice'
            ? ids.has(rule.choiceId) || ids.has(rule.optionId)
            : ids.has(rule.optionalId),
        ),
    );
}

/** Conditions that break when the step is deleted. */
export const stepDependents = (template: Template, id: string) => {
  const step = findStep(template, id);
  return step ? dependentConditions(template, subtreeIds(step), step) : [];
};

/** Conditions that break when the voce is deleted. */
export const voceDependents = (template: Template, id: string) => {
  const item = template.items.find((entry) => entry.id === id);
  if (!item) return [];
  const ids = new Set(item.steps.flatMap((step) => [...subtreeIds(step)]));
  return dependentConditions(
    { items: template.items.filter((entry) => entry.id !== id) },
    ids,
  );
};

/**
 * Choices and optionals a condition may read: those completed before it in
 * visit order (the same rule as `templateIssueList`).
 */
export function precedingQuestions(
  template: Pick<Template, 'items'>,
  conditionId: string,
): (ChoiceStep | OptionalStep)[] {
  const done: (ChoiceStep | OptionalStep)[] = [];
  let found = false;
  const visit = (steps: TemplateStep[]) => {
    for (const step of steps) {
      if (found) return;
      if (step.id === conditionId) {
        found = true;
        return;
      }
      childSteps(step).forEach(visit);
      if (!found && (step.kind === 'choice' || step.kind === 'optional'))
        done.push(step);
    }
  };
  for (const item of template.items) visit(item.steps);
  return done;
}

/** Leaves using a template parameter or reference. */
export function usages(template: Pick<Template, 'items'>, id: string) {
  return template.items
    .flatMap((item) => flattenSteps(item.steps))
    .filter(
      (step) =>
        (step.kind === 'time' &&
          'parameterId' in step.minutes &&
          step.minutes.parameterId === id) ||
        (step.kind === 'expense' &&
          'parameterId' in step.amount &&
          step.amount.parameterId === id) ||
        (step.kind === 'travel' &&
          [step.departure, step.destination, step.vehicle].some(
            (ref) => ref?.kind === 'reference' && ref.referenceId === id,
          )),
    );
}

const blank = (value: string) => !value.trim();

/**
 * What the editor must fix before saving: the structural rules plus the
 * fields the schema requires, each tied to its step, voce or entry.
 */
export function draftIssues(template: Template): TemplateIssue[] {
  const issues: TemplateIssue[] = [];
  const add = (id: string | undefined, message: string) =>
    issues.push({ id, message });
  if (blank(template.name)) add(undefined, 'Inserisci il nome del template.');
  for (const parameter of template.parameters)
    if (blank(parameter.label))
      add(parameter.id, 'Dai un nome al valore da chiedere.');
  for (const reference of template.references)
    if (blank(reference.label))
      add(reference.id, 'Dai un nome al riferimento.');
  for (const item of template.items) {
    const label = template.items.length > 1 ? `Voce “${item.name}”: ` : '';
    if (blank(item.name))
      add(item.id, 'Inserisci il nome della voce nel preventivo.');
    if (!voceHasWork(item))
      add(
        item.id,
        `${label}serve almeno un’attività o una trasferta, anche dentro una scelta.`,
      );
    for (const step of flattenSteps(item.steps)) {
      if (isLeaf(step)) {
        if (step.kind !== 'travel' && blank(step.description))
          add(step.id, 'Inserisci la descrizione.');
        if (
          step.kind === 'time' &&
          'value' in step.minutes &&
          step.minutes.value <= 0
        )
          add(step.id, 'Inserisci la durata.');
        if (
          step.kind === 'expense' &&
          'value' in step.amount &&
          !step.amount.value
        )
          add(step.id, 'Inserisci l’importo.');
      } else {
        if (blank(step.name)) add(step.id, 'Inserisci il nome.');
        if (
          step.kind === 'choice' &&
          step.options.some((option) => blank(option.name))
        )
          add(step.id, 'Dai un nome a ogni opzione.');
      }
    }
  }
  return [...issues, ...templateIssueList(template)];
}
