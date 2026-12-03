import { DragDropProvider, useDraggable, useDroppable } from '@dnd-kit/react';
import {
  ChevronDown,
  ChevronRight,
  CircleAlert,
  GripVertical,
} from 'lucide-react';
import { cn } from 'cn';
import { useEffect, useRef, type ReactNode } from 'react';
import type { TemplateStep } from '../../../domain/model';
import type { ListRef } from '../../../domain/template-editing';
import { Button } from '@/components/ui/button';
import { isCompactChoice, isOpen } from './builder-layout';
import {
  BlockMenu,
  blockSummary,
  BuilderContext,
  InsertMenu,
  isContainer,
  toggleLabel,
  useBuilder,
  VoceButton,
  type BuilderActions,
} from './TemplateBuilder';
import {
  blockKinds,
  optionName,
  simpleOptionEffect,
  stepTitle,
} from './template-blocks';

const HELP_ID = 'template-list-drag-help';

interface Drop {
  listRef: ListRef;
  index: number;
}

/**
 * An insertion point: the + menu and, while dragging, a drop target. Between
 * rows the + shows only on hover or focus; the one closing a list stays visible.
 */
function Gap({
  listRef,
  index,
  disabled,
  last,
}: Drop & { disabled: boolean; last: boolean }) {
  const id = `${listRef.ownerId}:${listRef.branch ?? ''}:${index}`;
  const { ref, isDropTarget } = useDroppable<Drop>({
    id: `gap:${id}`,
    data: { listRef, index },
    accept: 'step',
    disabled,
  });
  return (
    <div
      ref={ref}
      data-list-gap={id}
      className={cn(
        'group/gap relative flex items-center pl-1',
        last ? 'h-8' : 'h-3',
        isDropTarget &&
          'before:pointer-events-none before:absolute before:inset-x-0 before:top-1/2 before:h-0.5 before:-translate-y-1/2 before:bg-primary',
      )}
    >
      {last ? (
        <InsertMenu listRef={listRef} index={index} />
      ) : (
        <div className="pointer-events-none absolute top-1/2 left-1 z-10 -translate-y-1/2 opacity-0 transition-opacity group-hover/gap:pointer-events-auto group-hover/gap:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100 has-data-popup-open:pointer-events-auto has-data-popup-open:opacity-100">
          <InsertMenu listRef={listRef} index={index} />
        </div>
      )}
    </div>
  );
}

function Steps({
  steps,
  listRef,
  disabled = false,
}: {
  steps: TemplateStep[];
  listRef: ListRef;
  disabled?: boolean;
}) {
  return (
    <ul>
      {steps.map((step, index) => (
        <li key={step.id}>
          <Gap
            listRef={listRef}
            index={index}
            disabled={disabled}
            last={false}
          />
          <StepRow step={step} disabled={disabled} />
        </li>
      ))}
      <li>
        <Gap listRef={listRef} index={steps.length} disabled={disabled} last />
      </li>
    </ul>
  );
}

/** Indented content of a container, with the branch name when it has one. */
const Branch = ({
  label,
  children,
}: {
  label?: string;
  children: ReactNode;
}) => (
  <div className="ml-5 border-l pl-3">
    {label ? (
      <p className="pt-2">
        <span className="rounded-full border bg-background px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
          {label}
        </span>
      </p>
    ) : null}
    {children}
  </div>
);

function StepChildren({
  step,
  open,
  disabled,
}: {
  step: TemplateStep;
  open: boolean;
  disabled: boolean;
}) {
  const isDefault = (id: string) =>
    step.kind === 'choice' && step.defaultOptionIds.includes(id)
      ? ' · predefinita'
      : '';
  if (step.kind === 'choice' && !open && isCompactChoice(step))
    return (
      <Branch>
        <ul aria-label={`Opzioni di ${stepTitle(step)}`} className="py-1">
          {step.options.map((option, index) => (
            <li key={option.id} className="flex gap-2 py-0.5 text-xs">
              <span className="min-w-0 truncate">
                {optionName(option, index)}
                <span className="text-muted-foreground">
                  {isDefault(option.id)}
                </span>
              </span>
              <span className="text-muted-foreground tabular-nums">
                {simpleOptionEffect(option.steps)}
              </span>
            </li>
          ))}
        </ul>
      </Branch>
    );
  if (!open) return null;
  switch (step.kind) {
    case 'group':
    case 'optional':
      return (
        <Branch>
          <Steps
            steps={step.steps}
            listRef={{ ownerId: step.id }}
            disabled={disabled}
          />
        </Branch>
      );
    case 'choice':
      return step.options.map((option, index) => (
        <Branch
          key={option.id}
          label={`${optionName(option, index)}${isDefault(option.id)}`}
        >
          <Steps
            steps={option.steps}
            listRef={{ ownerId: option.id }}
            disabled={disabled}
          />
        </Branch>
      ));
    case 'condition':
      return (
        <>
          <Branch label="Se vero">
            <Steps
              steps={step.then}
              listRef={{ ownerId: step.id, branch: 'then' }}
              disabled={disabled}
            />
          </Branch>
          <Branch label="Altrimenti">
            <Steps
              steps={step.otherwise}
              listRef={{ ownerId: step.id, branch: 'otherwise' }}
              disabled={disabled}
            />
          </Branch>
        </>
      );
    default:
      return null;
  }
}

function StepRow({
  step,
  disabled,
}: {
  step: TemplateStep;
  disabled: boolean;
}) {
  const builder = useBuilder();
  const { ref, handleRef, isDragSource } = useDraggable({
    id: step.id,
    type: 'step',
    disabled,
  });
  const Icon = blockKinds[step.kind].icon;
  const title = stepTitle(step);
  const selected = builder.selectedId === step.id;
  const issues = builder.issues.get(step.id);
  const open = isOpen(step, builder.toggled);
  const compact = isCompactChoice(step);
  return (
    <div
      ref={ref}
      data-list-id={step.id}
      className={cn(isDragSource && 'opacity-50')}
    >
      <div
        className={cn(
          'flex min-h-11 items-center gap-1 rounded-lg border bg-card pr-1 pl-0.5 text-card-foreground shadow-xs transition-colors',
          selected
            ? 'border-primary ring-3 ring-primary/20'
            : issues
              ? 'border-destructive/60'
              : 'hover:border-foreground/25',
        )}
      >
        <button
          ref={handleRef}
          type="button"
          disabled={disabled}
          aria-label={`Trascina ${title}`}
          aria-describedby={HELP_ID}
          className="grid h-8 w-5 shrink-0 cursor-grab touch-none place-items-center rounded text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 active:cursor-grabbing"
        >
          <GripVertical className="size-4" aria-hidden />
        </button>
        {isContainer(step) ? (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-expanded={open}
            aria-label={`${toggleLabel(open, compact)}: ${title}`}
            onClick={() => builder.toggle(step.id)}
          >
            {open ? <ChevronDown /> : <ChevronRight />}
          </Button>
        ) : (
          <span className="w-6 shrink-0" aria-hidden />
        )}
        <button
          type="button"
          aria-pressed={selected}
          onClick={() => builder.select(step.id)}
          // Canc on the selected row: same as Elimina, confirmations included.
          onKeyDown={(event) => {
            if (event.key === 'Delete' && selected) builder.remove(step.id);
          }}
          className="flex min-w-0 flex-1 items-center gap-2 self-stretch rounded-md px-1 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0 flex-1 truncate text-sm">
            <span className="sr-only">{blockKinds[step.kind].label}: </span>
            <span className="font-medium">{title}</span>
            <span className="text-muted-foreground">
              {' · '}
              {blockSummary(step, builder)}
            </span>
          </span>
        </button>
        {issues ? (
          <CircleAlert
            className="size-4 shrink-0 text-destructive"
            aria-label={issues.join(' ')}
          />
        ) : null}
        <BlockMenu step={step} />
      </div>
      <StepChildren
        step={step}
        open={open}
        disabled={disabled || isDragSource}
      />
    </div>
  );
}

/**
 * The Lista view: the same draft as an indented outline, with the Builder's
 * commands, menus and properties panel; only the layout differs.
 */
export function TemplateList(actions: BuilderActions) {
  const scroller = useRef<HTMLDivElement>(null);
  const { template, selectedId } = actions;
  useEffect(() => {
    if (selectedId)
      scroller.current
        ?.querySelector(`[data-list-id="${CSS.escape(selectedId)}"]`)
        ?.scrollIntoView({ block: 'nearest' });
  }, [selectedId]);
  return (
    <BuilderContext.Provider value={actions}>
      <div
        ref={scroller}
        role="region"
        aria-label="Lista del template"
        className="min-h-0 min-w-0 flex-1 overflow-auto rounded-xl border bg-background p-4"
        onClick={(event) => {
          const target = event.target as Element;
          // Portaled menus bubble here too: only bare background clicks deselect.
          if (
            event.currentTarget.contains(target) &&
            !target.closest('button, [data-list-id]')
          )
            actions.select(undefined);
        }}
      >
        <p id={HELP_ID} className="sr-only">
          Trascina un blocco dalla maniglia. Da tastiera: Spazio per prenderlo,
          frecce per spostarlo, Spazio per lasciarlo, Esc per annullare. In
          alternativa usa Sposta su, Sposta giù o Sposta in dal menu del blocco.
        </p>
        <DragDropProvider
          onDragEnd={(event) => {
            const { source, target } = event.operation;
            if (event.canceled || !source || !target) return;
            const { listRef, index } = target.data as Drop;
            actions.moveTo(String(source.id), listRef, index);
          }}
        >
          <div className="mx-auto max-w-3xl space-y-4">
            {template.items.map((item) => (
              <section key={item.id} aria-label={item.name.trim() || 'Voce'}>
                {template.items.length > 1 ? (
                  <VoceButton
                    voceId={item.id}
                    name={item.name}
                    className="w-full py-2"
                  />
                ) : null}
                <Steps steps={item.steps} listRef={{ ownerId: item.id }} />
              </section>
            ))}
          </div>
        </DragDropProvider>
      </div>
    </BuilderContext.Provider>
  );
}
