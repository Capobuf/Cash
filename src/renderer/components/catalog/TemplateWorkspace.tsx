import {
  ArrowLeft,
  CircleAlert,
  FlaskConical,
  ListTree,
  PanelRight,
  Redo2,
  Save,
  Undo2,
  Workflow,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  meta,
  touch,
  type Result,
  type ReusableSubItem,
  type Site,
  type Template,
  type Vehicle,
} from '../../../domain/model';
import {
  deleteStep,
  deleteVoce,
  duplicateStep,
  findStep,
  insertStep,
  moveStep,
  moveStepBy,
  newStep,
  stepDependents,
  voceDependents,
  type ListRef,
} from '../../../domain/template-editing';
import {
  choiceCount,
  flattenSteps,
  isLeaf,
  leafFromReusable,
} from '../../../domain/template-steps';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { useTemplateEditor } from '@/hooks/use-template-editor';
import type { AppState } from '../../state';
import { TemplateBuilder, type InsertPick } from './TemplateBuilder';
import { TemplateList } from './TemplateList';
import {
  Segmented,
  TemplateProperties,
  type ConfirmRequest,
} from './TemplateProperties';
import { stepTitle } from './template-blocks';
import { TemplateSimulation } from './TemplateSimulation';

const emptyTemplate = (): Template => ({
  ...meta(),
  name: '',
  parameters: [],
  references: [],
  items: [{ ...meta(), name: '', steps: [] }],
});

export function TemplateWorkspace({
  source,
  reusableItems,
  sites,
  vehicles,
  settings,
  appState,
  onClose,
  onSave,
}: {
  source?: Template;
  reusableItems: ReusableSubItem[];
  sites: Site[];
  vehicles: Vehicle[];
  settings: { defaultDepartureSiteId?: string; defaultVehicleId?: string };
  appState: AppState;
  onClose: () => void;
  /** Returns whether the template was stored. */
  onSave: (template: Template) => boolean;
}) {
  const [initial] = useState(() =>
    source ? structuredClone(source) : emptyTemplate(),
  );
  const editor = useTemplateEditor(initial);
  const { draft } = editor;
  // View state only: never part of the draft.
  const [view, setView] = useState('builder');
  const [toggled, setToggled] = useState(() => new Set<string>());
  const [panelOpen, setPanelOpen] = useState(true);
  const [simulating, setSimulating] = useState(false);
  const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest>();
  const [answerDiscard, setAnswerDiscard] =
    useState<(discard: boolean) => void>();
  const askDiscard = () =>
    new Promise<boolean>((resolve) => setAnswerDiscard(() => resolve));
  const answer = (discard: boolean) => {
    answerDiscard?.(discard);
    setAnswerDiscard(undefined);
  };
  // While the draft has changes, leaving this screen in any way asks first.
  useEffect(() => {
    if (!editor.dirty) return;
    appState.holdDraft(askDiscard);
    return () => appState.holdDraft(undefined);
  }, [editor.dirty, appState]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      // Text fields keep their own undo.
      if ((event.target as HTMLElement).closest('input, textarea')) return;
      const key = event.key.toLowerCase();
      if (key === 'z' && !event.shiftKey) editor.undo();
      else if (key === 'y' || (key === 'z' && event.shiftKey)) editor.redo();
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const close = () => {
    if (editor.dirty) void askDiscard().then((discard) => discard && onClose());
    else onClose();
  };

  const insert = (ref: ListRef, index: number, pick: InsertPick) => {
    const step =
      'reusable' in pick ? leafFromReusable(pick.reusable) : newStep(pick.kind);
    editor.apply((t) => insertStep(t, ref, index, step));
    editor.select(step.id);
    setPanelOpen(true);
  };

  const applyMove = (moved: Result<Template>) => {
    if (moved.ok) editor.apply(() => moved.value);
    else appState.setError(moved.error);
  };

  const remove = (id: string) => {
    const step = findStep(draft, id);
    const voce = draft.items.find((item) => item.id === id);
    if (!step && !voce) return;
    const dependents = step
      ? stepDependents(draft, id)
      : voceDependents(draft, id);
    const nested = step
      ? flattenSteps([step]).length - 1
      : flattenSteps(voce!.steps).length;
    const run = () => {
      editor.apply((t) => (step ? deleteStep(t, id) : deleteVoce(t, id)));
      editor.select(undefined);
    };
    if (!dependents.length && !nested) return run();
    setConfirmRequest({
      title: `Eliminare “${step ? stepTitle(step) : voce!.name.trim() || 'la voce'}”?`,
      description: [
        nested
          ? `Verranno eliminati anche i ${nested} passaggi al suo interno.`
          : '',
        dependents.length
          ? `Queste condizioni andranno corrette: ${dependents.map(stepTitle).join(', ')}.`
          : '',
        'Puoi annullare con Annulla modifica.',
      ]
        .filter(Boolean)
        .join(' '),
      action: 'Elimina',
      onConfirm: run,
    });
  };

  const save = () => {
    const [first] = editor.issues;
    if (first) {
      editor.select(first.id);
      setPanelOpen(true);
      appState.setError({
        code: 'VALIDATION',
        field: 'template',
        message: first.message,
        action: 'Completa i blocchi segnalati, poi salva di nuovo.',
        details: editor.issues.slice(0, 8).map((issue) => issue.message),
      });
      return;
    }
    const prepared = touch({
      ...structuredClone(draft),
      name: draft.name.trim(),
    });
    if (onSave(prepared)) editor.markSaved(prepared);
  };

  const issueMap = new Map<string, string[]>();
  for (const issue of editor.issues)
    if (issue.id)
      issueMap.set(issue.id, [
        ...(issueMap.get(issue.id) ?? []),
        issue.message,
      ]);
  const leaves = draft.items
    .flatMap((item) => flattenSteps(item.steps))
    .filter(isLeaf).length;
  const choices = choiceCount(draft.items);
  // Going back to editing leaves the simulation.
  const showTemplate = () => {
    editor.select(undefined);
    setPanelOpen(true);
    setSimulating(false);
  };
  // Builder and Lista get the same data and commands.
  const viewProps = {
    template: draft,
    sites,
    reusableItems,
    selectedId: editor.selectedId,
    issues: issueMap,
    toggled,
    select: (id?: string) => {
      editor.select(id);
      if (id) setPanelOpen(true);
    },
    toggle: (id: string) =>
      setToggled((current) => {
        const next = new Set(current);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
    insert,
    move: (id: string, delta: -1 | 1) =>
      applyMove(moveStepBy(draft, id, delta)),
    moveTo: (id: string, ref: ListRef, index: number) =>
      applyMove(moveStep(draft, id, ref, index)),
    duplicate: (id: string) => editor.apply((t) => duplicateStep(t, id)),
    remove,
  };

  return (
    <div className="flex h-[calc(100svh-7.5rem)] min-h-[32rem] flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button variant="ghost" size="sm" onClick={close}>
          <ArrowLeft />
          Catalogo
        </Button>
        <div className="h-6 w-px bg-border" />
        <div className="min-w-0 flex-1">
          <button
            type="button"
            className="block max-w-full truncate rounded-sm text-left font-medium outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
            title="Proprietà del template"
            onClick={showTemplate}
          >
            {draft.name.trim() || (source ? 'Senza nome' : 'Nuovo template')}
          </button>
          <p className="text-xs text-muted-foreground">
            {leaves} {leaves === 1 ? 'passaggio' : 'passaggi'} · {choices}{' '}
            {choices === 1 ? 'scelta' : 'scelte'} ·{' '}
            {editor.dirty ? 'Modifiche non salvate' : 'Nessuna modifica'}
          </p>
        </div>
        <Segmented
          aria-label="Vista"
          value={view}
          onChange={(next) => {
            setView(next);
            setSimulating(false);
          }}
          items={[
            {
              value: 'builder',
              label: (
                <>
                  <Workflow />
                  Builder
                </>
              ),
            },
            {
              value: 'list',
              label: (
                <>
                  <ListTree />
                  Lista
                </>
              ),
            },
          ]}
        />
        <div className="flex gap-1">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Annulla modifica"
            title="Annulla modifica (Ctrl+Z)"
            disabled={!editor.canUndo}
            onClick={editor.undo}
          >
            <Undo2 />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Ripeti modifica"
            title="Ripeti modifica (Ctrl+Y)"
            disabled={!editor.canRedo}
            onClick={editor.redo}
          >
            <Redo2 />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={panelOpen ? 'Chiudi proprietà' : 'Apri proprietà'}
            aria-pressed={panelOpen}
            title="Proprietà"
            onClick={() => setPanelOpen(!panelOpen)}
          >
            <PanelRight />
          </Button>
        </div>
        <Button
          size="sm"
          variant={simulating ? 'secondary' : 'outline'}
          aria-pressed={simulating}
          title="Prova le scelte del template senza salvare"
          onClick={() => setSimulating(!simulating)}
        >
          <FlaskConical />
          Simula
        </Button>
        {editor.issues.length ? (
          <Button
            size="sm"
            variant="ghost"
            className="text-destructive"
            onClick={() => {
              editor.select(editor.issues[0]!.id);
              setPanelOpen(true);
              setSimulating(false);
            }}
          >
            <CircleAlert />
            {editor.issues.length} da completare
          </Button>
        ) : null}
        <Button onClick={save} disabled={Boolean(source) && !editor.dirty}>
          <Save />
          Salva template
        </Button>
      </div>

      <div className="relative flex min-h-0 flex-1 gap-3">
        {simulating ? (
          <TemplateSimulation
            template={draft}
            sites={sites}
            vehicles={vehicles}
            settings={settings}
          />
        ) : view === 'list' ? (
          <TemplateList {...viewProps} />
        ) : (
          <TemplateBuilder {...viewProps} />
        )}
        {panelOpen && !simulating ? (
          <div className="flex w-[22rem] shrink-0 flex-col max-lg:absolute max-lg:inset-y-0 max-lg:right-0 max-lg:z-10 max-lg:max-w-[calc(100%-2rem)] max-lg:shadow-lg">
            <TemplateProperties
              editor={editor}
              sites={sites}
              vehicles={vehicles}
              onDuplicate={viewProps.duplicate}
              onDelete={remove}
              confirm={setConfirmRequest}
            />
          </div>
        ) : null}
      </div>

      <AlertDialog
        open={Boolean(confirmRequest)}
        onOpenChange={(open) => {
          if (!open) setConfirmRequest(undefined);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmRequest?.title}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmRequest?.description}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annulla</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                confirmRequest?.onConfirm();
                setConfirmRequest(undefined);
              }}
            >
              {confirmRequest?.action}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={Boolean(answerDiscard)}
        onOpenChange={(open) => {
          if (!open) answer(false);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Scartare le modifiche al template?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Le modifiche non salvate andranno perse.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Continua a modificare</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => answer(true)}
            >
              Scarta modifiche
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
