import { pointerIntersection } from '@dnd-kit/collision';
import { Accessibility, PointerActivationConstraints } from '@dnd-kit/dom';
import {
  DragDropProvider,
  DragOverlay,
  PointerSensor,
  useDraggable,
  useDroppable,
} from '@dnd-kit/react';
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  Position,
  ReactFlow,
  type NodeProps,
  type ReactFlowInstance,
} from '@xyflow/react';
import {
  ArrowDown,
  ArrowUp,
  CircleAlert,
  Copy,
  Ellipsis,
  FolderInput,
  Library,
  Plus,
  Trash2,
} from 'lucide-react';
import { cn } from 'cn';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import type {
  ReusableSubItem,
  Site,
  SiteRef,
  Template,
  TemplateStep,
} from '../../../domain/model';
import {
  findStep,
  locateStep,
  moveStep,
  moveTargets,
  type ListRef,
} from '../../../domain/template-editing';
import { flattenSteps } from '../../../domain/template-steps';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { kindLabel, reusableDetail } from './ReusableDialog';
import {
  builderViewport,
  layoutBuilder,
  OPTION_H,
  type BuilderNode,
  type BuilderNodeData,
} from './builder-layout';
import {
  blockKinds,
  listLabel,
  simpleOptionEffect,
  stepSummary,
  stepTitle,
} from './template-blocks';

/** What the + menu inserts: a new block of a kind, or a copy of a catalog element. */
export type InsertPick =
  { kind: TemplateStep['kind'] } | { reusable: ReusableSubItem };

/** Data and commands shared by Builder and Lista: both views call the same ones. */
export interface BuilderActions {
  template: Template;
  sites: Site[];
  reusableItems: ReusableSubItem[];
  selectedId?: string;
  issues: Map<string, string[]>;
  /** View state: containers the user opened or closed. */
  toggled: Set<string>;
  select: (id?: string) => void;
  toggle: (id: string) => void;
  insert: (ref: ListRef, index: number, pick: InsertPick) => void;
  move: (id: string, delta: -1 | 1) => void;
  moveTo: (id: string, ref: ListRef, index: number) => void;
  duplicate: (id: string) => void;
  remove: (id: string) => void;
}

export const BuilderContext = createContext<BuilderActions | null>(null);
export const useBuilder = () => useContext(BuilderContext)!;

export const toggleLabel = (open?: boolean, compact?: boolean) =>
  compact
    ? open
      ? 'Compatta opzioni'
      : 'Mostra rami delle opzioni'
    : open
      ? 'Comprimi'
      : 'Espandi';

type Props<K extends BuilderNodeData['kind']> = NodeProps<
  BuilderNode & { data: Extract<BuilderNodeData, { kind: K }> }
>;

// Nodes are neither selectable nor draggable, so React Flow gives them
// pointer-events: none: interactive parts opt back in. Menu triggers and
// blocks also need `nopan`: Base UI opens menus on mousedown and blocks are
// dragged, both of which the canvas pan would swallow.

/** What a drop lands on: an insertion point, or a closed block to open. */
type Drop = { listRef: ListRef; index: number } | { open: string };

// A click without movement still selects: dragging starts after 5px.
const blockSensors = [
  PointerSensor.configure({
    activationConstraints: [
      new PointerActivationConstraints.Distance({ value: 5 }),
    ],
  }),
];

// Edges attach to these; users never connect anything by hand.
const handles = (top = true, bottom = true) => (
  <>
    {top ? (
      <Handle
        type="target"
        position={Position.Top}
        isConnectable={false}
        className="!pointer-events-none !opacity-0"
      />
    ) : null}
    {bottom ? (
      <Handle
        type="source"
        position={Position.Bottom}
        isConnectable={false}
        className="!pointer-events-none !opacity-0"
      />
    ) : null}
  </>
);

function siteLabel(
  ref: SiteRef | undefined,
  template: Template,
  sites: Site[],
) {
  if (!ref) return 'Contesto';
  if (ref.kind === 'default_departure') return 'Partenza predefinita';
  if (ref.kind === 'quote_main_site') return 'Sede del cliente';
  if (ref.kind === 'site')
    return sites.find((site) => site.id === ref.siteId)?.name ?? 'Sede';
  return (
    template.references
      .find((entry) => entry.id === ref.referenceId)
      ?.label.trim() || 'Riferimento'
  );
}

/** The line under a block title, with travel endpoints when set. */
export const blockSummary = (step: TemplateStep, builder: BuilderActions) =>
  step.kind === 'travel' && (step.departure || step.destination)
    ? `${siteLabel(step.departure, builder.template, builder.sites)} ${step.roundTrip ? '↔' : '→'} ${siteLabel(step.destination, builder.template, builder.sites)}`
    : stepSummary(step, builder.template);

export const isContainer = (step: TemplateStep) =>
  step.kind !== 'time' && step.kind !== 'expense' && step.kind !== 'travel';

/** Icon, title and summary: the face of a block, also on the dragged copy. */
function BlockFace({ step }: { step: TemplateStep }) {
  const builder = useBuilder();
  const Icon = blockKinds[step.kind].icon;
  return (
    <>
      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
        <Icon className="size-4" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">
          {stepTitle(step)}
        </span>
        <span className="block truncate text-xs text-muted-foreground">
          {blockSummary(step, builder)}
        </span>
      </span>
    </>
  );
}

function BlockNode({ data }: Props<'block'>) {
  const builder = useBuilder();
  const { step, open, compact } = data;
  const root = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLButtonElement>(null);
  const { isDragSource } = useDraggable({
    id: step.id,
    type: 'step',
    element: root,
    handle: body,
    sensors: blockSensors,
  });
  const { isDropTarget } = useDroppable<Drop>({
    id: `open:${step.id}`,
    element: root,
    accept: 'step',
    data: { open: step.id },
    disabled: open || !isContainer(step) || isDragSource,
    // Only right under the pointer, ahead of the insertion points around it.
    collisionDetector: pointerIntersection,
    collisionPriority: 1,
  });
  const selected = builder.selectedId === step.id;
  const issues = builder.issues.get(step.id);
  return (
    <>
      {/* Outside the dragged element: edges stay put while it moves. */}
      {handles()}
      <div
        ref={root}
        className={cn(
          'group nopan pointer-events-auto relative flex size-full flex-col rounded-xl border bg-card text-card-foreground shadow-xs transition-colors',
          selected
            ? 'border-primary ring-3 ring-primary/20'
            : issues
              ? 'border-destructive/60'
              : 'hover:border-foreground/25',
          isDropTarget && 'border-primary ring-3 ring-primary/40',
          // While dragged, the block shows where it lands in the preview.
          isDragSource && 'border-dashed border-primary opacity-60',
        )}
      >
        {/* The whole card, options included, clicks and drags. */}
        <button
          ref={body}
          type="button"
          className="nodrag flex size-full min-w-0 cursor-grab flex-col rounded-xl text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          aria-pressed={selected}
          aria-expanded={isContainer(step) ? open : undefined}
          onClick={() => {
            builder.select(step.id);
            if (isContainer(step)) builder.toggle(step.id);
          }}
          // Canc on the selected card: same as Elimina, confirmations included.
          onKeyDown={(event) => {
            if (event.key === 'Delete' && selected) builder.remove(step.id);
          }}
        >
          {/* The layout sizes the card in px: the title row takes what the
              options leave, so nothing spills past the border. */}
          <span className="flex min-h-0 w-full flex-1 items-center gap-3 pr-16 pl-3">
            <BlockFace step={step} />
          </span>
          {compact && !open && step.kind === 'choice' ? (
            <span className="block w-full px-3 pb-2">
              {step.options.map((option, index) => (
                <span
                  key={option.id}
                  className="flex items-center gap-2 text-xs"
                  style={{ height: OPTION_H }}
                >
                  <span className="min-w-0 flex-1 truncate">
                    {option.name.trim() || `Opzione ${index + 1}`}
                    {step.defaultOptionIds.includes(option.id) ? (
                      <span className="text-muted-foreground">
                        {' '}
                        · predefinita
                      </span>
                    ) : null}
                  </span>
                  <span className="tabular-nums text-muted-foreground">
                    {simpleOptionEffect(option.steps)}
                  </span>
                </span>
              ))}
            </span>
          ) : null}
        </button>
        {issues ? (
          <CircleAlert
            className="pointer-events-none absolute top-2 right-9 size-4 text-destructive"
            aria-label={issues.join(' ')}
          />
        ) : null}
        <div className="nodrag nopan absolute top-1.5 right-1.5">
          <BlockMenu step={step} />
        </div>
      </div>
    </>
  );
}

/** Rendered only while the submenu is open: it tries every destination. */
function MoveTargets({ id }: { id: string }) {
  const builder = useBuilder();
  const targets = moveTargets(builder.template, id);
  if (!targets.length)
    return <DropdownMenuItem disabled>Nessun’altra posizione</DropdownMenuItem>;
  return targets.map(({ ref, index }) => (
    <DropdownMenuItem
      key={`${ref.ownerId}:${ref.branch ?? ''}`}
      onClick={() => builder.moveTo(id, ref, index)}
    >
      {listLabel(builder.template, ref)}
    </DropdownMenuItem>
  ));
}

export function BlockMenu({ step }: { step: TemplateStep }) {
  const builder = useBuilder();
  const title = stepTitle(step);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={`Azioni per ${title}`}
          />
        }
      >
        <Ellipsis />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => builder.move(step.id, -1)}>
          <ArrowUp />
          Sposta su
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => builder.move(step.id, 1)}>
          <ArrowDown />
          Sposta giù
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <FolderInput />
            Sposta in
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <MoveTargets id={step.id} />
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuItem onClick={() => builder.duplicate(step.id)}>
          <Copy />
          Duplica
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          onClick={() => builder.remove(step.id)}
        >
          <Trash2 />
          Elimina
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const kindItems = (
  kinds: TemplateStep['kind'][],
  insert: (pick: InsertPick) => void,
) =>
  kinds.map((kind) => {
    const Icon = blockKinds[kind].icon;
    return (
      <DropdownMenuItem key={kind} onClick={() => insert({ kind })}>
        <Icon className="text-muted-foreground" />
        {blockKinds[kind].label}
      </DropdownMenuItem>
    );
  });

/** The + menu: block kinds and independent copies of catalog elements. */
export function InsertMenu({
  listRef,
  index,
}: {
  listRef: ListRef;
  index: number;
}) {
  const builder = useBuilder();
  const insert = (pick: InsertPick) => builder.insert(listRef, index, pick);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            size="icon-xs"
            variant="outline"
            className="nodrag nopan pointer-events-auto rounded-full bg-background text-muted-foreground hover:text-foreground"
            aria-label="Aggiungi un blocco qui"
            title="Aggiungi un blocco qui"
          />
        }
      >
        <Plus />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-auto min-w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Elementi operativi</DropdownMenuLabel>
          {kindItems(['time', 'expense', 'travel'], insert)}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel>Logica e organizzazione</DropdownMenuLabel>
          {kindItems(['group', 'choice', 'optional', 'condition'], insert)}
        </DropdownMenuGroup>
        {builder.reusableItems.length ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <Library />
                Da catalogo
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-auto max-w-96 min-w-64">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Copia indipendente</DropdownMenuLabel>
                  {builder.reusableItems.map((item) => {
                    const Icon = blockKinds[item.kind].icon;
                    return (
                      <DropdownMenuItem
                        key={item.id}
                        onClick={() => insert({ reusable: item })}
                      >
                        <Icon className="text-muted-foreground" />
                        <span className="min-w-0 flex-1 truncate">
                          {item.description.trim() || kindLabel(item.kind)}
                        </span>
                        <span className="truncate text-xs text-muted-foreground">
                          {reusableDetail(item)}
                        </span>
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function AddNode({ id, data }: Props<'add'>) {
  const { ref, isDropTarget } = useDroppable<Drop>({
    id,
    accept: 'step',
    data: { listRef: data.ref, index: data.index },
  });
  return (
    <div
      ref={ref}
      className={cn(
        'grid size-full place-items-center rounded-full',
        isDropTarget && 'ring-3 ring-primary',
      )}
    >
      {handles()}
      <InsertMenu listRef={data.ref} index={data.index} />
    </div>
  );
}

function TerminalNode({ id, data }: Props<'terminal'>) {
  return (
    <div className="grid size-full place-items-center rounded-full border bg-muted text-xs font-medium text-muted-foreground">
      {handles(id !== 'start', id !== 'end')}
      {data.label}
    </div>
  );
}

export function VoceButton({
  voceId,
  name,
  className,
  children,
}: {
  voceId: string;
  name: string;
  className?: string;
  children?: ReactNode;
}) {
  const builder = useBuilder();
  const selected = builder.selectedId === voceId;
  const issues = builder.issues.get(voceId);
  return (
    <button
      type="button"
      data-list-id={voceId}
      className={cn(
        'nodrag flex items-center gap-2 rounded-lg border bg-secondary px-3 text-left text-sm font-medium text-secondary-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
        selected && 'border-primary ring-3 ring-primary/20',
        !selected && issues && 'border-destructive/60',
        className,
      )}
      aria-pressed={selected}
      onClick={() => builder.select(voceId)}
    >
      {children}
      <span className="text-xs text-muted-foreground">Voce</span>
      <span className="min-w-0 flex-1 truncate">
        {name.trim() || 'Senza nome'}
      </span>
      {issues ? (
        <CircleAlert
          className="size-4 text-destructive"
          aria-label={issues.join(' ')}
        />
      ) : null}
    </button>
  );
}

function VoceNode({ data }: Props<'voce'>) {
  return (
    <VoceButton
      voceId={data.voceId}
      name={data.name}
      className="pointer-events-auto size-full"
    >
      {handles()}
    </VoceButton>
  );
}

function LabelNode({ data }: Props<'label'>) {
  return (
    <div className="grid size-full place-items-center">
      {handles()}
      <span className="max-w-full truncate rounded-full border bg-background px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
        {data.text}
      </span>
    </div>
  );
}

function FrameNode() {
  return (
    <div className="pointer-events-none size-full rounded-2xl border border-dashed bg-muted/30" />
  );
}

function MergeNode() {
  return <div className="size-full rounded-full bg-border">{handles()}</div>;
}

const nodeTypes = {
  block: BlockNode,
  add: AddNode,
  terminal: TerminalNode,
  voce: VoceNode,
  label: LabelNode,
  frame: FrameNode,
  merge: MergeNode,
};

const ariaLabelConfig = {
  'controls.ariaLabel': 'Controlli del canvas',
  'controls.zoomIn.ariaLabel': 'Ingrandisci',
  'controls.zoomOut.ariaLabel': 'Riduci',
  'controls.fitView.ariaLabel': 'Adatta alla vista',
};

const OPEN_DELAY = 600;

/**
 * While dragging, a closed block held under the pointer opens after a delay;
 * once the pointer leaves the frame of a block opened this way, it closes
 * again after the same delay.
 */
function useAutoOpen(
  toggle: (id: string) => void,
  wrapper: RefObject<HTMLDivElement | null>,
) {
  const hover = useRef<{ id: string; timer: number }>(undefined);
  const opened = useRef(new Map<string, number | undefined>());
  return {
    over(id?: string) {
      if (hover.current?.id === id) return;
      window.clearTimeout(hover.current?.timer);
      hover.current = id
        ? {
            id,
            timer: window.setTimeout(() => {
              toggle(id);
              opened.current.set(id, undefined);
              hover.current = undefined;
            }, OPEN_DELAY),
          }
        : undefined;
    },
    move({ x, y }: { x: number; y: number }) {
      for (const [id, timer] of opened.current) {
        const frame = wrapper.current
          ?.querySelector(`[data-id="frame:${CSS.escape(id)}"]`)
          ?.getBoundingClientRect();
        const inside =
          frame &&
          x >= frame.left &&
          x <= frame.right &&
          y >= frame.top &&
          y <= frame.bottom;
        if (inside) {
          window.clearTimeout(timer);
          opened.current.set(id, undefined);
        } else if (timer === undefined)
          opened.current.set(
            id,
            window.setTimeout(() => {
              toggle(id);
              opened.current.delete(id);
            }, OPEN_DELAY),
          );
      }
    },
    /** Whatever is open at the drop stays open. */
    end() {
      window.clearTimeout(hover.current?.timer);
      hover.current = undefined;
      for (const timer of opened.current.values()) window.clearTimeout(timer);
      opened.current.clear();
    },
  };
}

/**
 * The guided canvas: nodes and edges are derived from the draft on every
 * change, so the canvas never owns data, order or links.
 */
export function TemplateBuilder(actions: BuilderActions) {
  const wrapper = useRef<HTMLDivElement>(null);
  const flow = useRef<ReactFlowInstance<BuilderNode>>(undefined);
  const dragging = useRef(false);
  // While dragging, the flow is laid out as if the block were already moved:
  // the draft changes only on drop.
  const [preview, setPreview] = useState<Template>();
  const dragged = useRef<string>(undefined);
  const autoOpen = useAutoOpen((id) => {
    // A block closing on what the preview put inside it hides the block:
    // the preview goes back to the start.
    setPreview((current) => {
      const block = current && findStep(current, id);
      return block &&
        flattenSteps([block]).some((step) => step.id === dragged.current)
        ? undefined
        : current;
    });
    actions.toggle(id);
  }, wrapper);
  const shown = preview ?? actions.template;
  const { nodes, edges } = useMemo(
    () => layoutBuilder(shown, actions.toggled),
    [shown, actions.toggled],
  );
  // Always centered across: after every layout change and resize, but never
  // moving the canvas under a block being dragged. A long flow keeps the zoom
  // and scroll the user chose (builderViewport).
  const placed = useRef(false);
  const fit = useCallback((duration = 200) => {
    const instance = flow.current;
    const box = wrapper.current;
    if (dragging.current || !instance || !box) return;
    const view = builderViewport(
      instance.getNodesBounds(instance.getNodes()),
      { width: box.clientWidth, height: box.clientHeight },
      placed.current ? instance.getViewport() : undefined,
    );
    placed.current = true;
    void instance.setViewport(view, { duration });
  }, []);
  useEffect(() => fit(), [fit, nodes]);
  useEffect(() => {
    const observer = new ResizeObserver(() => fit(0));
    observer.observe(wrapper.current!);
    return () => observer.disconnect();
  }, [fit]);
  return (
    <BuilderContext.Provider value={actions}>
      <div
        ref={wrapper}
        className="relative min-h-0 min-w-0 flex-1 overflow-hidden rounded-xl border bg-background"
      >
        <DragDropProvider
          // Pointer-only here (keyboards use Sposta in): the accessibility
          // plugin would overwrite the blocks' aria-pressed selection state.
          plugins={(defaults) =>
            defaults.filter((plugin) => plugin !== Accessibility)
          }
          onDragStart={(event) => {
            dragging.current = true;
            dragged.current = String(event.operation.source?.id);
          }}
          onDragOver={(event) => {
            const drop = event.operation.target?.data as Drop | undefined;
            autoOpen.over(drop && 'open' in drop ? drop.open : undefined);
            const id = dragged.current;
            // Invalid spots keep the last valid preview.
            if (id && drop && 'listRef' in drop)
              setPreview((current) => {
                const moved = moveStep(
                  current ?? actions.template,
                  id,
                  drop.listRef,
                  drop.index,
                );
                return moved.ok ? moved.value : current;
              });
          }}
          onDragMove={(event) =>
            autoOpen.move(event.operation.position.current)
          }
          onDragEnd={(event) => {
            autoOpen.end();
            dragging.current = false;
            // The drop keeps what the preview shows, wherever the pointer is.
            const id = dragged.current;
            const from = id && locateStep(actions.template, id);
            const to = id && preview && locateStep(preview, id);
            if (!event.canceled && id && from && to) {
              const same =
                from.ref.ownerId === to.ref.ownerId &&
                from.ref.branch === to.ref.branch;
              // moveStep counts the index before taking the block out.
              actions.moveTo(
                id,
                to.ref,
                same && from.index <= to.index ? to.index + 1 : to.index,
              );
            }
            setPreview(undefined);
            dragged.current = undefined;
            fit();
          }}
        >
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            nodesDraggable={false}
            nodesConnectable={false}
            nodesFocusable={false}
            edgesFocusable={false}
            elementsSelectable={false}
            deleteKeyCode={null}
            minZoom={0.3}
            maxZoom={1.5}
            ariaLabelConfig={ariaLabelConfig}
            proOptions={{ hideAttribution: true }}
            onInit={(instance) => {
              flow.current = instance;
              fit(0);
            }}
            onPaneClick={() => actions.select(undefined)}
          >
            <Background variant={BackgroundVariant.Dots} gap={20} size={1} />
            <Controls showInteractive={false} position="bottom-left" />
          </ReactFlow>
          {/* A copy outside the canvas follows the pointer, so the block itself
              can move through the preview. No drop animation: the flow
              re-centers on drop and the copy would fly to a stale spot. */}
          <DragOverlay dropAnimation={null}>
            {(source) => {
              const step = findStep(shown, String(source.id));
              return step ? (
                <div className="flex size-full items-center gap-3 rounded-xl border bg-card pr-4 pl-3 text-card-foreground shadow-lg">
                  <BlockFace step={step} />
                </div>
              ) : null;
            }}
          </DragOverlay>
        </DragDropProvider>
      </div>
    </BuilderContext.Provider>
  );
}
