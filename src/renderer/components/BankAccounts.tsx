import { useState } from 'react';
import { Pencil, Plus, Trash2, Upload } from 'lucide-react';
import {
  bankAccountDeletionError,
  bankCoverageStatus,
  bankPeriodProblem,
  prepareBankAccount,
  type BankReviewChoice,
} from '../../domain/bank-accounts';
import { isBankDebit } from '../../domain/bank-expenses';
import { localDate } from '../../domain/calendar';
import { d, money } from '../../domain/decimal';
import {
  bankNames,
  type BankAccount,
  type BankName,
  type BankStatementRow,
  type CashDocument,
  type DateRange,
} from '../../domain/model';
import type { AppState, BankImportPreview } from '../state';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { SelectField } from '@/components/ui/selection-field';
import { Spinner } from '@/components/ui/spinner';
import { dateIt, eur } from '@/lib/format';

const periodIt = (range: DateRange) =>
  `${dateIt(range.from)} – ${dateIt(range.to)}`;
const skippedIt = (skipped: Record<string, number>) =>
  Object.entries(skipped)
    .map(([state, count]) => `${count} ${state}`)
    .join(', ');

// Movimenti: imported periods, holes, what to download next, and the import button.
export function BankAccountsImportCard({
  doc,
  appState,
  readOnly,
}: {
  doc: CashDocument;
  appState: AppState;
  readOnly: boolean;
}) {
  const importing = appState.bankExpenseImporting;
  const preview = appState.bankImportPreview;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Importa dai conti</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {!doc.bankAccounts.length ? (
          <p className="text-sm text-muted-foreground">
            Per importare i movimenti di Fineco (XLSX) o Revolut (CSV), crea
            prima un conto in Impostazioni → Conti bancari.
          </p>
        ) : (
          <ul className="divide-y">
            {doc.bankAccounts.map((account) => {
              const { ranges, gaps, downloadFrom } =
                bankCoverageStatus(account);
              const hasMovements = doc.bankExpenses.some(
                (expense) => expense.accountId === account.id,
              );
              return (
                <li
                  key={account.id}
                  className="flex flex-wrap items-center gap-4 py-3 first:pt-0 last:pb-0"
                >
                  <div className="min-w-60 flex-1 space-y-1 text-sm">
                    <p className="flex items-center gap-2 font-medium">
                      {account.name}
                      <Badge variant={account.bank ? 'secondary' : 'outline'}>
                        {account.bank ?? 'Banca da scegliere'}
                      </Badge>
                    </p>
                    <p className="text-muted-foreground">
                      {ranges.length
                        ? `Periodi importati: ${ranges.map(periodIt).join(', ')}.`
                        : hasMovements
                          ? 'Periodo importato non ancora noto: i movimenti già presenti non dicono quale periodo copriva il file. Al prossimo import, indica il periodo esportato.'
                          : 'Nessun periodo importato.'}
                    </p>
                    {gaps.length ? (
                      <p className="text-destructive">
                        Mancano: {gaps.map(periodIt).join(', ')}.
                      </p>
                    ) : null}
                    {downloadFrom ? (
                      <p>
                        Scarica il prossimo file dal{' '}
                        <strong>{dateIt(downloadFrom)}</strong> a oggi.
                      </p>
                    ) : null}
                    {account.lastImport ? (
                      <p className="text-muted-foreground">
                        Ultimo import riuscito:{' '}
                        {dateIt(localDate(new Date(account.lastImport.at)))}.
                      </p>
                    ) : null}
                    {account.lastImport?.pending ? (
                      <p className="text-muted-foreground">
                        L’ultimo file aveva {account.lastImport.pending}{' '}
                        movimenti non ancora definitivi: entrano quando la banca
                        li contabilizza. Se non compaiono, riscarica anche
                        qualche giorno precedente.
                      </p>
                    ) : null}
                    {!account.bank ? (
                      <p className="text-muted-foreground">
                        Scegli la banca in Impostazioni → Conti bancari.
                      </p>
                    ) : null}
                  </div>
                  <Button
                    disabled={readOnly || importing || !account.bank}
                    onClick={() => void appState.importBankExpenses(account.id)}
                  >
                    {importing ? <Spinner aria-hidden="true" /> : <Upload />}
                    {importing ? 'Importazione in corso…' : 'Importa file'}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        {doc.bankAccounts.length ? (
          <p className="text-xs text-muted-foreground">
            Puoi importare file sovrapposti o lo stesso file più volte: i
            movimenti già presenti vengono riconosciuti e restano come li hai
            classificati. Si importano solo i movimenti contabilizzati.
          </p>
        ) : null}
      </CardContent>
      {preview ? (
        <BankImportDialog
          key={`${preview.accountId}:${preview.statement.fileName}`}
          doc={doc}
          appState={appState}
          preview={preview}
        />
      ) : null}
    </Card>
  );
}

const rowIt = (
  row: Pick<BankStatementRow, 'date' | 'time' | 'description' | 'amount'>,
) =>
  `${dateIt(row.date)}${row.time ? ` ${row.time}` : ''} · ${row.description} · ${eur(row.amount)}`;
const choiceValue = (choice: BankReviewChoice) =>
  typeof choice === 'string' ? choice : `link:${choice.link}`;

// The single import summary: counts, the period to declare covered, and the rows to verify.
function BankImportDialog({
  doc,
  appState,
  preview,
}: {
  doc: CashDocument;
  appState: AppState;
  preview: BankImportPreview;
}) {
  const { statement, plan } = preview;
  const account = doc.bankAccounts.find(
    (entry) => entry.id === preview.accountId,
  );
  const [period, setPeriod] = useState<Partial<DateRange>>(
    statement.period ?? {},
  );
  const [complete, setComplete] = useState(Boolean(statement.period));
  const [choices, setChoices] = useState<BankReviewChoice[]>(() =>
    plan.review.map(() => 'skip'),
  );
  const problem = complete
    ? bankPeriodProblem(statement.rows, period, localDate())
    : undefined;
  const linked = new Set(
    choices.flatMap((choice) =>
      typeof choice === 'object' ? [choice.link] : [],
    ),
  );
  const pending = skippedIt(statement.skipped);
  const total = (rows: BankStatementRow[]) =>
    `${rows.length} · ${eur(money(rows.reduce((sum, row) => sum.plus(row.amount), d(0))))}`;
  const newDebits = plan.added.filter(isBankDebit);
  const newCredits = plan.added.filter((row) => !isBankDebit(row));
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) appState.cancelBankImport();
      }}
    >
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Importa in {account?.name}</DialogTitle>
          <DialogDescription>{statement.fileName}</DialogDescription>
        </DialogHeader>
        <div className="max-h-[60vh] space-y-4 overflow-y-auto text-sm">
          <ul className="space-y-1">
            <li>
              {statement.rows.length} movimenti contabilizzati nel file:{' '}
              <strong>{plan.added.length} nuovi</strong>, {plan.present} già
              presenti.
            </li>
            {plan.added.length ? (
              <li>
                Nuove uscite: {total(newDebits)} · nuove entrate:{' '}
                {total(newCredits)}.
              </li>
            ) : null}
            {plan.linked.length ? (
              <li>
                {plan.linked.length} riconosciuti tra i movimenti importati in
                passato: restano come sono, con categorie e descrizioni.
              </li>
            ) : null}
            {plan.review.length ? (
              <li>{plan.review.length} da verificare (sotto).</li>
            ) : null}
            {pending ? (
              <li>
                Non importati perché non definitivi: {pending}. Entreranno con
                un import successivo, quando la banca li avrà contabilizzati.
              </li>
            ) : null}
          </ul>
          <fieldset className="space-y-2">
            <legend className="font-medium">Periodo esportato</legend>
            <p className="text-muted-foreground">
              {statement.period
                ? statement.bank === 'Fineco'
                  ? 'Dichiarato nel file.'
                  : 'Proposto dal nome del file: controlla che sia il periodo che hai esportato.'
                : 'Il file non lo indica: inserisci le date che hai scelto nell’esportazione.'}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                aria-label="Dal"
                type="date"
                className="w-44"
                value={period.from ?? ''}
                onChange={(event) =>
                  setPeriod({
                    ...period,
                    from: event.target.value || undefined,
                  })
                }
              />
              <span>–</span>
              <Input
                aria-label="Al"
                type="date"
                className="w-44"
                value={period.to ?? ''}
                onChange={(event) =>
                  setPeriod({ ...period, to: event.target.value || undefined })
                }
              />
            </div>
            <label className="flex items-start gap-2">
              <Checkbox
                checked={complete}
                onCheckedChange={(checked) => setComplete(Boolean(checked))}
              />
              <span>
                È l’esportazione completa di questo periodo, senza filtri: Cash
                lo segnerà come importato.
              </span>
            </label>
            {problem ? <p className="text-destructive">{problem}</p> : null}
          </fieldset>
          {plan.review.length ? (
            <section className="space-y-3">
              <h3 className="font-medium">Da verificare</h3>
              <p className="text-muted-foreground">
                Queste righe somigliano a movimenti già registrati senza
                riferimento al file (importati prima o inseriti a mano). Scegli
                tu: Cash non li unisce né li duplica da solo.
              </p>
              {plan.review.map(({ row, candidateIds }, index) => (
                <div key={index} className="space-y-1">
                  <p>{rowIt(row)}</p>
                  <SelectField
                    aria-label={`Riga da verificare ${index + 1}`}
                    className="w-full"
                    value={choiceValue(choices[index]!)}
                    onValueChange={(value) =>
                      setChoices(
                        choices.map((choice, i) =>
                          i !== index
                            ? choice
                            : value === 'skip' || value === 'add'
                              ? value
                              : { link: value.slice(5) },
                        ),
                      )
                    }
                    options={[
                      {
                        value: 'skip',
                        label: 'Decidi più tardi: non importarla ora',
                      },
                      {
                        value: 'add',
                        label: 'È un movimento nuovo: importala',
                      },
                      ...candidateIds.flatMap((id) => {
                        const expense = doc.bankExpenses.find(
                          (item) => item.id === id,
                        );
                        return expense
                          ? [
                              {
                                value: `link:${id}`,
                                label: `È già registrato: ${rowIt(expense)}${expense.accountId ? '' : ' (senza conto)'}`,
                                disabled:
                                  linked.has(id) &&
                                  choiceValue(choices[index]!) !== `link:${id}`,
                              },
                            ]
                          : [];
                      }),
                    ]}
                  />
                </div>
              ))}
            </section>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => appState.cancelBankImport()}>
            Annulla
          </Button>
          <Button
            disabled={Boolean(problem)}
            onClick={() =>
              void appState.confirmBankImport(
                choices,
                complete ? (period as DateRange) : undefined,
              )
            }
          >
            Importa
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// Impostazioni → Conti bancari: create, edit and delete accounts.
export function BankAccountsSettings({
  doc,
  appState,
}: {
  doc: CashDocument;
  appState: AppState;
}) {
  const [editing, setEditing] = useState<{ account?: BankAccount }>();
  const [deleting, setDeleting] = useState<BankAccount>();
  const readOnly =
    appState.session?.readOnly || appState.status === 'Conflitto esterno';
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-4">
        <CardTitle>Conti bancari</CardTitle>
        <Button
          variant="outline"
          disabled={readOnly}
          onClick={() => setEditing({})}
        >
          <Plus />
          Nuovo conto
        </Button>
      </CardHeader>
      <CardContent>
        {!doc.bankAccounts.length ? (
          <p className="text-sm text-muted-foreground">
            Crea un conto per ogni banca da cui importi i movimenti: Fineco
            (file XLSX) o Revolut (file CSV). L’import si fa da Spese →
            Movimenti.
          </p>
        ) : (
          <ul className="divide-y">
            {doc.bankAccounts.map((account) => {
              const used = doc.bankExpenses.filter(
                (expense) => expense.accountId === account.id,
              ).length;
              return (
                <li
                  key={account.id}
                  className="flex items-center gap-4 py-3 first:pt-0 last:pb-0"
                >
                  <span className="min-w-0 flex-1 text-sm">
                    <span className="flex items-center gap-2 font-medium">
                      {account.name}
                      <Badge variant={account.bank ? 'secondary' : 'outline'}>
                        {account.bank ?? 'Banca da scegliere'}
                      </Badge>
                    </span>
                    <span className="block text-muted-foreground">
                      {used} movimenti importati
                    </span>
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Modifica ${account.name}`}
                    disabled={readOnly}
                    onClick={() => setEditing({ account })}
                  >
                    <Pencil />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Elimina ${account.name}`}
                    disabled={readOnly}
                    onClick={() => {
                      const problem = bankAccountDeletionError(doc, account.id);
                      if (problem)
                        appState.setError({
                          code: 'VALIDATION',
                          message: problem,
                        });
                      else setDeleting(account);
                    }}
                  >
                    <Trash2 />
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
      {editing ? (
        <BankAccountDialog
          doc={doc}
          appState={appState}
          account={editing.account}
          onClose={() => setEditing(undefined)}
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
              Eliminare il conto {deleting?.name}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Il conto non ha movimenti importati. Potrai crearlo di nuovo in
              qualsiasi momento.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annulla</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={readOnly}
              onClick={() => {
                if (!deleting || readOnly) return;
                appState.mutate((document) => {
                  document.bankAccounts = document.bankAccounts.filter(
                    (account) => account.id !== deleting.id,
                  );
                });
                setDeleting(undefined);
              }}
            >
              Elimina
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

// Mounted only while editing, so the draft resets for each dialog.
function BankAccountDialog({
  doc,
  appState,
  account,
  onClose,
}: {
  doc: CashDocument;
  appState: AppState;
  account?: BankAccount;
  onClose(): void;
}) {
  const [name, setName] = useState(account?.name ?? '');
  const [bank, setBank] = useState<BankName | undefined>(account?.bank);
  const prepared = prepareBankAccount(doc, name, bank, account?.id);
  const save = () => {
    if (!prepared.ok) return;
    const saved = appState.mutate((document) => {
      const index = document.bankAccounts.findIndex(
        (entry) => entry.id === prepared.value.id,
      );
      if (index >= 0) document.bankAccounts[index] = prepared.value;
      else document.bankAccounts.push(prepared.value);
    });
    if (saved) onClose();
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {account ? 'Modifica conto' : 'Nuovo conto'}
            </DialogTitle>
            <DialogDescription>
              La banca decide quale file importare: Fineco XLSX o Revolut CSV.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <label
                htmlFor="bank-account-name"
                className="text-sm font-medium"
              >
                Nome del conto
              </label>
              <Input
                id="bank-account-name"
                autoFocus
                required
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <label id="bank-account-bank" className="text-sm font-medium">
                Banca
              </label>
              <SelectField
                aria-labelledby="bank-account-bank"
                className="w-full"
                value={bank ?? ''}
                onValueChange={(value) =>
                  setBank(bankNames.find((name) => name === value))
                }
                options={[
                  { value: '', label: 'Scegli…', disabled: true },
                  ...bankNames.map((name) => ({ value: name, label: name })),
                ]}
              />
            </div>
            {!prepared.ok && name.trim() ? (
              <p className="text-sm text-destructive">
                {prepared.error.message}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Annulla
            </Button>
            <Button type="submit" disabled={!prepared.ok}>
              {account ? 'Salva' : 'Crea conto'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
