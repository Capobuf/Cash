import { Combobox as ComboboxPrimitive } from '@base-ui/react';
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  Position,
  ReactFlow,
  type NodeProps,
} from '@xyflow/react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Copy,
  Ellipsis,
  FolderInput,
  Plus,
  Trash2,
} from 'lucide-react';
import { cn } from 'cn';
import {
  createContext,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type {
  ReusableSubItem,
  Site,
  SiteRef,
  Template,
  TemplateStep,
} from '../../../domain/model';
import { moveTargets, type ListRef } from '../../../domain/template-editing';
import { Button } from '@/components/ui/button';
import {
  ComboboxCollection,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxInput,
  ComboboxItem,
  ComboboxLabel,
  ComboboxList,
} from '@/components/ui/combobox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { matchesSelection } from '@/components/ui/selection-field';
import { kindLabel, reusableDetail } from './ReusableDialog';
import {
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

function BlockNode({ data }: Props<'block'>) {
  const builder = useBuilder();
  const { step, open, compact } = data;
  const Icon = blockKinds[step.kind].icon;
  const selected = builder.selectedId === step.id;
  const issues = builder.issues.get(step.id);
  const summary = blockSummary(step, builder);
  return (
    <div
      className={cn(
        'group relative flex size-full flex-col rounded-xl border bg-card text-card-foreground shadow-xs transition-colors',
        selected
          ? 'border-primary ring-3 ring-primary/20'
          : issues
            ? 'border-destructive/60'
            : 'hover:border-foreground/25',
      )}
    >
      {handles()}
      <button
        type="button"
        className="nodrag flex h-16 w-full min-w-0 items-center gap-3 rounded-xl pr-16 pl-3 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        aria-pressed={selected}
        onClick={() => builder.select(step.id)}
      >
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
          <Icon className="size-4" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">
            {stepTitle(step)}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {summary}
          </span>
        </span>
      </button>
      {issues ? (
        <CircleAlert
          className="absolute top-2 right-9 size-4 text-destructive"
          aria-label={issues.join(' ')}
        />
      ) : null}
      {compact && !open && step.kind === 'choice' ? (
        <ul className="-mt-1 px-3 pb-2" aria-label="Opzioni">
          {step.options.map((option, index) => (
            <li
              key={option.id}
              className="flex items-center gap-2 text-xs"
              style={{ height: OPTION_H }}
            >
              <span className="min-w-0 flex-1 truncate">
                {option.name.trim() || `Opzione ${index + 1}`}
                {step.defaultOptionIds.includes(option.id) ? (
                  <span className="text-muted-foreground"> · predefinita</span>
                ) : null}
              </span>
              <span className="tabular-nums text-muted-foreground">
                {simpleOptionEffect(option.steps)}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="nodrag absolute top-1.5 right-1.5">
        <BlockMenu step={step} open={open} compact={compact} />
      </div>
    </div>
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

export function BlockMenu({
  step,
  open,
  compact,
}: {
  step: TemplateStep;
  open?: boolean;
  compact?: boolean;
}) {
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
        {isContainer(step) ? (
          <DropdownMenuItem onClick={() => builder.toggle(step.id)}>
            {open ? <ChevronDown /> : <ChevronRight />}
            {toggleLabel(open, compact)}
          </DropdownMenuItem>
        ) : null}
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

type InsertOption = {
  value: string;
  label: string;
  detail?: string;
  pick: InsertPick;
};
type InsertGroup = { label: string; items: InsertOption[] };

const kindOption = (kind: TemplateStep['kind']): InsertOption => ({
  value: kind,
  label: blockKinds[kind].label,
  pick: { kind },
});

/** The searchable + menu: block kinds and independent copies of catalog elements. */
export function InsertMenu({
  listRef,
  index,
}: {
  listRef: ListRef;
  index: number;
}) {
  const builder = useBuilder();
  const [open, setOpen] = useState(false);
  const groups: InsertGroup[] = [
    {
      label: 'Elementi operativi',
      items: (['time', 'expense', 'travel'] as const).map(kindOption),
    },
    {
      label: 'Logica e organizzazione',
      items: [
        kindOption('group'),
        kindOption('choice'),
        kindOption('optional'),
        kindOption('condition'),
      ],
    },
    ...(builder.reusableItems.length
      ? [
          {
            label: 'Da catalogo (copia indipendente)',
            items: builder.reusableItems.map((item) => ({
              value: item.id,
              label: item.description.trim() || kindLabel(item.kind),
              detail: `${kindLabel(item.kind)} · ${reusableDetail(item)}`,
              pick: { reusable: item },
            })),
          },
        ]
      : []),
  ];
  return (
    <ComboboxPrimitive.Root<InsertOption>
      open={open}
      onOpenChange={setOpen}
      items={groups}
      value={null}
      autoHighlight
      filter={(item, query) =>
        matchesSelection({ ...item, searchText: item.detail }, query)
      }
      itemToStringLabel={(item) => item.label}
      itemToStringValue={(item) => item.value}
      onValueChange={(item) => {
        if (!item) return;
        setOpen(false);
        builder.insert(listRef, index, item.pick);
      }}
    >
      <ComboboxPrimitive.Trigger
        render={
          <Button
            size="icon-xs"
            variant="outline"
            className="nodrag rounded-full bg-background text-muted-foreground hover:text-foreground"
            aria-label="Aggiungi un blocco qui"
            title="Aggiungi un blocco qui"
          />
        }
      >
        <Plus />
      </ComboboxPrimitive.Trigger>
      <ComboboxContent className="w-72 min-w-72">
        <ComboboxInput
          showTrigger={false}
          aria-label="Cerca un blocco"
          placeholder="Cerca un blocco…"
        />
        <ComboboxEmpty>Nessun blocco corrisponde alla ricerca.</ComboboxEmpty>
        <ComboboxList>
          {(group: InsertGroup) => (
            <ComboboxGroup key={group.label} items={group.items}>
              <ComboboxLabel>{group.label}</ComboboxLabel>
              <ComboboxCollection>
                {(item: InsertOption) => {
                  const Icon =
                    'kind' in item.pick
                      ? blockKinds[item.pick.kind].icon
                      : blockKinds[item.pick.reusable.kind].icon;
                  return (
                    <ComboboxItem key={item.value} value={item}>
                      <Icon className="text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate">
                        {item.label}
                      </span>
                      {item.detail ? (
                        <span className="truncate text-xs text-muted-foreground">
                          {item.detail}
                        </span>
                      ) : null}
                    </ComboboxItem>
                  );
                }}
              </ComboboxCollection>
            </ComboboxGroup>
          )}
        </ComboboxList>
      </ComboboxContent>
    </ComboboxPrimitive.Root>
  );
}

function AddNode({ data }: Props<'add'>) {
  return (
    <div className="grid size-full place-items-center">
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
    <VoceButton voceId={data.voceId} name={data.name} className="size-full">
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

/**
 * The guided canvas: nodes and edges are derived from the draft on every
 * change, so the canvas never owns data, order or links.
 */
export function TemplateBuilder(actions: BuilderActions) {
  const wrapper = useRef<HTMLDivElement>(null);
  const { nodes, edges } = useMemo(
    () => layoutBuilder(actions.template, actions.toggled),
    [actions.template, actions.toggled],
  );
  return (
    <BuilderContext.Provider value={actions}>
      <div
        ref={wrapper}
        className="relative min-h-0 min-w-0 flex-1 overflow-hidden rounded-xl border bg-background"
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
          panOnScroll
          zoomOnScroll={false}
          minZoom={0.3}
          maxZoom={1.5}
          ariaLabelConfig={ariaLabelConfig}
          onInit={(instance) => {
            // Start at full size on the top of the flow, not zoomed out to fit.
            const width = wrapper.current?.clientWidth ?? 0;
            void instance.setViewport({ x: width / 2, y: 24, zoom: 1 });
          }}
          onPaneClick={() => actions.select(undefined)}
        >
          <Background variant={BackgroundVariant.Dots} gap={20} size={1} />
          <Controls showInteractive={false} position="bottom-left" />
        </ReactFlow>
      </div>
    </BuilderContext.Provider>
  );
}
