import {
  meta,
  type ChoiceStep,
  type LeafStep,
  type QuoteItem,
  type TemplateAnswers,
  type TemplateItem,
  type TemplateParameter,
  type TemplateReference,
  type TemplateStep,
} from '../../src/domain/model';
import { emptyAnswers } from '../../src/domain/template-steps';

export const time = (description: string, minutes: number): LeafStep => ({
  ...meta(),
  kind: 'time',
  description,
  minutes: { value: minutes },
});
export const expense = (description: string, amount: string): LeafStep => ({
  ...meta(),
  kind: 'expense',
  description,
  amount: { value: amount },
});
export const option = (name: string, steps: TemplateStep[] = []) => ({
  ...meta(),
  name,
  steps,
});
export const choice = (
  name: string,
  options: ReturnType<typeof option>[],
  extra: Partial<ChoiceStep> = {},
): ChoiceStep => ({
  ...meta(),
  kind: 'choice',
  name,
  mode: 'single',
  required: true,
  defaultOptionIds: [],
  options,
  ...extra,
});
export const voce = (steps: TemplateStep[], name = 'Voce'): TemplateItem => ({
  ...meta(),
  name,
  steps,
});
export const source = (
  items: TemplateItem[],
  parameters: TemplateParameter[] = [],
  references: TemplateReference[] = [],
) => ({ parameters, references, items });
export const answers = (
  patch: Partial<TemplateAnswers> = {},
): TemplateAnswers => ({
  ...emptyAnswers(),
  ...patch,
});
/** A quote row holding its own copy of `items`, with no subs yet. */
export const row = (
  items: TemplateItem[],
  given = emptyAnswers(),
): QuoteItem => ({
  ...meta(),
  name: 'Riga',
  subItems: [],
  instance: {
    id: crypto.randomUUID(),
    parameters: [],
    references: [],
    items,
    itemIds: items.map((item) => item.id),
    answers: given,
  },
});
