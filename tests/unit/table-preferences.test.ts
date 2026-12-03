import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  nextTableSort,
  normalizeTablePreferences,
  parseTablePage,
  readTablePreferences,
  saveTablePreferences,
  tablePageItems,
} from '../../src/renderer/lib/table-preferences';

afterEach(() => vi.unstubAllGlobals());

describe('preferenze delle tabelle', () => {
  it('cicla ascendente, discendente, default e riparte cambiando colonna', () => {
    const ascending = nextTableSort(undefined, 'date');
    expect(ascending).toEqual({ id: 'date', direction: 'asc' });
    const descending = nextTableSort(ascending, 'date');
    expect(descending).toEqual({ id: 'date', direction: 'desc' });
    expect(nextTableSort(descending, 'date')).toBeUndefined();
    expect(nextTableSort(descending, 'amount')).toEqual({
      id: 'amount',
      direction: 'asc',
    });
  });

  it('gestisce colonne aggiunte, rimosse, duplicate e preferenze non valide', () => {
    expect(
      normalizeTablePreferences(
        { order: ['b', 'old', 'b'], hidden: ['old', 'b'] },
        ['a', 'b', 'new'],
      ),
    ).toEqual({ order: ['b', 'a', 'new'], hidden: ['b'] });
    expect(
      normalizeTablePreferences({ order: 'bad', hidden: ['a', 'b'] }, [
        'a',
        'b',
      ]),
    ).toEqual({ order: ['a', 'b'], hidden: [] });
    expect(normalizeTablePreferences(null, ['a'])).toEqual({
      order: ['a'],
      hidden: [],
    });
  });

  it('ripristina le preferenze salvate senza mescolare le tabelle', () => {
    const storage = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    });
    const preferences = { order: ['amount', 'date'], hidden: ['date'] };
    expect(saveTablePreferences('quotes', preferences)).toBe(true);
    expect(readTablePreferences('quotes', ['date', 'amount'])).toEqual(
      preferences,
    );
    expect(readTablePreferences('bank', ['date', 'amount'])).toEqual({
      order: ['date', 'amount'],
      hidden: [],
    });
  });

  it('mostra prima, ultima e pagine vicine, con un’ellissi solo per salti veri', () => {
    expect(tablePageItems(0, 1)).toEqual([0]);
    expect(tablePageItems(0, 4)).toEqual([0, 1, 2, 3]);
    expect(tablePageItems(0, 10)).toEqual([0, 1, null, 9]);
    expect(tablePageItems(5, 10)).toEqual([0, null, 4, 5, 6, null, 9]);
    // One missing page is shown, not replaced by an ellipsis.
    expect(tablePageItems(3, 10)).toEqual([0, 1, 2, 3, 4, null, 9]);
    expect(tablePageItems(9, 10)).toEqual([0, null, 8, 9]);
  });

  it('accetta nel salto pagina solo numeri interi nell’intervallo', () => {
    expect(parseTablePage('3', 5)).toBe(2);
    expect(parseTablePage(' 5 ', 5)).toBe(4);
    for (const text of ['', '0', '6', '-1', '2.5', '2,5', 'abc', '1e1'])
      expect(parseTablePage(text, 5)).toBeUndefined();
  });

  it('mantiene le preferenze salvate di Movimenti prima del redesign', () => {
    const ids = [
      'date',
      'description',
      'account',
      'amount',
      'categories',
      'counts',
    ];
    const saved = {
      order: [
        'amount',
        'date',
        'description',
        'account',
        'categories',
        'counts',
      ],
      hidden: ['account'],
    };
    expect(normalizeTablePreferences(saved, ids)).toEqual(saved);
  });

  it('gestisce dati corrotti e storage non disponibile', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => '{bad',
      setItem: () => {
        throw new Error('quota');
      },
    });
    expect(readTablePreferences('quotes', ['date'])).toEqual({
      order: ['date'],
      hidden: [],
    });
    expect(
      saveTablePreferences('quotes', { order: ['date'], hidden: [] }),
    ).toBe(false);
  });
});
