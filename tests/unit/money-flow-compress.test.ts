import { describe, expect, it } from 'vitest';
import { compressFlow } from '../../src/renderer/components/MoneyFlowChart';

describe('compressione del Sankey', () => {
  it('comprime le categorie con la radice quadrata, divide le sottocategorie in proporzione e conserva gli importi reali', () => {
    const flow = compressFlow({
      nodes: [
        { name: 'Totale' },
        { name: 'Imposte' },
        { name: 'Bar' },
        { name: 'IVA' },
        { name: 'INPS' },
      ],
      links: [
        { source: 0, target: 1, value: 10000 },
        { source: 1, target: 3, value: 7500 },
        { source: 0, target: 2, value: 100 },
        { source: 1, target: 4, value: 2500 },
      ],
    });
    const link = (target: number) =>
      flow.links.find((item) => item.target === target)!;
    expect(link(1).value).toBe(100);
    expect(link(2).value).toBe(10);
    expect(link(3).value).toBe(75);
    expect(link(4).value).toBe(25);
    expect(flow.links.map((item) => [item.target, item.amount])).toEqual(
      expect.arrayContaining([
        [1, 10000],
        [2, 100],
        [3, 7500],
        [4, 2500],
      ]),
    );
  });
});
