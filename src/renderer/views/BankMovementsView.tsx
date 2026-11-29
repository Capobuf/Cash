import { DataTable } from '@/components/ui/data-table';
import { useMemo, useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import {
  automaticCategoryIds,
  bankCategoryLabel,
  effectiveCategoryIds,
  filterBankExpenses,
  isBankExpenseExcluded,
} from '../../domain/bank-expenses';
import { bankAccountLabel } from '../../domain/bank-accounts';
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
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { SelectField } from '@/components/ui/selection-field';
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
  const [account, setAccount] = useState('all');
  const [direction, setDirection] = useState<'debit' | 'credit' | 'all'>(
    'debit',
  );
  const [onlyNew, setOnlyNew] = useState<Set<string>>();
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
        {
          ...(account !== 'all' ? { account } : {}),
          ...(direction !== 'all' ? { direction } : {}),
        },
      ).filter((expense) => !onlyNew || onlyNew.has(expense.id)),
    [
      doc.bankExpenses,
      doc.bankExpenseCategories,
      doc.bankExpenseRules,
      year,
      query,
      category,
      uncategorized,
      account,
      direction,
      onlyNew,
    ],
  );
  const accountNames = new Map(
    doc.bankAccounts.map((entry) => [entry.id, bankAccountLabel(entry)]),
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
      <Card>
        <CardContent className="flex flex-wrap items-end gap-4">
          <div className="min-w-52 flex-1 space-y-2">
            <label htmlFor="bank-search" className="text-sm font-medium">
              Cerca
            </label>
            <Input
              id="bank-search"
              type="search"
              placeholder="Cerca movimenti..."
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                clearSelection();
              }}
            />
          </div>
          <div className="space-y-2">
            <label htmlFor="bank-filter" className="text-sm font-medium">
              Filtro categoria
            </label>
            <BankCategoryCombobox
              id="bank-filter"
              categories={doc.bankExpenseCategories}
              specialOptions={[
                { value: 'all', label: 'Tutte' },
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
          <label className="flex h-8 items-center gap-2 text-sm">
            <Checkbox
              checked={uncategorized}
              onCheckedChange={(value) => {
                setUncategorized(value === true);
                clearSelection();
              }}
            />
            Solo non categorizzati
          </label>
          <div className="space-y-2">
            <label id="bank-account-filter" className="text-sm font-medium">
              Conto
            </label>
            <SelectField
              aria-labelledby="bank-account-filter"
              className="w-44"
              value={account}
              onValueChange={(value) => {
                setAccount(value);
                clearSelection();
              }}
              options={[
                { value: 'all', label: 'Tutti i conti' },
                ...doc.bankAccounts.map((entry) => ({
                  value: entry.id,
                  label: bankAccountLabel(entry),
                })),
                ...(doc.bankExpenses.some((expense) => !expense.accountId)
                  ? [{ value: 'none', label: 'Senza conto' }]
                  : []),
              ]}
            />
          </div>
          <div className="space-y-2">
            <label id="bank-direction-filter" className="text-sm font-medium">
              Tipo
            </label>
            <SelectField
              aria-labelledby="bank-direction-filter"
              className="w-32"
              value={direction}
              onValueChange={(value) => {
                setDirection(value as typeof direction);
                clearSelection();
              }}
              options={[
                { value: 'debit', label: 'Uscite' },
                { value: 'credit', label: 'Entrate' },
                { value: 'all', label: 'Tutti' },
              ]}
            />
          </div>
          <Button disabled={readOnly} onClick={() => setExpenseEditor({})}>
            <Plus />
            Nuova spesa
          </Button>
        </CardContent>
      </Card>
      {notice ? (
        <Alert role="status">
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}
      {summary?.status === 'cancelled' ? (
        <Alert role="status">
          <AlertTitle>
            Importazione annullata · {summary.accountName}
          </AlertTitle>
          <AlertDescription>
            Nessun movimento importato, periodi importati invariati.
          </AlertDescription>
        </Alert>
      ) : summary ? (
        <Alert
          role="status"
          variant={summary.status === 'saved' ? 'default' : 'destructive'}
        >
          <AlertTitle>
            {summary.status === 'saved'
              ? 'Importazione completata'
              : 'Importazione non salvata'}{' '}
            · {summary.accountName}
          </AlertTitle>
          <AlertDescription>
            {summary.status === 'unsaved' ? (
              <span className="block">
                I movimenti e il periodo sono tra le modifiche non salvate:
                risolvi l’errore di salvataggio prima di chiudere l’archivio.
              </span>
            ) : null}
            {summary.added} movimenti importati · {summary.present} già presenti
            {summary.linked
              ? ` · ${summary.linked} associati a movimenti già registrati`
              : ''}
            .
            {summary.unresolved ? (
              <span className="block">
                {summary.unresolved} righe da verificare non importate: le
                ritroverai al prossimo import dello stesso periodo.
              </span>
            ) : null}
            {Object.keys(summary.skipped).length ? (
              <span className="block">
                Non definitivi, non importati:{' '}
                {Object.entries(summary.skipped)
                  .map(([state, count]) => `${count} ${state}`)
                  .join(', ')}
                .
              </span>
            ) : null}
            <span className="block">
              {summary.covered
                ? `Periodo segnato come importato: ${dateIt(summary.covered.from)} – ${dateIt(summary.covered.to)}.`
                : 'Nessun periodo segnato come importato.'}
            </span>
            <span className="block">
              Il file viene importato per tutti gli anni. Qui sono visibili i
              movimenti del {year ?? 'periodo selezionato'}.
            </span>
            {summary.addedIds.length ? (
              <Button
                variant="outline"
                size="sm"
                className="mt-2"
                onClick={() => {
                  setOnlyNew(new Set(summary.addedIds));
                  setDirection('all');
                  clearSelection();
                }}
              >
                Mostra solo i nuovi movimenti
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}
      <Card>
        <CardContent>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold">
              Movimenti · {year ?? 'nessun anno disponibile'}
            </h2>
            <Badge variant="secondary">{rows.length} movimenti</Badge>
          </div>
          {onlyNew ? (
            <div className="mb-4 flex flex-wrap items-center gap-3 text-sm">
              <span>Solo i nuovi movimenti dell’ultimo import.</span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setOnlyNew(undefined);
                  clearSelection();
                }}
              >
                Mostra tutti
              </Button>
            </div>
          ) : null}
          <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border p-3">
            <span role="status" className="text-sm">
              {selectedRows.length} spese selezionate · {eur(selectedTotal)}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={readOnly || !selectedRows.length}
              onClick={() => setBulkCategories(selectedIds)}
            >
              Modifica categorie selezionate
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={readOnly || !selectedRows.length}
              onClick={() => setDeleting(selectedRows)}
            >
              <Trash2 />
              Elimina selezionate
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={!selectedRows.length}
              onClick={clearSelection}
            >
              Deseleziona
            </Button>
            <span className="text-xs text-muted-foreground">
              Seleziona tutte le spese visibili con la casella
              nell’intestazione. Cambiando filtri o anno la selezione si azzera.
            </span>
          </div>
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
            longTableThreshold={Infinity}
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
                cell: (expense) => expense.description,
              },
              {
                id: 'account',
                header: 'Conto',
                value: (expense) =>
                  (expense.accountId && accountNames.get(expense.accountId)) ??
                  '',
                className: 'whitespace-nowrap',
                cell: (expense) =>
                  (expense.accountId &&
                    accountNames.get(expense.accountId)) ?? (
                    <span className="text-muted-foreground">Senza conto</span>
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
                  <>
                    <div className="flex flex-wrap gap-1">
                      {expense.effective.map((id) => (
                        <Badge
                          key={id}
                          variant={
                            expense.categoryIds.includes(id)
                              ? 'secondary'
                              : 'outline'
                          }
                          className="whitespace-normal"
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
                        <span className="text-sm text-muted-foreground">
                          Senza categoria
                        </span>
                      ) : null}
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={readOnly}
                      aria-label={`Modifica categorie per ${expense.description} del ${dateIt(expense.date)}`}
                      onClick={() => setEditing(expense)}
                    >
                      Modifica categorie
                    </Button>
                  </>
                ),
              },
              {
                id: 'counts',
                header: 'Conteggi',
                value: (expense) =>
                  expense.excluded
                    ? 'Esclusa dai conteggi'
                    : 'Inclusa nei conteggi',
                className: 'min-w-44 whitespace-normal',
                cell: (expense) => (
                  <div className="space-y-2">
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
                      Ignora nei conteggi
                    </label>
                    <Badge variant={expense.excluded ? 'secondary' : 'outline'}>
                      {expense.excluded
                        ? 'Esclusa dai conteggi'
                        : 'Inclusa nei conteggi'}
                    </Badge>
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
                cell: (expense) => (
                  <div className="flex flex-wrap gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={readOnly}
                      aria-label={`Modifica spesa ${expense.description} del ${dateIt(expense.date)}`}
                      onClick={() => setExpenseEditor({ expense })}
                    >
                      <Pencil />
                      Modifica
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={readOnly}
                      aria-label={`Elimina spesa ${expense.description} del ${dateIt(expense.date)}`}
                      onClick={() => setDeleting([expense])}
                    >
                      <Trash2 />
                      Elimina
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={readOnly}
                      onClick={() => setRuleExpense(expense)}
                    >
                      Crea regola
                    </Button>
                  </div>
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
