import { useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { ChevronLeft, ChevronRight, Hash } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SelectField } from '@/components/ui/selection-field';
import { parseTablePage, tablePageItems } from '@/lib/table-preferences';

// Adapted from shadcnspace "Pagination 03 - Interactive Jump", plus numbered pages.
export function TablePagination({
  page,
  pageCount,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
}: {
  /** Zero-based and already within range. */
  page: number;
  pageCount: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
}) {
  const pageSizeId = useId();
  const hintId = useId();
  const jumpRef = useRef<HTMLButtonElement>(null);
  const [jump, setJump] = useState<string>();
  const target =
    jump === undefined ? undefined : parseTablePage(jump, pageCount);
  const closeJump = (focus: boolean) => {
    flushSync(() => setJump(undefined));
    if (focus) jumpRef.current?.focus();
  };
  const first = page * pageSize + 1;
  const last = Math.min(total, (page + 1) * pageSize);
  return (
    <div
      data-slot="table-pagination"
      className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground"
    >
      <p className="tabular-nums">
        {total ? `${first}–${last} di ${total}` : '0 risultati'}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={pageSizeId}>Righe per pagina</label>
        <SelectField
          id={pageSizeId}
          size="sm"
          value={String(pageSize)}
          onValueChange={(value) => onPageSizeChange(Number(value))}
          className="w-20"
          options={[20, 50, 100].map((size) => ({
            value: String(size),
            label: size,
          }))}
        />
        <nav
          aria-label="Paginazione"
          className="flex items-center gap-1 rounded-xl border bg-background p-1 text-foreground"
        >
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Pagina precedente"
            disabled={page === 0}
            onClick={() => onPageChange(page - 1)}
          >
            <ChevronLeft />
          </Button>
          <ul className="hidden items-center gap-0.5 sm:flex">
            {tablePageItems(page, pageCount).map((item, index) =>
              item === null ? (
                <li
                  key={`gap-${index}`}
                  aria-hidden="true"
                  className="w-5 text-center text-muted-foreground"
                >
                  …
                </li>
              ) : (
                <li key={item}>
                  <Button
                    variant={item === page ? 'outline' : 'ghost'}
                    size="sm"
                    className="min-w-7 px-1.5 tabular-nums"
                    aria-label={`Pagina ${item + 1}`}
                    aria-current={item === page ? 'page' : undefined}
                    onClick={() => onPageChange(item)}
                  >
                    {item + 1}
                  </Button>
                </li>
              ),
            )}
          </ul>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Pagina successiva"
            disabled={page >= pageCount - 1}
            onClick={() => onPageChange(page + 1)}
          >
            <ChevronRight />
          </Button>
          <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-border" />
          {jump === undefined ? (
            <Button
              ref={jumpRef}
              variant="ghost"
              size="sm"
              className="gap-1.5 tabular-nums"
              aria-label={`Pagina ${page + 1} di ${pageCount}: vai a una pagina`}
              disabled={pageCount < 2}
              onClick={() => setJump(String(page + 1))}
            >
              <span className="font-semibold">{page + 1}</span>
              <span className="text-muted-foreground">di {pageCount}</span>
              <Hash className="text-muted-foreground" />
            </Button>
          ) : (
            <form
              className="flex items-center gap-1 animate-in fade-in-0 zoom-in-95 motion-reduce:animate-none"
              onSubmit={(event) => {
                event.preventDefault();
                if (target === undefined) return;
                onPageChange(target);
                closeJump(true);
              }}
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget))
                  closeJump(false);
              }}
            >
              <Input
                autoFocus
                aria-label="Vai alla pagina"
                aria-describedby={hintId}
                aria-invalid={target === undefined}
                inputMode="numeric"
                className="h-7 w-14 px-1 text-center text-xs tabular-nums md:text-xs"
                value={jump}
                onFocus={(event) => event.currentTarget.select()}
                onChange={(event) => setJump(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.preventDefault();
                    closeJump(true);
                  }
                }}
              />
              <span id={hintId} className="sr-only">
                Un numero da 1 a {pageCount}
              </span>
              <Button
                type="submit"
                variant="secondary"
                size="sm"
                disabled={target === undefined}
              >
                Vai
              </Button>
            </form>
          )}
        </nav>
      </div>
    </div>
  );
}
