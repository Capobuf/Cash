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
import type { Template, TemplateStep } from '../../../domain/model';
import { isLeaf } from '../../../domain/template-steps';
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
      return `${step.rules.length} ${step.rules.length === 1 ? 'regola' : 'regole'} · ${step.match === 'all' ? 'tutte' : 'almeno una'}`;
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
