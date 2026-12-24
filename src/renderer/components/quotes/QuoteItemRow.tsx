import { SelectField } from '@/components/ui/selection-field';
import {
  BookOpen,
  Copy,
  Pencil,
  ChevronDown,
  ListChecks,
  Route,
  MoreHorizontal,
  Plus,
  ReceiptEuro,
  Trash2,
  ListTree,
  GitBranch,
  Text,
  AlertCircle,
  SlidersHorizontal,
} from 'lucide-react';
import { useState, type ReactNode, type ComponentProps } from 'react';
import { calculateItem, type Rates } from '../../../domain/calculations';
import { canReuseQuoteSubItem } from '../../../domain/catalog';
import { d, parseDecimalInput } from '../../../domain/decimal';
import { parseDuration } from '../../../domain/duration';
import type {
  CashDocument,
  ChoiceStep,
  QuoteItem,
  QuoteSubItem,
} from '../../../domain/model';
import {
  leafChoices,
  rowChoices,
  selectedOptionIds,
} from '../../../domain/template-steps';
import type { SimpleSubInput } from '@/hooks/use-quote-controller';
import { PartialBadge } from '@/components/PartialBadge';
import type {
  MissingAnalysisTarget,
  PartialMetric,
} from '@/lib/quote-analysis-navigation';
import { Button } from '@/components/ui/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { decimalInputValue, eur, hours, moneyInputValue } from '@/lib/format';
import type { DeleteTarget } from '../../types';
import { InlineQuoteInput } from './InlineQuoteInput';
import { QuoteTypeMenu } from './QuoteTypeMenu';
import { quoteKinds, type QuickKind } from './QuoteQuickAdd';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from '@/components/ui/alert-dialog';

export const quoteColumns =
  'grid grid-cols-[60px_minmax(260px,1fr)_90px_100px_120px_120px_72px] items-center gap-x-3 gap-y-1 px-2';

export function QuoteTableHeader() {
  return (
    <div
      role="row"
      className={`${quoteColumns} min-h-10 border-b bg-muted/50 text-xs font-medium text-muted-foreground`}
    >
      {[
        'Controlli e tipo',
        'Descrizione',
        'Tempo',
        'Spese (€)',
        'Consigliato (€)',
        'Prezzo scelto (€)',
        'Azioni',
      ].map((label, index) => (
        <div
          key={label}
          role="columnheader"
          className={
            index > 1 && index < 6
              ? 'pr-3 text-right'
              : index === 1
                ? 'px-3'
                : undefined
          }
        >
          <span className={index === 0 || index === 6 ? 'sr-only' : undefined}>
            {label}
          </span>
        </div>
      ))}
    </div>
  );
}

interface VariantControlProps {
  group: ChoiceStep;
  id: string;
  value: string;
  disabled: boolean;
  onValueChange: (value: string) => void;
}

export function QuoteVariantSelect({
  group,
  id,
  value,
  disabled,
  onValueChange,
}: VariantControlProps) {
  return (
    <div
      className="w-[45%] max-w-48 min-w-0 shrink-0"
      title={`Variante · ${group.name}`}
    >
      <label id={`${id}-label`} htmlFor={id} className="sr-only">
        Variante · {group.name}
      </label>
      <SelectField
        id={id}
        className="h-8 w-full min-w-0"
        disabled={disabled}
        value={value}
        onValueChange={onValueChange}
        options={[
          { value: '', label: 'Scegli variante', disabled: true },
          ...group.options.map((option) => ({
            value: option.id,
            label: option.name,
          })),
        ]}
      />
    </div>
  );
}

// An empty option still has a selectable row; generated values never live here.
export function QuoteVariantRow(props: VariantControlProps) {
  return (
    <div
      role="row"
      data-quote-variant-selector={props.group.id}
      className={`${quoteColumns} min-h-10 border-b bg-primary/5 py-1`}
    >
      <div
        role="cell"
        className="flex h-full items-center justify-end border-r-2 border-primary/40 pr-3"
      >
        <GitBranch className="size-3.5 text-muted-foreground" />
      </div>
      <div role="cell" className="flex min-w-0 items-center gap-2 pl-2">
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {props.group.name}
        </span>
        <QuoteVariantSelect {...props} />
      </div>
      <div role="cell" className="text-right text-sm text-muted-foreground" />
      <div role="cell" className="text-right text-sm text-muted-foreground" />
      <div role="cell" className="text-right text-sm text-muted-foreground" />
      <div role="cell" className="text-right text-sm text-muted-foreground" />
      <div role="cell" />
    </div>
  );
}

export interface QuoteItemActions {
  makeGeneric: (item: QuoteItem) => void;
  replaceWithTemplate: (item: QuoteItem) => void;
  changeType: (
    itemId: string,
    kind: QuoteSubItem['kind'],
    expectedSub?: QuoteSubItem,
    subId?: string,
  ) => Promise<boolean>;
  showMissing?: (metric: PartialMetric, itemId?: string) => void;
  clearMissing?: () => void;
  rename: (itemId: string, name: string) => boolean;
  updateChosenPrice: (itemId: string, value: string) => boolean;
  previewChosenPrice?: (itemId: string, value: string | undefined) => void;
  saveSimpleSub: (
    itemId: string,
    input: SimpleSubInput,
    subId?: string,
  ) => boolean;
  editSub: (itemId: string, subId?: string) => void;
  saveSub: (itemId: string, subId: string) => void;
  changeVariant: (itemId: string, group: ChoiceStep, optionId: string) => void;
  /** Reopens the configurator of a row's own template copy. */
  configure: (itemId: string) => void;
  addSub: (itemId: string, kind: 'time' | 'expense' | 'travel') => void;
  addCatalog: (itemId: string) => void;
  duplicate: (itemId: string) => void;
  changeKind: (itemId: string, kind: QuickKind | 'catalog') => void;
  requestDelete: (target: DeleteTarget) => void;
}

export type QuoteRowDragProps = ComponentProps<'div'> & {
  'data-quote-drag-row'?: boolean;
};

export function QuoteItemRow({
  item,
  emptyKind,
  rates,
  floorRates,
  doc,
  actions,
  missingTargets = [],
  dragProps,
  disabled = false,
  onInsertAfter,
  onInsertTemplateAfter,
  editor,
  expanded: controlledExpanded,
  onExpandedChange,
}: {
  item: QuoteItem;
  emptyKind?: QuickKind;
  rates?: Rates;
  /** The rates that only cover the real need. */
  floorRates?: Rates;
  doc: CashDocument;
  actions: QuoteItemActions;
  missingTargets?: MissingAnalysisTarget[];
  dragProps?: QuoteRowDragProps;
  disabled?: boolean;
  onInsertAfter?: () => void;
  onInsertTemplateAfter?: () => void;
  editor?: ReactNode;
  expanded?: boolean;
  onExpandedChange?: (open: boolean) => void;
}) {
  const [pendingKind, setPendingKind] = useState<QuickKind | 'catalog'>();
  const analysis = calculateItem(item, rates);
  const floor = floorRates
    ? calculateItem(item, floorRates).theoreticalValue
    : undefined;
  const displayName = item.name.trim() || 'Voce senza nome';
  const [localExpanded, setLocalExpanded] = useState(false);
  const expanded = controlledExpanded ?? localExpanded;
  const setExpanded = (open: boolean) => {
    setLocalExpanded(open);
    onExpandedChange?.(open);
  };
  const missingPrice = missingTargets.find(
    (target) => target.id === `chosen-${item.id}`,
  );
  const missingTechnical = missingTargets.find(
    (target) => target.id === `quote-technical-${item.id}`,
  );
  const revealTechnical = missingTargets.some(
    (target) => target.id !== `chosen-${item.id}`,
  );
  const choices = rowChoices(item);
  const simple = choices.length === 0 && item.subItems.length <= 1;
  const sub = simple ? item.subItems[0] : undefined;
  const missingInline = simple
    ? (missingTargets.find((target) => target.id === `quote-sub-${sub?.id}`) ??
      missingTechnical)
    : undefined;
  const kind =
    sub?.kind ??
    (!item.subItems.length && !choices.length ? emptyKind : undefined);
  const Icon =
    kind === 'time'
      ? ListChecks
      : kind === 'expense'
        ? ReceiptEuro
        : kind === 'travel'
          ? Route
          : item.subItems.length || choices.length
            ? ListTree
            : Text;
  const typeLabel =
    kind === 'time'
      ? 'Attività'
      : kind === 'expense'
        ? 'Spesa'
        : kind === 'travel'
          ? 'Trasferta'
          : item.subItems.length || choices.length
            ? 'Voce complessa'
            : 'Riga generica';
  const requestKindChange = (nextKind: QuickKind | 'catalog') => {
    if (disabled) return;
    if (item.subItems.length || choices.length) setPendingKind(nextKind);
    else actions.changeKind(item.id, nextKind);
  };
  const saveDuration = (value: string) => {
    const parsed = value.trim() ? parseDuration(value) : undefined;
    return (
      (!parsed || parsed.ok) &&
      actions.saveSimpleSub(
        item.id,
        {
          kind: 'time',
          description: sub?.description || item.name,
          minutes: parsed?.ok ? parsed.value : undefined,
        },
        sub?.id,
      )
    );
  };
  const hasChildren = !simple;
  const owners = subChoices(item);
  const answer = (group: ChoiceStep) =>
    selectedOptionIds(group, item.instance!.answers)[0] ?? '';
  const emptyGroups = choices.filter(
    (group) =>
      !item.subItems.some((entry) => owners(entry)?.choice.id === group.id),
  );
  return (
    <Collapsible
      open={(hasChildren && (expanded || revealTechnical)) || Boolean(editor)}
      onOpenChange={(open) => {
        setExpanded(open);
        if (!open) actions.clearMissing?.();
      }}
    >
      <div
        role="row"
        {...dragProps}
        id={
          simple
            ? sub
              ? `quote-sub-${sub.id}`
              : `quote-technical-${item.id}`
            : undefined
        }
        tabIndex={dragProps?.tabIndex ?? (simple ? -1 : undefined)}
        aria-describedby={
          [
            dragProps?.['aria-describedby'],
            missingInline ? `quote-missing-${item.id}` : undefined,
          ]
            .filter(Boolean)
            .join(' ') || undefined
        }
        data-quote-parent={hasChildren || undefined}
        className={`${quoteColumns} min-h-12 border-b py-1 outline-none ${dragProps?.className ?? ''} ${hasChildren ? 'bg-muted/40 hover:bg-muted/50' : 'hover:bg-muted/20'} ${missingInline ? 'ring-2 ring-inset ring-primary' : ''}`}
      >
        <div role="cell" className="flex items-center gap-1">
          <QuoteTypeMenu
            label={`riga ${displayName}`}
            typeLabel={typeLabel}
            sub={sub}
            complex={!simple}
            disabled={disabled}
            generic={
              !item.subItems.length &&
              !choices.length &&
              (!emptyKind || emptyKind === 'generic')
            }
            hasTemplates={doc.catalog.templates.length > 0}
            onGeneric={() => actions.makeGeneric(item)}
            onCatalog={() => requestKindChange('catalog')}
            hasCatalog={Boolean(
              doc.catalog.subItems.length || doc.catalog.templates.length,
            )}
            onComplexChange={(kind) => requestKindChange(kind)}
            onTemplate={() => actions.replaceWithTemplate(item)}
            onChange={(kind, expected) =>
              actions.changeType(item.id, kind, expected)
            }
          >
            <Icon className="size-4 text-muted-foreground" />
          </QuoteTypeMenu>
          {hasChildren ? (
            <CollapsibleTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Apri o chiudi ${displayName}`}
                  className="group"
                />
              }
            >
              <ChevronDown className="size-3 transition-transform group-data-panel-open:rotate-180" />
            </CollapsibleTrigger>
          ) : null}
        </div>
        <div
          role="cell"
          className={`min-w-0 ${hasChildren ? '[&_input]:font-medium' : ''}`}
        >
          <div className="flex min-w-0 items-center">
            <InlineQuoteInput
              id={`quote-name-${item.id}`}
              label={`Nome voce ${displayName}`}
              value={item.name}
              placeholder="Nome del lavoro"
              disabled={disabled}
              onCommit={(name) => actions.rename(item.id, name)}
            />
            {sub?.kind === 'travel' || (!sub && kind === 'travel') ? (
              <Button
                variant="ghost"
                size="icon-xs"
                disabled={disabled}
                aria-label={`Configura trasferta di ${displayName}`}
                title="Configura trasferta"
                onClick={() => actions.editSub(item.id, sub?.id)}
              >
                <Pencil />
              </Button>
            ) : null}
            {analysis.blockers.length ? (
              <Button
                variant="ghost"
                size="icon-xs"
                className="shrink-0 text-muted-foreground"
                aria-label={`Mostra dati mancanti di ${displayName}`}
                title={analysis.blockers.join(' ')}
                onClick={() => actions.showMissing?.('theoretical', item.id)}
              >
                <AlertCircle />
              </Button>
            ) : null}
          </div>
          {missingInline ? (
            <p
              id={`quote-missing-${item.id}`}
              className="px-3 pb-1 text-xs text-primary"
            >
              {missingInline.message}
            </p>
          ) : null}
        </div>
        <div role="cell" className="text-right text-sm tabular-nums">
          {simple && (!sub || sub.kind === 'time') ? (
            <InlineQuoteInput
              id={`quote-duration-${item.id}`}
              alignRight
              label={`Durata di ${displayName}`}
              value={
                sub?.kind === 'time' && sub.minutes !== undefined
                  ? hours(sub.minutes)
                  : ''
              }
              disabled={disabled}
              onCommit={saveDuration}
            />
          ) : analysis.minutes === undefined ? (
            ''
          ) : (
            <span className="px-3">{hours(analysis.minutes)}</span>
          )}
        </div>
        <div role="cell" className="text-right text-sm tabular-nums">
          {simple && (!sub || sub.kind === 'expense') ? (
            <InlineQuoteInput
              id={`quote-expense-${item.id}`}
              label={`Spese di ${displayName}`}
              value={sub?.kind === 'expense' ? moneyInputValue(sub.amount) : ''}
              decimal
              disabled={disabled}
              onCommit={(amount) =>
                actions.saveSimpleSub(
                  item.id,
                  {
                    kind: 'expense',
                    description: sub?.description || item.name,
                    amount,
                  },
                  sub?.id,
                )
              }
            />
          ) : analysis.expenses === undefined ? (
            ''
          ) : (
            <span className="px-3">{eur(analysis.expenses)}</span>
          )}
        </div>
        <div
          role="cell"
          aria-label="Prezzo consigliato"
          className="flex flex-wrap items-center justify-end gap-x-1 pr-3 text-right text-sm tabular-nums"
        >
          {analysis.theoreticalValue === undefined
            ? ''
            : eur(analysis.theoreticalValue)}
          {analysis.theoreticalPartial ? (
            <PartialBadge
              label={`Prezzo consigliato di ${displayName}`}
              onClick={() => actions.showMissing?.('theoretical', item.id)}
            />
          ) : null}
          {floor !== undefined ? (
            <span
              title="Prezzo minimo: sotto questo prezzo la voce non copre le spese reali"
              className={`basis-full text-xs ${item.chosenPrice !== undefined && d(item.chosenPrice).lt(floor) ? 'text-destructive' : 'text-muted-foreground'}`}
            >
              min {eur(floor)}
            </span>
          ) : null}
        </div>
        <div
          role="cell"
          className={missingPrice ? 'rounded ring-2 ring-primary' : undefined}
        >
          <InlineQuoteInput
            id={`chosen-${item.id}`}
            label={`Prezzo scelto di ${displayName}`}
            value={moneyInputValue(item.chosenPrice ?? '')}
            decimal
            disabled={disabled}
            describedBy={missingPrice ? `chosen-missing-${item.id}` : undefined}
            onPreview={(value) => {
              const input = decimalInputValue(value);
              const parsed = input.trim()
                ? parseDecimalInput(input, 2)
                : undefined;
              if (!parsed || parsed.ok)
                actions.previewChosenPrice?.(item.id, parsed?.value);
            }}
            onCommit={(value) =>
              actions.updateChosenPrice(item.id, decimalInputValue(value))
            }
          />
          {missingPrice ? (
            <p id={`chosen-missing-${item.id}`} className="sr-only">
              {missingPrice.message}
            </p>
          ) : null}
        </div>
        <div role="cell" className="flex items-center justify-end">
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  disabled={disabled}
                  aria-label={`Aggiungi sottoriga a ${displayName}`}
                  title="Aggiungi sottoriga"
                />
              }
            >
              <Plus />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {(
                [
                  ['time', 'Attività', ListChecks],
                  ['expense', 'Spesa', ReceiptEuro],
                  ['travel', 'Trasferta', Route],
                ] as const
              ).map(([kind, label, SubIcon]) => (
                <DropdownMenuItem
                  key={kind}
                  onClick={() => {
                    setExpanded(true);
                    actions.addSub(item.id, kind);
                  }}
                >
                  <SubIcon />
                  {label}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={!doc.catalog.subItems.length}
                onClick={() => {
                  setExpanded(true);
                  actions.addCatalog(item.id);
                }}
              >
                <BookOpen />
                Dal catalogo
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  disabled={disabled}
                  aria-label={`Azioni voce ${displayName}`}
                  title="Azioni della riga"
                />
              }
            >
              <MoreHorizontal />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-auto min-w-0">
              {sub ? (
                <DropdownMenuItem
                  className="size-8 justify-center p-0"
                  aria-label={`Salva nel catalogo ${displayName}`}
                  title="Salva nel catalogo"
                  disabled={!canReuseQuoteSubItem(sub)}
                  onClick={() => actions.saveSub(item.id, sub.id)}
                >
                  <BookOpen />
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem
                className="size-8 justify-center p-0"
                aria-label={`Inserisci dopo ${displayName}`}
                title="Inserisci nuova riga"
                onClick={onInsertAfter}
              >
                <Plus />
              </DropdownMenuItem>
              {onInsertTemplateAfter ? (
                <DropdownMenuItem
                  className="size-8 justify-center p-0"
                  aria-label={`Inserisci template dopo ${displayName}`}
                  title="Inserisci template dopo"
                  disabled={!doc.catalog.templates.length}
                  onClick={onInsertTemplateAfter}
                >
                  <BookOpen />
                </DropdownMenuItem>
              ) : null}
              {item.instance ? (
                <DropdownMenuItem
                  className="size-8 justify-center p-0"
                  aria-label={`Configura ${displayName}`}
                  title="Configura scelte, valori e trasferte"
                  onClick={() => actions.configure(item.id)}
                >
                  <SlidersHorizontal />
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="size-8 justify-center p-0"
                aria-label={`Duplica ${displayName}`}
                title="Duplica riga"
                disabled={disabled}
                onClick={() => actions.duplicate(item.id)}
              >
                <Copy />
              </DropdownMenuItem>
              <DropdownMenuItem
                variant="destructive"
                className="size-8 justify-center p-0"
                aria-label={`Elimina ${displayName}`}
                title="Elimina riga"
                onClick={() =>
                  actions.requestDelete({
                    kind: 'item',
                    id: item.id,
                    label: displayName,
                  })
                }
              >
                <Trash2 />
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <CollapsibleContent
        role="rowgroup"
        id={hasChildren ? `quote-technical-${item.id}` : undefined}
        tabIndex={-1}
        className={
          missingTechnical
            ? 'outline-none ring-2 ring-inset ring-primary'
            : 'outline-none'
        }
      >
        {hasChildren && missingTechnical ? (
          <div role="row">
            <div
              role="cell"
              aria-colspan={7}
              className="px-3 py-2 text-xs text-primary"
            >
              {missingTechnical.message}
            </div>
          </div>
        ) : null}
        {emptyGroups.map((group) => (
          <QuoteVariantRow
            key={group.id}
            group={group}
            id={`variant-${item.id}-${group.id}`}
            disabled={disabled}
            value={answer(group)}
            onValueChange={(value) =>
              actions.changeVariant(item.id, group, value)
            }
          />
        ))}
        {(hasChildren ? item.subItems : []).map((sub) => {
          const subName =
            sub.description.trim() ||
            (sub.kind === 'time'
              ? 'Attività senza descrizione'
              : sub.kind === 'expense'
                ? 'Spesa senza descrizione'
                : 'Trasferta');
          const group = owners(sub)?.choice;
          const firstFromGroup =
            group &&
            item.subItems.find((entry) => owners(entry)?.choice.id === group.id)
              ?.id === sub.id;
          const missing = missingTargets.find(
            (target) => target.id === `quote-sub-${sub.id}`,
          );
          return (
            <QuoteSubRow
              key={sub.id}
              item={item}
              sub={sub}
              rates={rates}
              disabled={disabled}
              missing={missing?.message}
              note={variantNote(item, sub)}
              variantControl={
                // This menu holds one answer: several are changed in Configura.
                group?.mode === 'single' && firstFromGroup ? (
                  <QuoteVariantSelect
                    group={group}
                    id={`variant-${item.id}-${group.id}`}
                    disabled={disabled}
                    value={answer(group)}
                    onValueChange={(value) =>
                      actions.changeVariant(item.id, group, value)
                    }
                  />
                ) : undefined
              }
              onSave={(input) => actions.saveSimpleSub(item.id, input, sub.id)}
              onChangeType={(kind, expected) =>
                actions.changeType(item.id, kind, expected, sub.id)
              }
              onClick={() => actions.editSub(item.id, sub.id)}
              action={
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        disabled={disabled}
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Azioni per ${subName}`}
                      />
                    }
                  >
                    <MoreHorizontal />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-auto min-w-0">
                    <DropdownMenuItem
                      className="size-8 justify-center p-0"
                      aria-label={`Modifica ${subName}`}
                      title="Modifica sottoriga"
                      onClick={() => actions.editSub(item.id, sub.id)}
                    >
                      <Pencil />
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      className="size-8 justify-center p-0"
                      aria-label={`Salva nel catalogo ${subName}`}
                      title="Salva nel catalogo"
                      disabled={!canReuseQuoteSubItem(sub)}
                      onClick={() => actions.saveSub(item.id, sub.id)}
                    >
                      <BookOpen />
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      className="size-8 justify-center p-0"
                      aria-label={`Elimina sottoriga ${subName}`}
                      title="Elimina sottoriga"
                      onClick={() =>
                        actions.requestDelete({
                          kind: 'sub',
                          id: `${item.id}:${sub.id}`,
                          label: subName,
                        })
                      }
                    >
                      <Trash2 />
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              }
            />
          );
        })}
        {editor}
        {hasChildren && !item.subItems.length && !editor ? (
          <div role="row">
            <div
              role="cell"
              aria-colspan={7}
              className="px-6 py-2 text-xs text-muted-foreground"
            >
              Nessuna sottoriga. Usa + per aggiungere attività e costi.
            </div>
          </div>
        ) : null}
      </CollapsibleContent>
      <AlertDialog
        open={Boolean(pendingKind)}
        onOpenChange={(open) => {
          if (!open) setPendingKind(undefined);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cambiare tipo di riga?</AlertDialogTitle>
            <AlertDialogDescription>
              Passando a{' '}
              {pendingKind === 'catalog'
                ? 'una voce del catalogo'
                : quoteKinds.find((entry) => entry.kind === pendingKind)?.label}
              , i dati tecnici, le sottorighe e le varianti di “{displayName}”
              saranno sostituiti.{' '}
              {pendingKind === 'catalog'
                ? 'La riga prenderà il nome della voce scelta; prezzo scelto e posizione resteranno invariati. La sostituzione avverrà solo dopo aver confermato la voce del catalogo.'
                : 'Nome, prezzo scelto e posizione resteranno invariati.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annulla</AlertDialogCancel>
            <AlertDialogAction
              disabled={disabled}
              onClick={() => {
                if (pendingKind) actions.changeKind(item.id, pendingKind);
                setPendingKind(undefined);
              }}
            >
              Cambia tipo
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Collapsible>
  );
}

function QuoteSubRow({
  item,
  sub,
  rates,
  note,
  missing,
  disabled,
  onSave,
  onChangeType,
  onClick,
  action,
  variantControl,
}: {
  item: QuoteItem;
  sub: QuoteSubItem;
  rates?: Rates;
  note?: string;
  missing?: string;
  disabled: boolean;
  onSave: (input: SimpleSubInput) => boolean;
  onChangeType: (
    kind: QuoteSubItem['kind'],
    expected?: QuoteSubItem,
  ) => Promise<boolean>;
  onClick: () => void;
  action: ReactNode;
  variantControl?: ReactNode;
}) {
  const analysis = calculateItem(
    { ...item, subItems: [sub], chosenPrice: undefined },
    rates,
  );
  const choice = subChoices(item)(sub)?.choice;
  const owner = choice?.id;
  const Icon =
    sub.kind === 'time'
      ? ListChecks
      : sub.kind === 'expense'
        ? ReceiptEuro
        : Route;
  return (
    <div
      role="row"
      id={`quote-sub-${sub.id}`}
      tabIndex={-1}
      data-quote-sub={sub.id}
      data-quote-variant={owner}
      data-quote-variant-selector={variantControl ? owner : undefined}
      aria-describedby={
        choice?.mode === 'single'
          ? `variant-${item.id}-${owner}-label`
          : undefined
      }
      className={`${quoteColumns} min-h-12 border-b bg-muted/10 py-1 outline-none hover:bg-muted/20 ${missing ? 'ring-2 ring-inset ring-primary' : ''}`}
    >
      <div
        role="cell"
        className={`flex h-full items-center justify-end pr-3 ${owner ? 'border-r-2 border-primary/40' : 'border-r border-border/60'}`}
      >
        {owner ? (
          <GitBranch className="mr-2 size-3.5 text-muted-foreground" />
        ) : null}
        <QuoteTypeMenu
          label={`sottoriga ${sub.description || 'senza descrizione'}`}
          typeLabel={
            sub.kind === 'time'
              ? 'Attività'
              : sub.kind === 'expense'
                ? 'Spesa'
                : 'Trasferta'
          }
          sub={sub}
          disabled={disabled}
          onChange={onChangeType}
        >
          <Icon className="size-3.5 text-muted-foreground" />
        </QuoteTypeMenu>
      </div>
      <div role="cell" className="min-w-0 pl-2" title={note}>
        <div className="flex min-w-0 items-center gap-2">
          {sub.kind === 'travel' ? (
            <Button
              disabled={disabled}
              variant="ghost"
              size="sm"
              className="h-auto w-full justify-start whitespace-normal text-left"
              onClick={onClick}
            >
              {sub.description || 'Configura trasferta'}
            </Button>
          ) : (
            <InlineQuoteInput
              id={`quote-sub-description-${sub.id}`}
              label={`Descrizione ${sub.description}`}
              placeholder="Descrizione sottoriga"
              value={sub.description}
              disabled={disabled}
              onCommit={(description) => onSave({ ...sub, description })}
            />
          )}
          {variantControl}
          {sub.manuallyModified ? (
            <span className="sr-only">Modificata manualmente</span>
          ) : null}
        </div>
        {missing ? (
          <p className="px-3 pb-1 text-xs text-primary">{missing}</p>
        ) : null}
      </div>
      <div role="cell" className="text-right text-sm tabular-nums">
        {sub.kind === 'time' ? (
          <InlineQuoteInput
            label={`Durata ${sub.description}`}
            value={sub.minutes === undefined ? '' : hours(sub.minutes)}
            alignRight
            disabled={disabled}
            onCommit={(value) => {
              const duration = value.trim() ? parseDuration(value) : undefined;
              return (
                (!duration || duration.ok) &&
                onSave({
                  ...sub,
                  minutes: duration?.ok ? duration.value : undefined,
                })
              );
            }}
          />
        ) : analysis.minutes === undefined ? (
          ''
        ) : (
          <span className="px-3">{hours(analysis.minutes)}</span>
        )}
      </div>
      <div role="cell" className="text-right text-sm tabular-nums">
        {sub.kind === 'expense' ? (
          <InlineQuoteInput
            label={`Importo ${sub.description}`}
            value={moneyInputValue(sub.amount)}
            decimal
            disabled={disabled}
            onCommit={(amount) => onSave({ ...sub, amount })}
          />
        ) : analysis.expenses === undefined ? (
          ''
        ) : (
          <span className="px-3">{eur(analysis.expenses)}</span>
        )}
      </div>
      <div
        role="cell"
        className="flex flex-wrap items-center justify-end gap-x-1 pr-3 text-right text-sm tabular-nums"
      >
        {analysis.theoreticalValue === undefined
          ? ''
          : eur(analysis.theoreticalValue)}
        {analysis.theoreticalPartial ? (
          <span
            className="ml-1 text-xs text-muted-foreground"
            title={analysis.blockers.join(' ')}
          >
            parziale
          </span>
        ) : null}
      </div>
      <div role="cell" className="text-right text-sm text-muted-foreground" />
      <div role="cell" className="flex justify-end">
        {action}
      </div>
    </div>
  );
}

const subChoices = (item: QuoteItem) => {
  const owners = item.instance
    ? leafChoices(item.instance.items)
    : new Map<string, { choice: ChoiceStep; optionId: string }>();
  return (sub: QuoteSubItem) =>
    sub.origin ? owners.get(sub.origin.stepId) : undefined;
};

function variantNote(item: QuoteItem, sub: QuoteSubItem): string | undefined {
  const owner = subChoices(item)(sub);
  if (!owner) return undefined;
  const option = owner.choice.options.find(
    (entry) => entry.id === owner.optionId,
  );
  const source = [owner.choice.name, option?.name].filter(Boolean).join(' · ');
  return `${source || 'Prodotta da variante'}${sub.manuallyModified ? ' · modificata manualmente' : ''}`;
}
