import { useMemo, useReducer } from 'react';
import type { Template } from '../../domain/model';
import { draftIssues } from '../../domain/template-editing';

export interface TemplateEditorState {
  draft: Template;
  saved: Template;
  past: Template[];
  future: Template[];
  /** Edits sharing a key (typing in one field) are one undo step. */
  lastKey?: string;
  /** A step, option list owner, voce, parameter or reference id; none = the template. */
  selectedId?: string;
}

type Action =
  | { type: 'apply'; update: (draft: Template) => Template; key?: string }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'select'; id?: string }
  | { type: 'saved'; template: Template };

const HISTORY_LIMIT = 100;

export function templateEditorReducer(
  state: TemplateEditorState,
  action: Action,
): TemplateEditorState {
  switch (action.type) {
    case 'apply': {
      const draft = action.update(state.draft);
      if (draft === state.draft) return state;
      if (action.key && action.key === state.lastKey)
        return { ...state, draft, future: [] };
      return {
        ...state,
        draft,
        past: [...state.past, state.draft].slice(-HISTORY_LIMIT),
        future: [],
        lastKey: action.key,
      };
    }
    case 'undo': {
      const previous = state.past.at(-1);
      if (!previous) return state;
      return {
        ...state,
        draft: previous,
        past: state.past.slice(0, -1),
        future: [state.draft, ...state.future],
        lastKey: undefined,
      };
    }
    case 'redo': {
      const [next, ...future] = state.future;
      if (!next) return state;
      return {
        ...state,
        draft: next,
        past: [...state.past, state.draft],
        future,
        lastKey: undefined,
      };
    }
    case 'select':
      return { ...state, selectedId: action.id, lastKey: undefined };
    case 'saved':
      return {
        ...state,
        draft: action.template,
        saved: action.template,
        lastKey: undefined,
      };
  }
}

/**
 * The one draft behind Builder, Lista and the properties panel: commands,
 * selection by id, validation, undo/redo and dirty state.
 */
export function useTemplateEditor(initial: Template) {
  const [state, dispatch] = useReducer(templateEditorReducer, initial, (t) => ({
    draft: t,
    saved: t,
    past: [],
    future: [],
  }));
  const issues = useMemo(() => draftIssues(state.draft), [state.draft]);
  const dirty = useMemo(
    () => JSON.stringify(state.draft) !== JSON.stringify(state.saved),
    [state.draft, state.saved],
  );
  return {
    draft: state.draft,
    selectedId: state.selectedId,
    issues,
    dirty,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
    apply: (update: (draft: Template) => Template, key?: string) =>
      dispatch({ type: 'apply', update, key }),
    select: (id?: string) => dispatch({ type: 'select', id }),
    undo: () => dispatch({ type: 'undo' }),
    redo: () => dispatch({ type: 'redo' }),
    markSaved: (template: Template) => dispatch({ type: 'saved', template }),
  };
}

export type TemplateEditor = ReturnType<typeof useTemplateEditor>;
