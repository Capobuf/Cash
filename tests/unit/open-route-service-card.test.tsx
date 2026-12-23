import { createElement, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { err, ok } from '../../src/domain/model';
import { OpenRouteServiceKeyForm } from '../../src/renderer/components/integrations/OpenRouteServiceCard';
import {
  orsStatusView,
  useOrsCredential,
} from '../../src/renderer/components/integrations/integration-status';
import { AppState } from '../../src/renderer/state';

const hooks = vi.hoisted(() => ({
  active: false,
  index: 0,
  values: [] as unknown[],
  effects: [] as Array<() => void | (() => void)>,
}));
vi.mock('react', async (original) => {
  const actual = await original<typeof import('react')>();
  return {
    ...actual,
    useEffect: (effect: () => void | (() => void)) => {
      if (hooks.active) hooks.effects.push(effect);
    },
    useState: (initial: unknown) => {
      if (!hooks.active) return actual.useState(initial);
      const index = hooks.index++;
      if (!(index in hooks.values))
        hooks.values[index] =
          typeof initial === 'function' ? initial() : initial;
      return [
        hooks.values[index],
        (value: unknown) => {
          hooks.values[index] =
            typeof value === 'function' ? value(hooks.values[index]) : value;
        },
      ];
    },
  };
});

afterEach(() => {
  hooks.active = false;
  hooks.values = [];
  hooks.effects = [];
  vi.unstubAllGlobals();
});

interface ControlProps {
  children?: ReactNode;
  disabled?: boolean;
  onClick?: () => void;
  id?: string;
  onChange?: (event: { target: { value: string } }) => void;
  value?: string;
}

function findProps(
  node: ReactNode,
  match: (props: ControlProps) => boolean,
): ControlProps | undefined {
  if (Array.isArray(node))
    return node.map((child) => findProps(child, match)).find(Boolean);
  if (!isValidElement<ControlProps>(node)) return undefined;
  return match(node.props) ? node.props : findProps(node.props.children, match);
}

// Hook state order: hasKey 0, readError 1, busy 2, outcome 3, form apiKey 4.
function renderOrs(appState: AppState) {
  let tree: ReactNode;
  function Harness() {
    hooks.index = 0;
    hooks.active = true;
    try {
      const ors = useOrsCredential(appState);
      tree = createElement(
        'div',
        null,
        createElement('p', null, orsStatusView(ors).label),
        OpenRouteServiceKeyForm({ ors }),
      );
    } finally {
      hooks.active = false;
    }
    return tree;
  }
  return {
    markup: renderToStaticMarkup(createElement(Harness)),
    verifyButton: findProps(
      tree,
      (props) =>
        typeof props.disabled === 'boolean' &&
        typeof props.onClick === 'function',
    )!,
    keyInput: findProps(tree, (props) => props.id === 'ors-key')!,
  };
}

it.each([true, false])(
  'distingue presenza della chiave e connessione verificata (%s)',
  async (present) => {
    const hasApiKey = vi.fn(async () => ok(present));
    const verify = vi.fn(async () => ok(undefined));
    vi.stubGlobal('window', { cash: { ors: { hasApiKey, verify } } });
    const state = new AppState();
    const initial = renderOrs(state);
    expect(initial.markup).toContain('Lettura della chiave…');
    expect(initial.markup).not.toContain('Non configurata');
    expect(initial.verifyButton.disabled).toBe(true);
    hooks.effects[0]!();
    await vi.waitFor(() => expect(hooks.values[0]).toBe(present));
    const ready = renderOrs(state);
    expect(ready.markup).toContain(
      present ? 'Chiave presente' : 'Non configurata',
    );
    // A stored key is not a verified connection.
    expect(ready.markup).not.toContain('Connessione verificata');
    expect(ready.markup).not.toContain('Chiave non leggibile');
    expect(ready.verifyButton.disabled).toBe(!present);
    expect(hasApiKey).toHaveBeenCalledOnce();
    expect(state.error).toBeNull();
    expect(verify).not.toHaveBeenCalled();
    if (present) {
      ready.verifyButton.onClick!();
      await vi.waitFor(() => expect(hooks.values[3]).toBeDefined());
      expect(hooks.values[2]).toBe(false);
      expect(verify).toHaveBeenCalledOnce();
      expect(renderOrs(state).markup).toContain('Connessione verificata');
    }
  },
);

it('mostra una lettura della chiave fallita senza inventare una chiave assente e permette di sostituirla', async () => {
  const error = {
    code: 'CREDENTIALS' as const,
    message: 'Gestore credenziali non accessibile.',
  };
  const hasApiKey = vi.fn(async () => err(error));
  const setApiKey = vi.fn(async () => ok(undefined));
  const verify = vi.fn(async () => ok(undefined));
  vi.stubGlobal('window', {
    cash: { ors: { hasApiKey, setApiKey, verify } },
  });
  const state = new AppState();
  renderOrs(state);
  hooks.effects[0]!();
  await vi.waitFor(() => expect(state.error).toEqual(error));
  const failed = renderOrs(state);
  expect(failed.markup).toContain('Chiave non leggibile');
  expect(failed.markup).toContain(error.message);
  expect(failed.markup).not.toContain('Non configurata');
  expect(failed.markup).not.toContain('Chiave presente');
  expect(failed.verifyButton.disabled).toBe(true);
  expect(verify).not.toHaveBeenCalled();
  failed.keyInput.onChange!({ target: { value: 'nuova-chiave' } });
  const replacement = renderOrs(state);
  expect(replacement.verifyButton.disabled).toBe(false);
  replacement.verifyButton.onClick!();
  await vi.waitFor(() => expect(hooks.values[4]).toBe(''));
  expect(setApiKey).toHaveBeenCalledWith('nuova-chiave');
  expect(verify).toHaveBeenCalledOnce();
  const recovered = renderOrs(state);
  expect(recovered.markup).toContain('Connessione verificata');
  expect(recovered.markup).not.toContain('Chiave non leggibile');
  expect(recovered.keyInput.value).toBe('');
});

it('ignora il risultato della lettura quando la pagina è già stata lasciata', async () => {
  let resolve!: (result: ReturnType<typeof err>) => void;
  const hasApiKey = vi.fn(
    () => new Promise<ReturnType<typeof err>>((done) => (resolve = done)),
  );
  vi.stubGlobal('window', { cash: { ors: { hasApiKey } } });
  const state = new AppState();
  renderOrs(state);
  const cleanup = hooks.effects[0]!();
  expect(typeof cleanup).toBe('function');
  if (cleanup) cleanup();
  resolve(err({ code: 'CREDENTIALS', message: 'Errore tardivo' }));
  await Promise.resolve();
  expect(state.error).toBeNull();
  expect(hooks.values[0]).toBeUndefined();
  expect(hooks.values[1]).toBe(false);
});

it('la verifica in corso prevale sullo stato della chiave', () => {
  const base = {
    hasKey: true,
    readError: false,
    busy: false,
    outcome: undefined,
    verify: vi.fn(),
  };
  expect(orsStatusView({ ...base, busy: true }).label).toBe(
    'Verifica in corso',
  );
  expect(
    orsStatusView({ ...base, outcome: { ok: false, message: 'Rifiutata' } }),
  ).toMatchObject({ label: 'Verifica non riuscita', tone: 'error' });
  expect(
    orsStatusView({
      ...base,
      readError: true,
      outcome: { ok: false, message: 'x' },
    }).label,
  ).toBe('Chiave non leggibile');
});
