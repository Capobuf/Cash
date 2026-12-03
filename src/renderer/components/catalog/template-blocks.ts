import {
  CarFront,
  Clock,
  GitBranch,
  Layers,
  ListChecks,
  Receipt,
  ToggleRight,
  type LucideIcon,
} from 'lucide-react';
import type {
  ChoiceOption,
  ConditionRule,
  Template,
  TemplateStep,
} from '../../../domain/model';
import { findStep, type ListRef } from '../../../domain/template-editing';
import { flattenSteps, isLeaf } from '../../../domain/template-steps';
import { eur, hours } from '@/lib/format';

export const blockKinds: Record<
  TemplateStep['kind'],
  { label: string; icon: LucideIcon }
> = {
  time: { label: 'Attività', icon: Clock },
  expense: { label: 'Spesa', icon: Receipt },
  travel: { label: 'Trasferta', icon: CarFront },
  group: { label: 'Gruppo', icon: Layers },
  choice: { label: 'Scelta', icon: ListChecks },
  optional: { label: 'Opzionale', icon: ToggleRight },
  condition: { label: 'Condizione', icon: GitBranch },
};

export const stepTitle = (step: TemplateStep) =>
  (isLeaf(step) ? step.description : step.name).trim() ||
  blockKinds[step.kind].label;

export const optionName = (option: ChoiceOption, index: number) =>
  option.name.trim() || `Opzione ${index + 1}`;

/** A condition rule as text, e.g. “Trasferimento dati = Sì”. */
function ruleText(template: Template, rule: ConditionRule) {
  const step = findStep(
    template,
    rule.kind === 'choice' ? rule.choiceId : rule.optionalId,
  );
  const name = step ? stepTitle(step) : 'Domanda mancante';
  if (rule.kind === 'optional')
    return `${name} ${rule.included ? 'incluso' : 'escluso'}`;
  const index =
    step?.kind === 'choice'
      ? step.options.findIndex((option) => option.id === rule.optionId)
      : -1;
  const option =
    step?.kind === 'choice' && index >= 0
      ? optionName(step.options[index]!, index)
      : 'opzione mancante';
  return `${name} ${rule.selected ? '=' : '≠'} ${option}`;
}

/** Where a step list sits, for “Sposta in”. */
export function listLabel(template: Template, ref: ListRef): string {
  const voce = template.items.find((item) => item.id === ref.ownerId);
  if (voce)
    return template.items.length > 1
      ? `Voce “${voce.name.trim() || 'senza nome'}”`
      : 'Livello principale';
  for (const step of template.items.flatMap((item) =>
    flattenSteps(item.steps),
  )) {
    if (step.id === ref.ownerId)
      return step.kind === 'condition'
        ? `${stepTitle(step)} › ${ref.branch === 'otherwise' ? 'Altrimenti' : 'Se vero'}`
        : stepTitle(step);
    if (step.kind !== 'choice') continue;
    const index = step.options.findIndex((option) => option.id === ref.ownerId);
    if (index >= 0)
      return `${stepTitle(step)} › ${optionName(step.options[index]!, index)}`;
  }
  return 'Elenco';
}

const parameterLabel = (template: Template, id: string) =>
  template.parameters.find((entry) => entry.id === id)?.label.trim() ||
  'valore';

/** One line under the block title: what the block does, or what is missing. */
export function stepSummary(step: TemplateStep, template: Template): string {
  switch (step.kind) {
    case 'time':
      return 'parameterId' in step.minutes
        ? `Da chiedere: ${parameterLabel(template, step.minutes.parameterId)}`
        : step.minutes.value > 0
          ? hours(step.minutes.value)
          : 'Durata da inserire';
    case 'expense':
      return 'parameterId' in step.amount
        ? `Da chiedere: ${parameterLabel(template, step.amount.parameterId)}`
        : step.amount.value
          ? eur(step.amount.value)
          : 'Importo da inserire';
    case 'travel':
      return `${step.roundTrip ? 'A/R' : 'Solo andata'} · ${step.occurrences} ${step.occurrences === 1 ? 'occorrenza' : 'occorrenze'}`;
    case 'group':
      return `${step.steps.length} ${step.steps.length === 1 ? 'passaggio' : 'passaggi'}`;
    case 'choice': {
      const defaults = step.options
        .filter((option) => step.defaultOptionIds.includes(option.id))
        .map((option) => option.name.trim())
        .filter(Boolean);
      return [
        step.mode === 'single' ? 'Scelta singola' : 'Scelta multipla',
        `${step.options.length} opzioni`,
        defaults.length ? `predefinita: ${defaults.join(', ')}` : '',
      ]
        .filter(Boolean)
        .join(' · ');
    }
    case 'optional':
      return step.defaultIncluded
        ? 'Incluso per impostazione predefinita'
        : 'Escluso per impostazione predefinita';
    case 'condition':
      return step.rules.length
        ? `Se ${step.rules
            .map((rule) => ruleText(template, rule))
            .join(step.match === 'all' ? ' e ' : ' o ')}`
        : 'Nessuna regola';
  }
}

/** A choice option shown as one line of a compact choice: no effect or one fixed leaf. */
export function simpleOptionEffect(steps: TemplateStep[]): string | undefined {
  if (!steps.length) return 'Nessun effetto';
  const [only] = steps;
  if (steps.length !== 1 || !only) return undefined;
  if (only.kind === 'time' && 'value' in only.minutes)
    return only.minutes.value > 0 ? hours(only.minutes.value) : '—';
  if (only.kind === 'expense' && 'value' in only.amount)
    return only.amount.value ? eur(only.amount.value) : '—';
  return undefined;
}
