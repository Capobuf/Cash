import { Amount } from '@/components/Amount';
import { DataTable } from '@/components/ui/data-table';
import { useId, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { Popover } from '@base-ui/react/popover';
import {
  ListFilter,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Tags,
  Trash2,
  WandSparkles,
  X,
} from 'lucide-react';
import { cn } from 'cn';
import {
  bankCategoryLabel,
  effectiveCategoryIds,
  filterBankExpenses,
  isBankDebit,
  isBankExpenseExcluded,
  matchingBankRules,
} from '../../domain/bank-expenses';
import { deleteBankExpenses } from '../../domain/bank-expense-editing';
import { d, money } from '../../domain/decimal';
import {
  nowIso,
  type BankExpense,
  type BankExpenseRule,
  type CashDocument,
} from '../../domain/model';
import type { AppState } from '../state';
import { BankCategoryCombobox } from '@/components/BankCategoryCombobox';
import { BankManualCategoriesDialog } from '@/components/BankManualCategoriesDialog';
import { BankRuleDialog } from '@/components/BankRuleDialog';
import { BankExpenseDialog } from '@/components/BankExpenseDialog';
import { BankAccountsImportCard } from '@/components/BankAccounts';
import { BankBulkCategoriesDialog } from '@/components/BankBulkCategoriesDialog';
import { toast } from '@/components/ui/toast';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogCancel,
  AlertDialogAction,
} from '@/components/ui/alert-dialog';
import { Badge, badgeVariants } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/input-group';
import { Checkbox } from '@/components/ui/checkbox';
import { SelectField } from '@/components/ui/selection-field';
import { useHistoryState } from '@/hooks/use-history-state';
import { dateIt, eur } from '@/lib/format';
import { bankBrands } from '@/lib/bank-brands';

type BankMovementsProps = {
  doc: CashDocument;
  appState: AppState;
  year: number | undefined;
};

export function BankMovementsView(props: BankMovementsProps) {
  return (
    <BankMovementsContent
      key={`${props.doc.documentId}:${props.appState.session?.path}:${props.year}`}
      {...props}
    />
  );
}

type Direction = 'debit' | 'credit' | 'all';

function BankMovementsContent({ doc, appState, year }: BankMovementsProps) {
  const [query, setQuery] = useState('');
  // Set by Veicoli e trasferte; an id of another archive is ignored.
  const [openedOn] = useHistoryState<unknown>('movementsCategory', undefined);
  /** 'all', 'none' (Senza categoria) or a category id. */
  const [category, setCategory] = useState(() =>
    doc.bankExpenseCategories.some((item) => item.id === openedOn)
      ? (openedOn as string)
      : 'all',
  );
  const [account, setAccount] = useState('all');
  const [direction, setDirection] = useState<Direction>('debit');
  const [editing, setEditing] = useState<BankExpense>();
  const [ruleEditor, setRuleEditor] = useState<{
    rule?: BankExpenseRule;
    description: string;
  }>();
  const [expenseEditor, setExpenseEditor] = useState<{
    expense?: BankExpense;
  }>();
  const [selected, setSelected] = useState<string[]>([]);
  const [bulkCategories, setBulkCategories] = useState<string[]>();
  const [deleting, setDeleting] = useState<BankExpense[]>();
  const readOnly =
    appState.session?.readOnly || appState.status === 'Conflitto esterno';
  const rows = useMemo(
    () =>
      filterBankExpenses(
        doc.bankExpenses,
        doc.bankExpenseCategories,
        year,
        query,
        category,
        false,
        doc.bankExpenseRules,
        {
          ...(account !== 'all' ? { account } : {}),
          ...(direction !== 'all' ? { direction } : {}),
        },
      ),
    [
      doc.bankExpenses,
      doc.bankExpenseCategories,
      doc.bankExpenseRules,
      year,
      query,
      category,
      account,
      direction,
    ],
  );
  const accounts = new Map(doc.bankAccounts.map((entry) => [entry.id, entry]));
  const accountOptions = [
    { value: 'all', label: 'Tutti i conti' },
    ...doc.bankAccounts.map((entry) => ({
      value: entry.id,
      label: entry.bank,
    })),
    ...(doc.bankExpenses.some((expense) => !expense.accountId)
      ? [{ value: 'none', label: 'Senza conto' }]
      : []),
  ];
  const selectedSet = new Set(selected);
  const selectedRows = rows.filter((row) => selectedSet.has(row.id));
  const selectedIds = selectedRows.map((row) => row.id);
  const selectedTotal = money(
    selectedRows.reduce((sum, row) => sum.plus(row.amount), d(0)),
  );
  const clearSelection = () => setSelected([]);
  // The account cards slide to and from the centre, as the intro logo does in Layout.
  const changeAccount = (update: () => void) =>
    document.startViewTransition(() => flushSync(update));
  const pickAccount = (value: string) =>
    changeAccount(() => {
      setAccount(value);
      clearSelection();
    });
  const chips = [
    ...(account === 'all'
      ? []
      : [
          {
            label: `Conto: ${accountOptions.find((option) => option.value === account)?.label ?? ''}`,
            clear: () => pickAccount('all'),
          },
        ]),
    ...(category === 'all'
      ? []
      : [
          {
            label:
              category === 'none'
                ? 'Senza categoria'
                : `Categoria: ${bankCategoryLabel(doc.bankExpenseCategories, category)}`,
            clear: () => setCategory('all'),
          },
        ]),
  ];
  return (
    <div className="space-y-6">
      <BankAccountsImportCard
        doc={doc}
        appState={appState}
        readOnly={readOnly}
        selectedAccount={account}
        onSelectAccount={pickAccount}
      />
      <Card>
        <CardHeader>
          <CardTitle>Movimenti · {year ?? 'nessun anno disponibile'}</CardTitle>
          <CardAction>
            <Button disabled={readOnly} onClick={() => setExpenseEditor({})}>
              <Plus />
              Nuova spesa
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <ToggleGroup
              aria-label="Tipo di movimento"
              size="sm"
              spacing={0.5}
              // Segmented like TabsList: muted track, pressed item raised.
              className="rounded-lg bg-muted p-0.5 [&>*]:text-muted-foreground [&>*]:hover:bg-transparent [&>*]:aria-pressed:bg-background [&>*]:aria-pressed:text-foreground [&>*]:aria-pressed:shadow-sm dark:[&>*]:aria-pressed:bg-input/30"
              value={[direction]}
              onValueChange={([next]) => {
                // A segmented control always keeps one choice.
                if (!next) return;
                setDirection(next as Direction);
                clearSelection();
              }}
            >
              <ToggleGroupItem value="debit">Uscite</ToggleGroupItem>
              <ToggleGroupItem value="credit">Entrate</ToggleGroupItem>
              <ToggleGroupItem value="all">Tutti</ToggleGroupItem>
            </ToggleGroup>
            <InputGroup className="min-w-52 flex-1 sm:max-w-sm">
              <InputGroupAddon>
                <Search />
              </InputGroupAddon>
              <InputGroupInput
                type="search"
                placeholder="Cerca movimenti..."
                aria-label="Cerca movimenti"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  clearSelection();
                }}
              />
            </InputGroup>
            <Popover.Root>
              <Popover.Trigger
                render={<Button variant="outline" />}
                aria-label={
                  chips.length
                    ? `Filtri, ${chips.length} ${chips.length === 1 ? 'attivo' : 'attivi'}`
                    : 'Filtri'
                }
              >
                <ListFilter />
                Filtri
                {chips.length ? (
                  <Badge className="h-4 min-w-4 px-1 tabular-nums">
                    {chips.length}
                  </Badge>
                ) : null}
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Positioner
                  align="start"
                  sideOffset={6}
                  className="z-50"
                >
                  <Popover.Popup className="w-80 max-w-[calc(100vw-2rem)] space-y-3 rounded-lg bg-popover p-3 text-popover-foreground shadow-md ring-1 ring-foreground/10">
                    <Popover.Title className="text-sm font-medium">
                      Filtri
                    </Popover.Title>
                    <div className="space-y-1.5">
                      <span
                        id="bank-account-filter"
                        className="text-xs font-medium text-muted-foreground"
                      >
                        Conto
                      </span>
                      <SelectField
                        aria-labelledby="bank-account-filter"
                        className="w-full"
                        value={account}
                        onValueChange={pickAccount}
                        options={accountOptions}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label
                        htmlFor="bank-filter"
                        className="text-xs font-medium text-muted-foreground"
                      >
                        Categoria
                      </label>
                      <BankCategoryCombobox
                        id="bank-filter"
                        categories={doc.bankExpenseCategories}
                        specialOptions={[
                          { value: 'all', label: 'Tutte le categorie' },
                          { value: 'none', label: 'Senza categoria' },
                        ]}
                        value={category}
                        onChange={(value) => {
                          setCategory(value);
                          clearSelection();
                        }}
                      />
                    </div>
                  </Popover.Popup>
                </Popover.Positioner>
              </Popover.Portal>
            </Popover.Root>
          </div>
          {chips.length || query ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {chips.map((chip) => (
                <Badge
                  key={chip.label}
                  variant="secondary"
                  className="h-6 max-w-full gap-1 pr-0.5"
                >
                  <span className="truncate">{chip.label}</span>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    className="size-5 rounded-full"
                    aria-label={`Rimuovi filtro ${chip.label}`}
                    onClick={() => {
                      chip.clear();
                      clearSelection();
                    }}
                  >
                    <X />
                  </Button>
                </Badge>
              ))}
              <Button
                variant="ghost"
                size="xs"
                onClick={() => {
                  const reset = () => {
                    setQuery('');
                    setAccount('all');
                    setCategory('all');
                    clearSelection();
                  };
                  if (account === 'all') reset();
                  else changeAccount(reset);
                }}
              >
                Azzera filtri
              </Button>
            </div>
          ) : null}
          {selectedRows.length ? (
            <div className="sticky top-16 z-10 flex flex-wrap items-center gap-2 rounded-lg border border-primary/40 bg-card/95 p-2 pl-3 shadow-sm backdrop-blur">
              <span
                role="status"
                className="mr-auto text-sm font-medium tabular-nums"
              >
                {selectedRows.length}{' '}
                {selectedRows.length === 1
                  ? 'movimento selezionato'
                  : 'movimenti selezionati'}{' '}
                su {rows.length} filtrati ·{' '}
                <Amount>{eur(selectedTotal)}</Amount>
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={readOnly}
                onClick={() => setBulkCategories(selectedIds)}
              >
                <Tags />
                Modifica categorie
              </Button>
              <Button
                variant="destructive"
                size="sm"
                disabled={readOnly}
                onClick={() => setDeleting(selectedRows)}
              >
                <Trash2 />
                Elimina
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Deseleziona tutto"
                onClick={clearSelection}
              >
                <X />
              </Button>
            </div>
          ) : null}
          <DataTable
            preferencesKey="bank-movements"
            pageSize={50}
            data={rows.map((expense) => {
              const effective = effectiveCategoryIds(
                expense,
                doc.bankExpenseRules,
              );
              const rules = matchingBankRules(expense, doc.bankExpenseRules);
              const excluded = isBankExpenseExcluded(
                expense,
                doc.bankExpenseCategories,
                doc.bankExpenseRules,
              );
              return { ...expense, effective, rules, excluded };
            })}
            getRowKey={(expense) => expense.id}
            emptyMessage={
              doc.bankExpenses.length
                ? 'Nessun movimento corrisponde all’anno e ai filtri selezionati.'
                : 'Crea una spesa oppure importa un file XLSX o CSV della banca per iniziare.'
            }
            searchable={false}
            pageResetKey={JSON.stringify([query, category, account, direction])}
            isRowSelected={(expense) => selectedSet.has(expense.id)}
            getRowClassName={(expense) =>
              expense.excluded ? 'text-muted-foreground' : undefined
            }
            columns={[
              {
                id: 'selection',
                header: 'Selezione',
                value: () => undefined,
                sortable: false,
                configurable: false,
                headerContent: (
                  <>
                    <Checkbox
                      // The header selects every filtered row, not only this page.
                      aria-label={`Seleziona tutti i ${rows.length} movimenti filtrati, su tutte le pagine`}
                      title={`Seleziona tutti i ${rows.length} movimenti filtrati, su tutte le pagine`}
                      disabled={readOnly || !rows.length}
                      checked={
                        rows.length > 0 && selectedRows.length === rows.length
                      }
                      indeterminate={
                        selectedRows.length > 0 &&
                        selectedRows.length < rows.length
                      }
                      onCheckedChange={(checked) =>
                        setSelected(checked ? rows.map((row) => row.id) : [])
                      }
                    />
                  </>
                ),
                cell: (expense) => (
                  <Checkbox
                    aria-label={`Seleziona ${expense.description} del ${dateIt(expense.date)}`}
                    disabled={readOnly}
                    checked={selectedSet.has(expense.id)}
                    onCheckedChange={(checked) =>
                      setSelected((current) =>
                        checked
                          ? [...new Set([...current, expense.id])]
                          : current.filter((id) => id !== expense.id),
                      )
                    }
                  />
                ),
              },
              {
                id: 'date',
                header: 'Data',
                value: (expense) => `${expense.date} ${expense.time ?? ''}`,
                className:
                  'whitespace-nowrap text-muted-foreground tabular-nums',
                cell: (expense) => (
                  <>
                    {dateIt(expense.date)}
                    {expense.time ? (
                      <span className="ml-1.5 text-xs">{expense.time}</span>
                    ) : null}
                  </>
                ),
              },
              {
                id: 'description',
                header: 'Descrizione',
                value: (expense) => expense.description,
                className: 'min-w-52 max-w-md whitespace-normal break-words',
                cell: (expense) => (
                  <span
                    className="line-clamp-2 font-medium"
                    title={expense.description}
                  >
                    {expense.description}
                  </span>
                ),
              },
              {
                id: 'account',
                header: 'Conto',
                value: (expense) => {
                  const entry = accounts.get(expense.accountId ?? '');
                  return entry?.bank ?? '';
                },
                // Logos alone are narrower than the header.
                headClassName: 'min-w-24',
                className: 'whitespace-nowrap',
                cell: (expense) => {
                  const entry = accounts.get(expense.accountId ?? '');
                  if (!entry)
                    return (
                      <span className="text-muted-foreground">Senza conto</span>
                    );
                  const brand = bankBrands[entry.bank];
                  return (
                    <img
                      src={brand.logo}
                      alt={entry.bank}
                      title={entry.bank}
                      className={cn('w-auto', brand.rowLogo)}
                    />
                  );
                },
              },
              {
                id: 'amount',
                header: 'Importo',
                value: (expense) => Number(expense.amount),
                headClassName: 'min-w-28 text-right',
                className:
                  'text-right font-medium whitespace-nowrap tabular-nums',
                cell: (expense) =>
                  isBankDebit(expense) ? (
                    eur(expense.amount)
                  ) : (
                    <span className="text-accent dark:text-primary">
                      <Amount>{eur(expense.amount)}</Amount>
                    </span>
                  ),
              },
              {
                id: 'categories',
                header: 'Categorie',
                value: (expense) =>
                  expense.effective
                    .map((id) =>
                      bankCategoryLabel(doc.bankExpenseCategories, id),
                    )
                    .join(', '),
                className: 'min-w-52 max-w-xs whitespace-normal',
                cell: (expense) => (
                  <div className="flex items-center gap-1">
                    <div className="flex min-w-0 flex-1 flex-wrap gap-1">
                      {expense.effective.map((id) => (
                        <CategorySource
                          key={id}
                          label={bankCategoryLabel(
                            doc.bankExpenseCategories,
                            id,
                          )}
                          manual={expense.categoryIds.includes(id)}
                          rules={expense.rules.filter(
                            (rule) => rule.categoryId === id,
                          )}
                          onManual={() => setEditing(expense)}
                          onRule={(rule) =>
                            setRuleEditor({
                              rule,
                              description: expense.description,
                            })
                          }
                        />
                      ))}
                      {!expense.effective.length ? (
                        <span className="text-xs text-muted-foreground">
                          Senza categoria
                        </span>
                      ) : null}
                    </div>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      disabled={readOnly}
                      aria-label={`Modifica categorie per ${expense.description} del ${dateIt(expense.date)}`}
                      title="Modifica categorie"
                      onClick={() => setEditing(expense)}
                    >
                      <Pencil />
                    </Button>
                  </div>
                ),
              },
              {
                id: 'counts',
                header: 'Conteggi',
                value: (expense) =>
                  expense.excluded
                    ? 'Esclusa dai conteggi'
                    : 'Inclusa nei conteggi',
                className: 'whitespace-nowrap',
                cell: (expense) => (
                  <label className="flex items-center gap-2">
                    <Checkbox
                      aria-label={`Ignora nei conteggi ${expense.description} del ${dateIt(expense.date)}`}
                      checked={Boolean(expense.excludedFromCalculations)}
                      disabled={readOnly}
                      onCheckedChange={(checked) => {
                        appState.mutate((document) => {
                          const row = document.bankExpenses.find(
                            (item) => item.id === expense.id,
                          );
                          if (!row) return;
                          row.excludedFromCalculations = checked === true;
                          row.updatedAt = nowIso();
                        });
                      }}
                    />
                    {/* Included is the norm: only exclusions are labelled. */}
                    {expense.excludedFromCalculations ? (
                      <Badge variant="secondary">Esclusa</Badge>
                    ) : expense.excluded ? (
                      <Badge
                        variant="outline"
                        title="Esclusione derivata dalla categoria"
                      >
                        Esclusa da categoria
                      </Badge>
                    ) : null}
                  </label>
                ),
              },
              {
                id: 'actions',
                header: 'Azioni',
                value: () => undefined,
                sortable: false,
                configurable: false,
                className: 'w-10',
                cell: (expense) => (
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          disabled={readOnly}
                          aria-label={`Azioni per ${expense.description} del ${dateIt(expense.date)}`}
                        />
                      }
                    >
                      <MoreHorizontal />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        onClick={() => setExpenseEditor({ expense })}
                      >
                        <Pencil />
                        Modifica spesa
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => setEditing(expense)}>
                        <Tags />
                        Modifica categorie
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onClick={() =>
                          setRuleEditor({ description: expense.description })
                        }
                      >
                        <WandSparkles />
                        Crea regola
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        variant="destructive"
                        onClick={() => setDeleting([expense])}
                      >
                        <Trash2 />
                        Elimina
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                ),
              },
            ]}
          />
        </CardContent>
      </Card>
      {editing ? (
        <BankManualCategoriesDialog
          expense={editing}
          doc={doc}
          appState={appState}
          onClose={() => setEditing(undefined)}
        />
      ) : null}
      {ruleEditor ? (
        <BankRuleDialog
          doc={doc}
          appState={appState}
          rule={ruleEditor.rule}
          description={ruleEditor.description}
          onClose={() => setRuleEditor(undefined)}
        />
      ) : null}
      {expenseEditor ? (
        <BankExpenseDialog
          expense={expenseEditor.expense}
          doc={doc}
          appState={appState}
          year={year}
          onClose={() => setExpenseEditor(undefined)}
          onSaved={(expense) => {
            setExpenseEditor(undefined);
            clearSelection();
            toast.add({
              type: 'success',
              title: `Spesa salvata (${expense.date.slice(0, 4)})`,
              description:
                Number(expense.date.slice(0, 4)) !== year
                  ? 'Seleziona l’anno della spesa per visualizzarla.'
                  : 'Se non compare nella lista, controlla i filtri attivi.',
            });
          }}
        />
      ) : null}
      {bulkCategories ? (
        <BankBulkCategoriesDialog
          expenseIds={bulkCategories}
          doc={doc}
          appState={appState}
          onClose={() => setBulkCategories(undefined)}
          onSaved={() => {
            toast.add({
              type: 'success',
              title: `Categorie manuali aggiornate per ${bulkCategories.length} spese`,
            });
            setBulkCategories(undefined);
            clearSelection();
          }}
        />
      ) : null}
      <AlertDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => {
          if (!open) setDeleting(undefined);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {deleting?.length === 1
                ? 'Eliminare questa spesa?'
                : `Eliminare ${deleting?.length ?? 0} spese?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              Le spese saranno rimosse dall’archivio. Le categorie e le regole
              restano disponibili. Una successiva importazione dello stesso file
              può inserire nuovamente le spese eliminate.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="max-h-48 space-y-2 overflow-y-auto text-sm">
            {deleting?.map((expense) => (
              <p key={expense.id}>
                {dateIt(expense.date)} · {expense.description} ·{' '}
                <Amount>{eur(expense.amount)}</Amount>
              </p>
            ))}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Annulla</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={readOnly}
              onClick={() => {
                if (!deleting || readOnly) return;
                const saved = appState.mutate((document) =>
                  deleteBankExpenses(
                    document,
                    deleting.map((expense) => expense.id),
                  ),
                );
                if (saved) {
                  toast.add({
                    type: 'success',
                    title: `${deleting.length} ${deleting.length === 1 ? 'spesa eliminata' : 'spese eliminate'}`,
                  });
                  clearSelection();
                  setDeleting(undefined);
                }
              }}
            >
              Conferma eliminazione
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** A movement's category: shows in a tooltip who assigned it and opens it. */
function CategorySource({
  label,
  manual,
  rules,
  onManual,
  onRule,
}: {
  label: string;
  manual: boolean;
  /** The rules that assign this category to the movement. */
  rules: BankExpenseRule[];
  onManual(): void;
  onRule(rule: BankExpenseRule): void;
}) {
  const hintId = useId();
  const [single] = rules;
  const source = [
    manual ? 'a mano' : '',
    rules.length > 1
      ? `da ${rules.length} regole`
      : single
        ? `dalla regola «${single.matchText}»`
        : '',
  ]
    .filter(Boolean)
    .join(' e ');
  const hint = `Assegnata ${source}: ${
    rules.length > 1
      ? 'scegli quale modificare'
      : single
        ? 'modifica regola'
        : 'modifica categorie'
  }`;
  const button = (
    <button
      type="button"
      className={cn(
        badgeVariants({ variant: manual ? 'secondary' : 'outline' }),
        'h-auto min-h-5 whitespace-normal text-left hover:bg-muted',
      )}
      onClick={
        rules.length > 1
          ? undefined
          : () => (single ? onRule(single) : onManual())
      }
    />
  );
  const trigger = (
    <Tooltip>
      <TooltipTrigger
        aria-describedby={hintId}
        render={
          rules.length > 1 ? <DropdownMenuTrigger render={button} /> : button
        }
      >
        {label}
      </TooltipTrigger>
      <TooltipContent id={hintId} role="tooltip">
        {hint}
      </TooltipContent>
    </Tooltip>
  );
  if (rules.length < 2) return trigger;
  return (
    <DropdownMenu>
      {trigger}
      <DropdownMenuContent align="start">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Modifica regola</DropdownMenuLabel>
          {rules.map((rule) => (
            <DropdownMenuItem key={rule.id} onClick={() => onRule(rule)}>
              <WandSparkles />«{rule.matchText}»
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
