import { getViewportForBounds } from '@xyflow/react';
import { describe, expect, it } from 'vitest';
import {
  builderViewport,
  READABLE_ZOOM,
} from '../../src/renderer/components/catalog/builder-layout';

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
