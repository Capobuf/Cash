import { CSPProvider } from '@base-ui/react/csp-provider';
import { createRoot } from 'react-dom/client';
import {
  meta,
  type ConditionStep,
  type GroupStep,
  type Template,
  type TemplateStep,
} from '../../src/domain/model';
import { childSteps } from '../../src/domain/template-steps';
import { TemplateWorkspace } from '../../src/renderer/components/catalog/TemplateWorkspace';
import { AppState } from '../../src/renderer/state';
import { choice, option, time, voce } from './template-steps';

const state = new AppState();
// What the native side hears about unsaved work.
let nativeDirty = false;
Object.assign(window, {
  cash: { setDirty: (dirty: boolean) => (nativeDirty = dirty) },
});
const root = createRoot(document.getElementById('root')!);
let source: Template;
let snapshot = '';
let saved: Template | undefined;

export const settle = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );

/** Every step with its parent step, in visit order: what the Lista shows open. */
const outline = (
  steps: TemplateStep[],
  parent: string | null = null,
): [string, string | null][] =>
  steps.flatMap((step) => [
    [step.id, parent] as [string, string | null],
    ...childSteps(step).flatMap((list) => outline(list, step.id)),
  ]);

export async function setup() {
  const order = time('Ricerca e ordine', 20);
  const prep: GroupStep = {
    ...meta(),
    kind: 'group',
    name: 'Preparazione',
    steps: [order],
  };
  const config = time('Configurazione iniziale', 30);
  const yes = option('Sì');
  const transfer = choice('Trasferimento dati', [yes, option('No')]);
  const copy = time('Copia dati', 60);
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
    then: [copy],
    otherwise: [],
  };
  const item = voce([prep, config, transfer, condition], 'Fornitura PC');
  source = {
    ...meta(),
    name: 'Fornitura PC',
    parameters: [],
    references: [],
    items: [item],
  };
  snapshot = JSON.stringify(source);
  root.render(
    <CSPProvider disableStyleElements>
      <TemplateWorkspace
        source={source}
        reusableItems={[]}
        sites={[]}
        vehicles={[]}
        settings={{}}
        appState={state}
        onClose={() => undefined}
        onSave={(template) => {
          saved = structuredClone(template);
          return true;
        }}
      />
    </CSPProvider>,
  );
  await settle();
  return {
    voce: item.id,
    order: order.id,
    prep: prep.id,
    config: config.id,
    transfer: transfer.id,
    yes: yes.id,
    condition: condition.id,
    copy: copy.id,
    outline: outline(item.steps),
  };
}

const idOf = (element: Element | null | undefined) =>
  element?.closest<HTMLElement>('[data-list-id]')?.dataset.listId ??
  element?.closest<HTMLElement>('.react-flow__node')?.dataset.id;

export function info() {
  const rows = [...document.querySelectorAll<HTMLElement>('[data-list-id]')];
  return {
    view: document
      .querySelector('[aria-label="Vista"] [aria-pressed="true"]')
      ?.textContent?.trim(),
    tree: rows.map((row) => [
      row.dataset.listId,
      idOf(row.parentElement) ?? null,
    ]),
    titles: Object.fromEntries(
      rows.map((row) => [
        row.dataset.listId,
        row.querySelector('button[aria-pressed] .font-medium')?.textContent,
      ]),
    ),
    nodes: [
      ...document.querySelectorAll<HTMLElement>('.react-flow__node-block'),
    ].map((node) => node.dataset.id),
    selected:
      idOf(
        document.querySelector(
          ':is([data-list-id], .react-flow__node) button[aria-pressed="true"], button[data-list-id][aria-pressed="true"]',
        ),
      ) ?? null,
    dirty: document.body.textContent?.includes('Modifiche non salvate'),
    // The draft is announced: leaving the screen or closing Cash asks first.
    guarded: state.holdsDraft && nativeDirty,
    canUndo: !document.querySelector<HTMLButtonElement>(
      '[aria-label="Annulla modifica"]',
    )!.disabled,
    sourceUnchanged: JSON.stringify(source) === snapshot,
    error: state.error?.message ?? null,
    saved: saved ? outline(saved.items[0]!.steps) : null,
    dragging: Boolean(document.querySelector('[data-dnd-dragging]')),
  };
}

export async function press(selector: string) {
  const element = document.querySelector<HTMLElement>(selector);
  if (!element) throw new Error(`Elemento mancante: ${selector}`);
  element.click();
  await settle();
}

export async function pressText(text: string, scope = 'body') {
  const button = [
    ...document.querySelectorAll<HTMLElement>(`${scope} button`),
  ].find((element) => element.textContent?.trim() === text);
  if (!button) throw new Error(`Pulsante mancante: ${text}`);
  button.click();
  await settle();
  await settle();
}

export const view = (label: 'Builder' | 'Lista') =>
  pressText(label, '[aria-label="Vista"]');

export async function fill(selector: string, value: string) {
  const input = document.querySelector<HTMLInputElement>(selector)!;
  input.focus();
  Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value',
  )!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.blur();
  await settle();
}

async function pick(role: string, text: string) {
  const item = [
    ...document.querySelectorAll<HTMLElement>(`[role=${role}]`),
  ].find((element) => element.textContent?.trim() === text);
  if (!item) throw new Error(`Voce mancante: ${text}`);
  item.click();
  await settle();
}

/** Opens a block's action menu, in whichever view is shown, and picks an item. */
export async function menu(id: string, item: string, sub?: string) {
  await press(
    `:is([data-list-id="${id}"], .react-flow__node[data-id="${id}"]) [aria-label^="Azioni per"]`,
  );
  await pick('menuitem', item);
  if (sub) await pick('menuitem', sub);
}

/** Inserts a block of a kind from the + of a Lista gap. */
export async function insert(gap: string, kind: string) {
  await press(`[data-list-gap="${gap}"] button`);
  await pick('menuitem', kind);
}

export function clearError() {
  state.error = null;
}
