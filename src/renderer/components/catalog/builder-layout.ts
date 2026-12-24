import {
  getViewportForBounds,
  type Edge,
  type Node,
  type Rect,
  type Viewport,
} from '@xyflow/react';
import type { Template, TemplateStep } from '../../../domain/model';
import type { ListRef } from '../../../domain/template-editing';
import { simpleOptionEffect } from './template-blocks';

export const BLOCK_W = 272;
export const BLOCK_H = 64;
export const OPTION_H = 24;
const ADD = 24;
const GAP = 16;
const COLUMN_GAP = 32;
const PAD = 16;
const LABEL_H = 24;
const MERGE = 8;

export type BuilderNodeData =
  | { kind: 'terminal'; label: string }
  | { kind: 'block'; step: TemplateStep; open?: boolean; compact?: boolean }
  | { kind: 'add'; ref: ListRef; index: number }
  | { kind: 'voce'; voceId: string; name: string }
  | { kind: 'label'; text: string }
  | { kind: 'frame' }
  | { kind: 'merge' };
export type BuilderNode = Node<BuilderNodeData>;

interface Block {
  width: number;
  height: number;
  nodes: BuilderNode[];
  edges: Edge[];
  /** Node the incoming edge reaches and the outgoing edge leaves. */
  entry: string;
  exit: string;
}

/** `bend`: how far down a branch link turns, from its source (0) to its target (1). */
const edge = (source: string, target: string, bend?: number): Edge => ({
  id: `${source}->${target}`,
  source,
  target,
  // No offset: blocks are closer than the default one, which loops back up.
  ...(bend === undefined
    ? { type: 'straight' }
    : { type: 'smoothstep', pathOptions: { offset: 0, stepPosition: bend } }),
  selectable: false,
  focusable: false,
});

function single(
  id: string,
  width: number,
  height: number,
  data: BuilderNodeData,
): Block {
  return {
    width,
    height,
    nodes: [
      { id, type: data.kind, position: { x: 0, y: 0 }, width, height, data },
    ],
    edges: [],
    entry: id,
    exit: id,
  };
}

const shift = (block: Block, dx: number, dy: number) =>
  block.nodes.map((node) => ({
    ...node,
    position: { x: node.position.x + dx, y: node.position.y + dy },
  }));

/** Blocks one under the other, centered, each linked to the next. */
function stack(parts: Block[], gap = GAP): Block {
  const width = Math.max(...parts.map((part) => part.width));
  const nodes: BuilderNode[] = [];
  const edges: Edge[] = [];
  let y = 0;
  parts.forEach((part, index) => {
    nodes.push(...shift(part, (width - part.width) / 2, y));
    edges.push(...part.edges);
    if (index > 0) edges.push(edge(parts[index - 1]!.exit, part.entry));
    y += part.height + gap;
  });
  return {
    width,
    height: y - gap,
    nodes,
    edges,
    entry: parts[0]!.entry,
    exit: parts.at(-1)!.exit,
  };
}

/** A header with side-by-side columns that join again below. */
function branches(header: Block, columns: Block[], mergeId: string): Block {
  if (!columns.length) return header;
  const total =
    columns.reduce((sum, column) => sum + column.width, 0) +
    COLUMN_GAP * (columns.length - 1);
  const width = Math.max(header.width, total);
  const nodes = shift(header, (width - header.width) / 2, 0);
  const edges = [...header.edges];
  const top = header.height + GAP * 1.5;
  let x = (width - total) / 2;
  for (const column of columns) {
    nodes.push(...shift(column, x, top));
    edges.push(
      ...column.edges,
      edge(header.exit, column.entry, 0.5),
      // Below the tallest column, or the line would cross its blocks.
      edge(column.exit, mergeId, 1),
    );
    x += column.width + COLUMN_GAP;
  }
  const bottom =
    top + Math.max(...columns.map((column) => column.height)) + GAP;
  nodes.push(
    ...single(mergeId, MERGE, MERGE, { kind: 'merge' }).nodes.map((node) => ({
      ...node,
      position: { x: (width - MERGE) / 2, y: bottom },
    })),
  );
  return {
    width,
    height: bottom + MERGE,
    nodes,
    edges,
    entry: header.entry,
    exit: mergeId,
  };
}

/** A dashed frame behind a container and its content. */
function framed(inner: Block, id: string): Block {
  const width = inner.width + PAD * 2;
  const height = inner.height + PAD * 2;
  const frame: BuilderNode = {
    id: `frame:${id}`,
    type: 'frame',
    position: { x: 0, y: 0 },
    width,
    height,
    zIndex: -1,
    data: { kind: 'frame' },
  };
  return {
    ...inner,
    width,
    height,
    nodes: [frame, ...shift(inner, PAD, PAD)],
  };
}

const listKey = (ref: ListRef) => `${ref.ownerId}:${ref.branch ?? ''}`;

function list(
  steps: TemplateStep[],
  ref: ListRef,
  toggled: Set<string>,
): Block {
  const add = (index: number) =>
    single(`add:${listKey(ref)}:${index}`, ADD, ADD, {
      kind: 'add',
      ref,
      index,
    });
  return stack([
    add(0),
    ...steps.flatMap((step, index) => [
      layoutStep(step, toggled),
      add(index + 1),
    ]),
  ]);
}

const column = (
  text: string,
  steps: TemplateStep[],
  ref: ListRef,
  toggled: Set<string>,
) =>
  stack([
    single(`label:${listKey(ref)}`, BLOCK_W, LABEL_H, { kind: 'label', text }),
    list(steps, ref, toggled),
  ]);

/** Whether a choice fits in one block: each option adds nothing or one fixed value. */
export const isCompactChoice = (step: TemplateStep) =>
  step.kind === 'choice' &&
  step.options.every(
    (option) => simpleOptionEffect(option.steps) !== undefined,
  );

/**
 * Containers start open and close when toggled; a compact choice starts
 * closed and shows its branches when toggled.
 */
export const isOpen = (step: TemplateStep, toggled: Set<string>) =>
  isCompactChoice(step) ? toggled.has(step.id) : !toggled.has(step.id);

function layoutStep(step: TemplateStep, toggled: Set<string>): Block {
  const open = isOpen(step, toggled);
  const compact = isCompactChoice(step);
  const block = (height = BLOCK_H) =>
    single(step.id, BLOCK_W, height, { kind: 'block', step, open, compact });
  switch (step.kind) {
    case 'group':
    case 'optional':
      return open
        ? framed(
            stack([block(), list(step.steps, { ownerId: step.id }, toggled)]),
            step.id,
          )
        : block();
    case 'choice':
      if (!open)
        return block(
          compact ? BLOCK_H + OPTION_H * step.options.length : BLOCK_H,
        );
      return framed(
        branches(
          block(),
          step.options.map((option, index) =>
            column(
              option.name.trim() || `Opzione ${index + 1}`,
              option.steps,
              { ownerId: option.id },
              toggled,
            ),
          ),
          `merge:${step.id}`,
        ),
        step.id,
      );
    case 'condition':
      return open
        ? framed(
            branches(
              block(),
              [
                column(
                  'Se vero',
                  step.then,
                  { ownerId: step.id, branch: 'then' },
                  toggled,
                ),
                column(
                  'Altrimenti',
                  step.otherwise,
                  { ownerId: step.id, branch: 'otherwise' },
                  toggled,
                ),
              ],
              `merge:${step.id}`,
            ),
            step.id,
          )
        : block();
    default:
      return block();
  }
}

/**
 * Deterministic vertical projection of the template: positions come only from
 * the structure, never the other way round.
 */
export function layoutBuilder(
  template: Pick<Template, 'items'>,
  toggled: Set<string>,
): { nodes: BuilderNode[]; edges: Edge[] } {
  const voci = template.items.map((item) => {
    const steps = list(item.steps, { ownerId: item.id }, toggled);
    return template.items.length > 1
      ? stack([
          single(`voce:${item.id}`, BLOCK_W, 40, {
            kind: 'voce',
            voceId: item.id,
            name: item.name,
          }),
          steps,
        ])
      : steps;
  });
  const root = stack([
    single('start', 96, 32, { kind: 'terminal', label: 'Inizio' }),
    stack(voci, GAP * 2),
    single('end', 96, 32, { kind: 'terminal', label: 'Fine' }),
  ]);
  return { nodes: shift(root, -root.width / 2, 0), edges: root.edges };
}

/** Below this zoom the blocks' text is no longer readable. */
export const READABLE_ZOOM = 0.75;
const VIEW_PAD = 24;

/**
 * Where the canvas looks after a layout change or a resize. A flow that fits
 * at a readable zoom is shown whole. A longer one keeps the zoom and vertical
 * scroll of `current` (opening at the start with a readable zoom when there is
 * none), stays centered across and never scrolls past its start or end.
 */
export function builderViewport(
  bounds: Rect,
  size: { width: number; height: number },
  current?: Viewport,
): Viewport {
  const whole = getViewportForBounds(
    bounds,
    size.width,
    size.height,
    0,
    1,
    0.1,
  );
  if (whole.zoom >= READABLE_ZOOM) return whole;
  const zoom = current?.zoom ?? READABLE_ZOOM;
  const x = size.width / 2 - (bounds.x + bounds.width / 2) * zoom;
  const start = VIEW_PAD - bounds.y * zoom;
  const end = size.height - VIEW_PAD - (bounds.y + bounds.height) * zoom;
  // Zoomed out enough to show it all: centered.
  if (end >= start) return { x, y: (start + end) / 2, zoom };
  return { x, y: Math.min(start, Math.max(end, current?.y ?? start)), zoom };
}
