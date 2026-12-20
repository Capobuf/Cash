import { SearchableSelect } from '@/components/ui/selection-field';
import { useState } from 'react';
import { Car, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  bankCategoryDeletionBlocker,
  bankCategoryTree,
  filterBankCategoryTree,
} from '../../domain/bank-expenses';
import { prepareBankExpenseCategory } from '../../domain/bank-expense-editing';
import {
  type BankExpenseCategory,
  type BankExpenseRule,
  type CashDocument,
} from '../../domain/model';
import type { AppState } from '../state';
import { BankRuleDialog } from '@/components/BankRuleDialog';
import { BankRulesTable } from '@/components/BankRulesTable';
import { Alert, AlertDescription } from '@/components/ui/alert';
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
import { IconAction } from '@/components/IconAction';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { IconPicker, lucideIcon } from '@/components/IconPicker';

export function BankCategoriesView({
  doc,
  appState,
}: {
  doc: CashDocument;
  appState: AppState;
}) {
  const [editing, setEditing] = useState<{
    id?: string;
    parentId?: string;
    name: string;
    excludedFromCalculations?: boolean;
    business?: boolean;
    icon?: string;
  }>();
  const [deleting, setDeleting] = useState<BankExpenseCategory>();
  const [error, setError] = useState<string>();
  const [ruleEditor, setRuleEditor] = useState<{ rule?: BankExpenseRule }>();
  const [deletingRule, setDeletingRule] = useState<BankExpenseRule>();
  const [query, setQuery] = useState('');
  const readOnly =
    appState.session?.readOnly || appState.status === 'Conflitto esterno';
  const tree = filterBankCategoryTree(doc.bankExpenseCategories, query);
  const editingCategory = doc.bankExpenseCategories.find(
    (category) => category.id === editing?.id,
  );
  const hasChildren = Boolean(
    editing?.id &&
    doc.bankExpenseCategories.some(
      (category) => category.parentId === editing.id,
    ),
  );
  const systemCategory = editingCategory?.systemRole === 'vat_taxes';
  // Its name and level follow the vehicle: they change in Veicoli e trasferte.
  const vehicleOf = (id?: string) =>
    id ? doc.vehicles.find((vehicle) => vehicle.categoryId === id) : undefined;
  const editingVehicle = vehicleOf(editing?.id);
  const iconOf = (category: BankExpenseCategory) => {
    const Icon = vehicleOf(category.id) ? Car : lucideIcon(category.icon);
    return Icon ? (
      <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
    ) : null;
  };
  const excludedByParent = Boolean(
    editing?.parentId &&
    doc.bankExpenseCategories.find(
      (category) => category.id === editing.parentId,
    )?.excludedFromCalculations,
  );
  const businessByParent = Boolean(
    editing?.parentId &&
    doc.bankExpenseCategories.find(
      (category) => category.id === editing.parentId,
    )?.business,
  );
  const openEditor = (value: NonNullable<typeof editing>) => {
    setError(undefined);
    setEditing(value);
  };
  const save = () => {
    if (!editing || readOnly) return;
    const prepared = prepareBankExpenseCategory(
      doc.bankExpenseCategories,
      editing.name,
      editing.parentId,
      editing.id,
      Boolean(editing.excludedFromCalculations),
      Boolean(editing.business),
      editing.icon ?? null,
    );
    if (!prepared.ok) {
      setError(prepared.error.message);
      return;
    }
    if (
      !appState.mutate((document) => {
        if (editing.id) {
          const index = document.bankExpenseCategories.findIndex(
            (item) => item.id === editing.id,
          );
          if (index !== -1)
            document.bankExpenseCategories[index] = prepared.value;
        } else document.bankExpenseCategories.push(prepared.value);
      })
    ) {
      setError(
        appState.error?.message ??
          'La categoria non può essere salvata in questo momento.',
      );
      return;
    }
    setEditing(undefined);
  };
  const actions = (category: BankExpenseCategory) => {
    const blocker = bankCategoryDeletionBlocker(
      doc.bankExpenseCategories,
      doc.bankExpenses,
      category.id,
      doc.bankExpenseRules,
      doc.vehicles,
    );
    return (
      <div className="flex shrink-0 items-center">
        {!category.parentId && category.systemRole !== 'vat_taxes' ? (
          <IconAction
            label={`Nuova sottocategoria in ${category.name}`}
            icon={Plus}
            disabled={readOnly}
            onClick={() => openEditor({ parentId: category.id, name: '' })}
          />
        ) : null}
        <IconAction
          label={`Modifica ${category.name}`}
          icon={Pencil}
          disabled={readOnly}
          onClick={() => openEditor(category)}
        />
        <IconAction
          label={`Elimina ${category.name}`}
          icon={Trash2}
          destructive
          disabled={readOnly}
          disabledReason={blocker}
          onClick={() => setDeleting(category)}
        />
      </div>
    );
  };
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          Categorie e sottocategorie condivise tra tutti gli anni.
        </p>
        <Button disabled={readOnly} onClick={() => openEditor({ name: '' })}>
          <Plus />
          Nuova categoria
        </Button>
      </div>
      <Input
        type="search"
        aria-label="Cerca categorie"
        placeholder="Cerca categorie..."
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {!doc.bankExpenseCategories.length ? (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            Crea la prima categoria per organizzare le uscite dal conto.
          </CardContent>
        </Card>
      ) : null}
      {doc.bankExpenseCategories.length > 0 && !tree.length ? (
        <Card>
          <CardContent className="py-12 text-center">
            <p className="text-muted-foreground">
              Nessuna categoria corrisponde alla ricerca.
            </p>
            <Button
              className="mt-3"
              variant="outline"
              onClick={() => setQuery('')}
            >
              Azzera ricerca
            </Button>
          </CardContent>
        </Card>
      ) : null}
      <div className="gap-4 lg:columns-2 2xl:columns-3">
        {tree.map((category) => (
          <Card key={category.id} className="mb-4 gap-2 break-inside-avoid">
            <CardHeader className="flex items-start justify-between gap-2">
              <div className="min-w-0 space-y-1.5">
                <CardTitle className="flex items-center gap-2 leading-8">
                  {iconOf(category)}
                  {category.name}
                </CardTitle>
                <div className="flex flex-wrap gap-1.5">
                  <Badge variant="outline">
                    {category.children.length}{' '}
                    {category.children.length === 1
                      ? 'sottocategoria'
                      : 'sottocategorie'}
                  </Badge>
                  {category.systemRole ? (
                    <Badge variant="secondary">Sistema · Imposte P.IVA</Badge>
                  ) : null}
                  {category.excludedFromCalculations ? (
                    <Badge variant="secondary">Esclusa dai conteggi</Badge>
                  ) : null}
                  {category.business ? (
                    <Badge variant="secondary">Costo di lavoro</Badge>
                  ) : null}
                </div>
              </div>
              {actions(category)}
            </CardHeader>
            {category.children.length ? (
              <CardContent>
                <ul className="divide-y rounded-lg border">
                  {category.children.map((child) => (
                    <li
                      key={child.id}
                      className="flex items-center justify-between gap-2 py-1 pr-1 pl-3"
                    >
                      <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
                        {iconOf(child)}
                        <span className="truncate">{child.name}</span>
                        {child.excludedFromCalculations ? (
                          <Badge variant="secondary">
                            Esclusa dai conteggi
                          </Badge>
                        ) : category.excludedFromCalculations ? (
                          <Badge variant="outline">Esclusa dal padre</Badge>
                        ) : null}
                        {child.business && !category.business ? (
                          <Badge variant="secondary">Costo di lavoro</Badge>
                        ) : null}
                      </div>
                      {actions(child)}
                    </li>
                  ))}
                </ul>
              </CardContent>
            ) : null}
          </Card>
        ))}
      </div>
      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle>Regole automatiche</CardTitle>
          <Button disabled={readOnly} onClick={() => setRuleEditor({})}>
            <Plus />
            Nuova regola
          </Button>
        </CardHeader>
        <CardContent>
          <p className="mb-4 text-sm text-muted-foreground">
            Le regole sono additive e si applicano alle spese di tutti gli anni.
            Modificarle o eliminarle aggiorna subito le categorie automatiche;
            le assegnazioni manuali restano intatte.
          </p>
          <BankRulesTable
            key={`${doc.documentId}:${appState.session?.path}`}
            doc={doc}
            readOnly={Boolean(readOnly)}
            onEdit={(rule) => setRuleEditor({ rule })}
            onDelete={setDeletingRule}
          />
        </CardContent>
      </Card>
      {ruleEditor ? (
        <BankRuleDialog
          doc={doc}
          appState={appState}
          rule={ruleEditor.rule}
          onClose={() => setRuleEditor(undefined)}
        />
      ) : null}
      <AlertDialog
        open={Boolean(deletingRule)}
        onOpenChange={(open) => {
          if (!open) setDeletingRule(undefined);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Eliminare la regola «{deletingRule?.matchText}»?
            </AlertDialogTitle>
            <AlertDialogDescription>
              La regola smetterà di applicare la categoria a tutte le spese. Le
              categorie manuali resteranno intatte.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annulla</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={readOnly}
              onClick={() => {
                if (!deletingRule || readOnly) return;
                if (
                  !appState.mutate((document) => {
                    document.bankExpenseRules =
                      document.bankExpenseRules.filter(
                        (rule) => rule.id !== deletingRule.id,
                      );
                  })
                )
                  return;
                setDeletingRule(undefined);
              }}
            >
              Elimina regola
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <Dialog
        open={Boolean(editing)}
        onOpenChange={(open) => {
          if (!open) setEditing(undefined);
        }}
      >
        <DialogContent>
          <form
            className="contents"
            onSubmit={(event) => {
              event.preventDefault();
              save();
            }}
          >
            <DialogHeader>
              <DialogTitle>
                {editing?.id
                  ? 'Modifica categoria'
                  : editing?.parentId
                    ? 'Nuova sottocategoria'
                    : 'Nuova categoria'}
              </DialogTitle>
              <DialogDescription>
                Il nome deve essere univoco nello stesso livello. Scegli
                “Nessuna” per mantenere o riportare la categoria al livello
                principale.
              </DialogDescription>
            </DialogHeader>
            <label htmlFor="bank-category-name" className="text-sm font-medium">
              Nome
            </label>
            <Input
              id="bank-category-name"
              autoFocus
              required
              disabled={readOnly || Boolean(editingVehicle)}
              value={editing?.name ?? ''}
              onChange={(event) => {
                if (editing)
                  setEditing({ ...editing, name: event.target.value });
              }}
            />
            <div className="space-y-2">
              <label
                htmlFor="bank-category-parent"
                className="text-sm font-medium"
              >
                Categoria principale
              </label>
              <SearchableSelect
                id="bank-category-parent"
                className="w-full"
                value={editing?.parentId ?? ''}
                disabled={
                  readOnly ||
                  hasChildren ||
                  systemCategory ||
                  Boolean(editingVehicle)
                }
                aria-describedby="bank-category-parent-help"
                onValueChange={(value) => {
                  if (editing)
                    setEditing({
                      ...editing,
                      parentId: value || undefined,
                    });
                  setError(undefined);
                }}
                options={[
                  { value: '', label: 'Nessuna' },
                  ...bankCategoryTree(doc.bankExpenseCategories)
                    .filter(
                      (category) =>
                        category.id !== editing?.id &&
                        category.systemRole !== 'vat_taxes',
                    )
                    .map((category) => ({
                      value: category.id,
                      label: category.name,
                    })),
                ]}
              />
              <p
                id="bank-category-parent-help"
                className="text-xs text-muted-foreground"
              >
                {systemCategory
                  ? 'La categoria di sistema deve restare una categoria principale.'
                  : editingVehicle
                    ? `È la categoria del veicolo ${editingVehicle.name}: nome e livello si cambiano in Impostazioni → Veicoli e trasferte.`
                    : hasChildren
                      ? 'La categoria contiene sottocategorie: spostale prima di cambiare il padre.'
                      : 'Scegli una categoria principale per creare o spostare una sottocategoria.'}
              </p>
            </div>
            <div className="space-y-2">
              <label
                htmlFor="bank-category-icon"
                className="text-sm font-medium"
              >
                Icona
              </label>
              <IconPicker
                id="bank-category-icon"
                value={editingVehicle ? 'Car' : editing?.icon}
                disabled={readOnly || Boolean(editingVehicle)}
                onChange={(icon) => {
                  if (editing) setEditing({ ...editing, icon });
                }}
              />
              {editingVehicle ? (
                <p className="text-xs text-muted-foreground">
                  La categoria di un veicolo mostra sempre l’auto.
                </p>
              ) : null}
            </div>
            <div className="space-y-2">
              <label className="flex items-center gap-2 text-sm font-medium">
                <Checkbox
                  aria-label="Ignora nei conteggi"
                  aria-describedby="bank-category-exclusion-help"
                  checked={Boolean(editing?.excludedFromCalculations)}
                  disabled={readOnly}
                  onCheckedChange={(checked) => {
                    if (editing)
                      setEditing({
                        ...editing,
                        excludedFromCalculations: checked === true,
                      });
                  }}
                />
                Ignora nei conteggi
              </label>
              <p
                id="bank-category-exclusion-help"
                className="text-xs text-muted-foreground"
              >
                {editing?.parentId
                  ? 'Esclude dai conteggi le spese assegnate a questa sottocategoria.'
                  : 'Esclude dai conteggi le spese assegnate a questa categoria e alle sue sottocategorie.'}
              </p>
              {excludedByParent ? (
                <p className="text-sm text-muted-foreground">
                  Esclusione ereditata dalla categoria principale, anche se
                  questa opzione è disattivata.
                </p>
              ) : null}
            </div>
            {systemCategory ? null : (
              <div className="space-y-2">
                <label className="flex items-center gap-2 text-sm font-medium">
                  <Checkbox
                    aria-label="Costo di lavoro"
                    aria-describedby="bank-category-business-help"
                    checked={Boolean(editing?.business)}
                    disabled={readOnly}
                    onCheckedChange={(checked) => {
                      if (editing)
                        setEditing({ ...editing, business: checked === true });
                    }}
                  />
                  Costo di lavoro
                </label>
                <p
                  id="bank-category-business-help"
                  className="text-xs text-muted-foreground"
                >
                  Le uscite di questa categoria
                  {editing?.parentId ? '' : ' e delle sue sottocategorie'} sono
                  costi fissi dell’attività: la loro media entra nella tariffa
                  oraria dei profili annuali. Le categorie dei veicoli restano
                  fuori, perché i preventivi le addebitano a km.
                </p>
                {businessByParent ? (
                  <p className="text-sm text-muted-foreground">
                    Già costo di lavoro per la categoria principale, anche se
                    questa opzione è disattivata.
                  </p>
                ) : null}
              </div>
            )}
            {error ? (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditing(undefined)}
              >
                Annulla
              </Button>
              <Button type="submit" disabled={readOnly}>
                Salva
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <AlertDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => {
          if (!open) setDeleting(undefined);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Eliminare {deleting?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              La categoria verrà rimossa dall’archivio.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annulla</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={readOnly}
              onClick={() => {
                if (!deleting) return;
                const blocker = bankCategoryDeletionBlocker(
                  doc.bankExpenseCategories,
                  doc.bankExpenses,
                  deleting.id,
                  doc.bankExpenseRules,
                  doc.vehicles,
                );
                if (blocker) {
                  appState.setError({ code: 'VALIDATION', message: blocker });
                  return;
                }
                if (
                  !appState.mutate((document) => {
                    document.bankExpenseCategories =
                      document.bankExpenseCategories.filter(
                        (category) => category.id !== deleting.id,
                      );
                  })
                )
                  return;
                setDeleting(undefined);
              }}
            >
              Elimina
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
