import {
  getSmoothStepPath,
  getViewportForBounds,
  Position,
} from '@xyflow/react';
import { describe, expect, it } from 'vitest';
import {
  builderViewport,
  layoutBuilder,
  READABLE_ZOOM,
} from '../../src/renderer/components/catalog/builder-layout';
import { choice, option, time, voce } from '../fixtures/template-steps';

const size = { width: 1000, height: 800 };
const short = { x: -150, y: 0, width: 300, height: 500 };
const long = { x: -150, y: 0, width: 300, height: 3000 };

describe('vista del Builder', () => {
  it('mostra intero un flusso che entra a uno zoom leggibile', () => {
    expect(builderViewport(short, size, { x: 0, y: -400, zoom: 1.4 })).toEqual(
      getViewportForBounds(short, size.width, size.height, 0, 1, 0.1),
    );
  });

  it('apre un flusso lungo dall’inizio, leggibile e centrato in orizzontale', () => {
    expect(builderViewport(long, size)).toEqual({
      x: 500,
      y: 24,
      zoom: READABLE_ZOOM,
    });
  });

  it('su un flusso lungo conserva zoom e scorrimento, senza superare la fine', () => {
    const zoom = 0.9;
    expect(builderViewport(long, size, { x: 120, y: -1000, zoom })).toEqual({
      x: 500,
      y: -1000,
      zoom,
    });
    expect(builderViewport(long, size, { x: 0, y: -5000, zoom }).y).toBe(
      800 - 24 - 3000 * zoom,
    );
    // Zoomed out by the user until it all fits: centered, zoom kept.
    expect(builderViewport(long, size, { x: 0, y: 0, zoom: 0.2 })).toEqual({
      x: 500,
      y: 100,
      zoom: 0.2,
    });
  });
});

it('i rami di altezza diversa si ricongiungono sotto tutti i blocchi, senza attraversarli', () => {
  const system = choice('Sistema', [
    option('Windows', [time('Setup Windows', 10)]),
    option('Linux', [time('Setup Linux', 20), time('Driver', 20)]),
    option('macOS', [time('Setup macOS', 15)]),
  ]);
  const { nodes, edges } = layoutBuilder(
    { items: [voce([system])] },
    new Set(),
  );
  const box = (id: string) => {
    const node = nodes.find((entry) => entry.id === id)!;
    const { x, y } = node.position;
    return { x, y, width: node.width!, height: node.height! };
  };
  const branches = edges.filter((edge) => edge.type === 'smoothstep');
  expect(branches).toHaveLength(6);
  const blocks = nodes
    .filter((node) => node.type === 'block')
    .map((node) => box(node.id));
  for (const edge of branches) {
    const [from, to] = [box(edge.source), box(edge.target)];
    const [path] = getSmoothStepPath({
      sourceX: from.x + from.width / 2,
      sourceY: from.y + from.height,
      sourcePosition: Position.Bottom,
      targetX: to.x + to.width / 2,
      targetY: to.y,
      targetPosition: Position.Top,
      ...(edge as { pathOptions?: object }).pathOptions,
    });
    const numbers = path.match(/-?[\d.]+/g)!.map(Number);
    const points = numbers.flatMap((value, index) =>
      index % 2 ? [] : [{ x: value, y: numbers[index + 1]! }],
    );
    points.slice(1).forEach((point, index) => {
      const before = points[index]!;
      expect(point.y).toBeGreaterThanOrEqual(before.y);
      for (const block of blocks)
        expect(
          Math.max(point.x, before.x) > block.x &&
            Math.min(point.x, before.x) < block.x + block.width &&
            point.y > block.y &&
            before.y < block.y + block.height,
          `${edge.id} attraversa un blocco`,
        ).toBe(false);
    });
  }
});
