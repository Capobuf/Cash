export interface TablePreferences {
  order: string[];
  hidden: string[];
}

export type TableSort = { id: string; direction: 'asc' | 'desc' };

export function nextTableSort(current: TableSort | undefined, id: string) {
  if (current?.id !== id) return { id, direction: 'asc' } as const;
  return current.direction === 'asc'
    ? ({ id, direction: 'desc' } as const)
    : undefined;
}

/** Zero-based page buttons: first, last, current and neighbours; null is a gap. */
export function tablePageItems(page: number, pageCount: number) {
  const pages = [...new Set([0, page - 1, page, page + 1, pageCount - 1])]
    .filter((item) => item >= 0 && item < pageCount)
    .sort((a, b) => a - b);
  return pages.flatMap((item, index) => {
    const gap = index ? item - pages[index - 1]! : 1;
    // A gap of one page shows that page instead of an ellipsis.
    return gap === 2 ? [item - 1, item] : gap > 2 ? [null, item] : [item];
  });
}

/** The zero-based page typed in a jump field, if it is a whole number in range. */
export function parseTablePage(text: string, pageCount: number) {
  const value = text.trim();
  const page = /^\d+$/.test(value) ? Number(value) : 0;
  return page >= 1 && page <= pageCount ? page - 1 : undefined;
}

export function normalizeTablePreferences(
  saved: unknown,
  ids: string[],
): TablePreferences {
  const preferences = saved as Partial<TablePreferences> | null;
  const order = Array.isArray(preferences?.order)
    ? [...new Set(preferences.order.filter((id) => ids.includes(id)))]
    : [];
  order.push(...ids.filter((id) => !order.includes(id)));
  const hidden = Array.isArray(preferences?.hidden)
    ? [...new Set(preferences.hidden.filter((id) => ids.includes(id)))]
    : [];
  // Old preferences must never leave a table with no data columns.
  return { order, hidden: hidden.length === ids.length ? [] : hidden };
}

const storageKey = (key: string) => `cash:table-columns:v1:${key}`;

export function readTablePreferences(key: string, ids: string[]) {
  try {
    return normalizeTablePreferences(
      JSON.parse(localStorage.getItem(storageKey(key)) ?? 'null'),
      ids,
    );
  } catch {
    return normalizeTablePreferences(null, ids);
  }
}

export function saveTablePreferences(
  key: string,
  preferences: TablePreferences,
) {
  try {
    localStorage.setItem(storageKey(key), JSON.stringify(preferences));
    return true;
  } catch {
    return false;
  }
}
