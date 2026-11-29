import { DataTable } from '@/components/ui/data-table';
import { useMemo, useState } from 'react';
import {
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Tags,
  Trash2,
  WandSparkles,
  X,
} from 'lucide-react';
import {
  automaticCategoryIds,
  bankCategoryLabel,
  effectiveCategoryIds,
  filterBankExpenses,
  isBankExpenseExcluded,
} from '../../domain/bank-expenses';
import { deleteBankExpenses } from '../../domain/bank-expense-editing';
import { d, money } from '../../domain/decimal';
import {
  nowIso,
  type BankExpense,
  type CashDocument,
} from '../../domain/model';
import type { AppState } from '../state';
import { BankCategoryCombobox } from '@/components/BankCategoryCombobox';
import { BankManualCategoriesDialog } from '@/components/BankManualCategoriesDialog';
import { BankRuleDialog } from '@/components/BankRuleDialog';
import { BankExpenseDialog } from '@/components/BankExpenseDialog';
import { BankAccountsImportCard } from '@/components/BankAccounts';
import { BankBulkCategoriesDialog } from '@/components/BankBulkCategoriesDialog';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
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
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/input-group';
import { Checkbox } from '@/components/ui/checkbox';
import { dateIt, eur } from '@/lib/format';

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

function BankMovementsContent({ doc, appState, year }: BankMovementsProps) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [uncategorized, setUncategorized] = useState(false);
  const [editing, setEditing] = useState<BankExpense>();
  const [ruleExpense, setRuleExpense] = useState<BankExpense>();
  const [expenseEditor, setExpenseEditor] = useState<{
    expense?: BankExpense;
  }>();
  const [selected, setSelected] = useState<string[]>([]);
  const [bulkCategories, setBulkCategories] = useState<string[]>();
  const [deleting, setDeleting] = useState<BankExpense[]>();
  const [notice, setNotice] = useState<string>();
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
        uncategorized,
        doc.bankExpenseRules,
      ),
    [
      doc.bankExpenses,
      doc.bankExpenseCategories,
      doc.bankExpenseRules,
      year,
      query,
      category,
      uncategorized,
    ],
  );
  const summary = appState.bankExpenseImportSummary;
  const selectedSet = new Set(selected);
  const selectedRows = rows.filter((row) => selectedSet.has(row.id));
  const selectedIds = selectedRows.map((row) => row.id);
  const selectedTotal = money(
    selectedRows.reduce((sum, row) => sum.plus(row.amount), d(0)),
  );
  const clearSelection = () => setSelected([]);
  return (
    <div className="space-y-5">
      <BankAccountsImportCard
        doc={doc}
        appState={appState}
        readOnly={readOnly}
      />
      {notice ? (
        <Alert role="status">
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}
      {summary ? (
        <Alert role="status">
          <AlertTitle>
            Importazione completata · {summary.accountName}
          </AlertTitle>
          <AlertDescription>
            {summary.imported} movimenti importati · {summary.duplicates}{' '}
            duplicati già presenti · {summary.ignoredIncome} entrate ignorate.
            {summary.skippedPending ? (
              <span className="block">
                {summary.skippedPending} movimenti in attesa non importati:
                entreranno con un import successivo, quando la banca li avrà
                contabilizzati.
              </span>
            ) : null}
            {summary.repeatedInFile ? (
              <span className="block">
                {summary.repeatedInFile} righe identiche nel file (stessa data,
                descrizione e importo) sono state unite: se erano spese
                distinte, aggiungile a mano.
              </span>
            ) : null}
            <span className="block">
              Il file viene importato per tutti gli anni. Qui sono visibili i
              movimenti del {year ?? 'periodo selezionato'}.
            </span>
          </AlertDescription>
        </Alert>
      ) : null}
      <Card>
        <CardHeader>
          <CardTitle>Movimenti · {year ?? 'nessun anno disponibile'}</CardTitle>
          <CardDescription>{rows.length} movimenti</CardDescription>
          <CardAction>
            <Button disabled={readOnly} onClick={() => setExpenseEditor({})}>
              <Plus />
              Nuova spesa
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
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
            <label htmlFor="bank-filter" className="sr-only">
              Filtro categoria
            </label>
            <div className="w-64">
              <BankCategoryCombobox
                id="bank-filter"
                categories={doc.bankExpenseCategories}
                specialOptions={[
                  { value: 'all', label: 'Tutte le categorie' },
                  { value: 'none', label: 'Senza categoria' },
                ]}
                value={uncategorized ? 'none' : category}
                onChange={(value) => {
                  setCategory(value);
                  clearSelection();
                }}
                disabled={uncategorized}
              />
            </div>
            <label className="flex h-8 items-center gap-2 rounded-lg border px-2.5 text-sm">
              <Checkbox
                checked={uncategorized}
                onCheckedChange={(value) => {
                  setUncategorized(value === true);
                  clearSelection();
                }}
              />
              Solo non categorizzati
            </label>
          </div>
          {selectedRows.length ? (
            <div className="sticky top-18 z-10 flex flex-wrap items-center gap-2 rounded-lg border border-primary/40 bg-card/95 p-2 pl-3 shadow-sm backdrop-blur">
              <span
                role="status"
                className="mr-auto text-sm font-medium tabular-nums"
              >
                {selectedRows.length}{' '}
                {selectedRows.length === 1
                  ? 'spesa selezionata'
                  : 'spese selezionate'}{' '}
                · {eur(selectedTotal)}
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
            data={rows.map((expense) => {
              const effective = effectiveCategoryIds(
                expense,
                doc.bankExpenseRules,
              );
              const auto = automaticCategoryIds(expense, doc.bankExpenseRules);
              const excluded = isBankExpenseExcluded(
                expense,
                doc.bankExpenseCategories,
                doc.bankExpenseRules,
              );
              return { ...expense, effective, auto, excluded };
            })}
            getRowKey={(expense) => expense.id}
            emptyMessage={
              doc.bankExpenses.length
                ? 'Nessun movimento corrisponde all’anno e ai filtri selezionati.'
                : 'Crea una spesa oppure importa un file XLSX o CSV della banca per iniziare.'
            }
            searchable={false}
            isRowSelected={(expense) => selectedSet.has(expense.id)}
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
                      aria-label="Seleziona tutte le spese visibili"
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
                className: 'whitespace-nowrap',
                cell: (expense) =>
                  expense.time ? (
                    <>
                      {dateIt(expense.date)}{' '}
                      <span className="text-muted-foreground tabular-nums">
                        {expense.time}
                      </span>
                    </>
                  ) : (
                    dateIt(expense.date)
                  ),
              },
              {
                id: 'description',
                header: 'Descrizione',
                value: (expense) => expense.description,
                className: 'min-w-56 max-w-xl whitespace-normal break-words',
                cell: (expense) => (
                  <span className="line-clamp-2" title={expense.description}>
                    {expense.description}
                  </span>
                ),
              },
              {
                id: 'amount',
                header: 'Importo',
                value: (expense) => Number(expense.amount),
                headClassName: 'text-right',
                className: 'text-right tabular-nums',
                cell: (expense) => eur(expense.amount),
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
                className: 'min-w-56 whitespace-normal',
                cell: (expense) => (
                  <div className="flex items-start gap-1">
                    <div className="flex flex-1 flex-wrap gap-1">
                      {expense.effective.map((id) => (
                        <Badge
                          key={id}
                          variant={
                            expense.categoryIds.includes(id)
                              ? 'secondary'
                              : 'outline'
                          }
                          className="h-auto min-h-5 whitespace-normal"
                        >
                          {bankCategoryLabel(doc.bankExpenseCategories, id)}
                          <span className="text-muted-foreground">
                            {expense.auto.includes(id)
                              ? expense.categoryIds.includes(id)
                                ? 'Manuale · Auto'
                                : 'Auto'
                              : 'Manuale'}
                          </span>
                        </Badge>
                      ))}
                      {!expense.effective.length ? (
                        <Badge
                          variant="outline"
                          className="border-dashed text-muted-foreground"
                        >
                          Senza categoria
                        </Badge>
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
                className: 'min-w-36 whitespace-normal',
                cell: (expense) => (
                  <div className="space-y-1">
                    <label className="flex items-center gap-2 text-sm">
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
                      {expense.excluded ? (
                        <Badge variant="secondary">Esclusa dai conteggi</Badge>
                      ) : (
                        <span className="text-muted-foreground">Inclusa</span>
                      )}
                    </label>
                    {expense.excluded && !expense.excludedFromCalculations ? (
                      <p className="text-xs text-muted-foreground">
                        Esclusione derivata dalla categoria.
                      </p>
                    ) : null}
                  </div>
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
                      <DropdownMenuItem onClick={() => setRuleExpense(expense)}>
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
      {ruleExpense ? (
        <BankRuleDialog
          doc={doc}
          appState={appState}
          description={ruleExpense.description}
          onClose={() => setRuleExpense(undefined)}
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
            setNotice(
              `Spesa salvata (${expense.date.slice(0, 4)}). ${Number(expense.date.slice(0, 4)) !== year ? 'Seleziona l’anno della spesa per visualizzarla.' : 'Se non compare nella lista, controlla i filtri attivi.'}`,
            );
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
            setNotice(
              `Categorie manuali aggiornate per ${bulkCategories.length} spese.`,
            );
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
                {eur(expense.amount)}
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
                  setNotice(
                    `${deleting.length} ${deleting.length === 1 ? 'spesa eliminata' : 'spese eliminate'}.`,
                  );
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
