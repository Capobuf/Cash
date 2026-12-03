import type { Template } from '../../domain/model';
import { flattenSteps, isLeaf } from '../../domain/template-steps';

export function normalizeSearch(value: string): string {
  return value.trim().toLocaleLowerCase('it');
}

export function templateSearchText(template: Template): string {
  const values = [template.name];
  for (const item of template.items) {
    values.push(item.name);
    for (const step of flattenSteps(item.steps)) {
      values.push(isLeaf(step) ? step.description : step.name);
      if (step.kind === 'choice')
        values.push(...step.options.map((option) => option.name));
    }
  }
  return normalizeSearch(values.join(' '));
}
