import { useState } from 'react';
import {
  CalendarRange,
  CircleAlert,
  Landmark,
  Pencil,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  bankAccountDeletionError,
  bankCoverageStatus,
  bankPeriodProblem,
  bankAccountLabel,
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
import { IconAction } from '@/components/IconAction';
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
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field';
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
const fileFormat: Record<BankName, string> = {
  Fineco: 'File XLSX',
  Revolut: 'File CSV',
};
const importedIt = (count: number) =>
  `${count} ${count === 1 ? 'movimento importato' : 'movimenti importati'}`;

function BankIcon() {
  return (
    <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/15 text-primary">
      <Landmark className="size-4" aria-hidden="true" />
    </span>
  );
}

// Movimenti: one card per account with imported periods, holes, what to download next.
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
        {doc.bankAccounts.length ? (
          <CardDescription>
            Puoi importare file sovrapposti o lo stesso file più volte: i
            movimenti già presenti vengono riconosciuti e restano come li hai
            classificati. Si importano solo i movimenti contabilizzati.
          </CardDescription>
        ) : null}
      </CardHeader>
      <CardContent>
        {!doc.bankAccounts.length ? (
          <p className="text-sm text-muted-foreground">
            Per importare i movimenti di Fineco (XLSX) o Revolut (CSV), crea
            prima un conto in Impostazioni → Conti bancari.
          </p>
        ) : (
          <ul className="grid gap-3 md:grid-cols-2">
            {doc.bankAccounts.map((account) => {
              const { ranges, gaps, downloadFrom } =
                bankCoverageStatus(account);
              const imported = doc.bankExpenses.filter(
                (expense) => expense.accountId === account.id,
              ).length;
              return (
                <li
                  key={account.id}
                  className="flex min-w-0 flex-col gap-3 rounded-xl border bg-muted/20 p-4 text-sm"
                >
                  <div className="flex flex-wrap items-center gap-3">
                    <BankIcon />
                    <div className="min-w-40 flex-1">
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium">
                        <span className="truncate">
                          {bankAccountLabel(account)}
                        </span>
                        {account.bank ? null : (
                          <Badge variant="outline">Banca da scegliere</Badge>
                        )}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {account.bank
                          ? fileFormat[account.bank]
                          : 'Formato da scegliere'}{' '}
                        · {importedIt(imported)}
                      </p>
                    </div>
                    <Button
                      disabled={readOnly || importing || !account.bank}
                      onClick={() =>
                        void appState.importBankExpenses(account.id)
                      }
                    >
                      {importing ? <Spinner aria-hidden="true" /> : <Upload />}
                      {importing ? 'Importazione in corso…' : 'Importa file'}
                    </Button>
                  </div>
                  {gaps.length ? (
                    <div className="flex gap-2.5 rounded-lg border border-destructive/30 bg-destructive/10 p-3">
                      <CircleAlert
                        className="mt-0.5 size-4 shrink-0 text-destructive"
                        aria-hidden="true"
                      />
                      <p>Mancano: {gaps.map(periodIt).join(', ')}.</p>
                    </div>
                  ) : null}
                  {downloadFrom ? (
                    <div className="flex gap-2.5 rounded-lg border border-primary/30 bg-primary/10 p-3">
                      <CalendarRange
                        className="mt-0.5 size-4 shrink-0 text-primary"
                        aria-hidden="true"
                      />
                      <p>
                        Scarica il prossimo file dal{' '}
                        <strong>{dateIt(downloadFrom)}</strong> a oggi.
                      </p>
                    </div>
                  ) : null}
                  {!account.bank ? (
                    <p className="text-muted-foreground">
                      Scegli la banca in Impostazioni → Conti bancari.
                    </p>
                  ) : null}
                  <div className="mt-auto space-y-1 border-t pt-3">
                    <p className="text-xs text-muted-foreground">
                      Periodi importati
                    </p>
                    <p className={ranges.length ? '' : 'text-muted-foreground'}>
                      {ranges.length
                        ? ranges.map(periodIt).join(', ')
                        : imported
                          ? 'Non ancora noto: i movimenti già presenti non dicono quale periodo copriva il file. Al prossimo import, indica il periodo esportato.'
                          : 'Nessun periodo importato.'}
                    </p>
                    {account.lastImport ? (
                      <p className="text-xs text-muted-foreground">
                        Ultimo import riuscito:{' '}
                        {dateIt(localDate(new Date(account.lastImport.at)))}.
                        {account.lastImport.pending ? (
                          <span className="block">
                            L’ultimo file aveva {account.lastImport.pending}{' '}
                            movimenti non ancora definitivi: entrano quando la
                            banca li contabilizza. Se non compaiono, riscarica
                            anche qualche giorno precedente.
                          </span>
                        ) : null}
                      </p>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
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
          <DialogTitle>
            Importa in {account && bankAccountLabel(account)}
          </DialogTitle>
          <DialogDescription>{statement.fileName}</DialogDescription>
        </DialogHeader>
        <div className="max-h-[60vh] space-y-5 overflow-y-auto text-sm">
          <ul className="space-y-1 rounded-lg border bg-muted/20 p-3">
            <li>
              {statement.rows.length} movimenti contabilizzati nel file:{' '}
              <strong>{plan.added.length} nuovi</strong>, {plan.present} già
              presenti.
            </li>
            {plan.added.length ? (
              <li className="tabular-nums">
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
              <li className="text-muted-foreground">
                Non importati perché non definitivi: {pending}. Entreranno con
                un import successivo, quando la banca li avrà contabilizzati.
              </li>
            ) : null}
          </ul>
          <FieldSet className="gap-3">
            <FieldLegend variant="label">Periodo esportato</FieldLegend>
            <FieldDescription>
              {statement.period
                ? statement.bank === 'Fineco'
                  ? 'Dichiarato nel file.'
                  : 'Proposto dal nome del file: controlla che sia il periodo che hai esportato.'
                : 'Il file non lo indica: inserisci le date che hai scelto nell’esportazione.'}
            </FieldDescription>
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
              <span aria-hidden="true">–</span>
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
            <Field orientation="horizontal">
              <Checkbox
                id="bank-import-complete"
                checked={complete}
                onCheckedChange={(checked) => setComplete(Boolean(checked))}
              />
              <FieldLabel
                htmlFor="bank-import-complete"
                className="font-normal"
              >
                È l’esportazione completa di questo periodo, senza filtri: Cash
                lo segnerà come importato.
              </FieldLabel>
            </Field>
            {problem ? <FieldError>{problem}</FieldError> : null}
          </FieldSet>
          {plan.review.length ? (
            <FieldSet className="gap-3">
              <FieldLegend variant="label">Da verificare</FieldLegend>
              <FieldDescription>
                Queste righe somigliano a movimenti già registrati senza
                riferimento al file (importati prima o inseriti a mano). Scegli
                tu: Cash non li unisce né li duplica da solo.
              </FieldDescription>
              {plan.review.map(({ row, candidateIds }, index) => (
                <div
                  key={index}
                  className="space-y-2 rounded-lg border p-3 tabular-nums"
                >
                  <p className="font-medium">{rowIt(row)}</p>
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
            </FieldSet>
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
      <CardHeader>
        <CardTitle>Conti bancari</CardTitle>
        <CardDescription>
          Un conto per banca: Fineco importa file XLSX, Revolut file CSV.
          L’import si fa da Spese → Movimenti.
        </CardDescription>
        <CardAction>
          <Button
            variant="outline"
            disabled={
              readOnly ||
              bankNames.every((bank) =>
                doc.bankAccounts.some((account) => account.bank === bank),
              )
            }
            onClick={() => setEditing({})}
          >
            <Plus />
            Nuovo conto
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        {!doc.bankAccounts.length ? (
          <p className="text-sm text-muted-foreground">
            Crea un conto per ogni banca da cui importi i movimenti.
          </p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {doc.bankAccounts.map((account) => {
              const label = bankAccountLabel(account);
              const used = doc.bankExpenses.filter(
                (expense) => expense.accountId === account.id,
              ).length;
              return (
                <li
                  key={account.id}
                  className="flex items-center gap-3 py-2.5 pr-2 pl-3"
                >
                  <BankIcon />
                  <span className="min-w-0 flex-1 text-sm">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium">
                      <span className="truncate">{label}</span>
                      {account.bank ? null : (
                        <Badge variant="outline">Banca da scegliere</Badge>
                      )}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {account.bank ? `${fileFormat[account.bank]} · ` : ''}
                      {importedIt(used)}
                    </span>
                  </span>
                  <IconAction
                    label={`Modifica ${label}`}
                    icon={Pencil}
                    disabled={readOnly}
                    onClick={() => setEditing({ account })}
                  />
                  <IconAction
                    label={`Elimina ${label}`}
                    icon={Trash2}
                    destructive
                    disabled={readOnly}
                    disabledReason={bankAccountDeletionError(doc, account.id)}
                    onClick={() => setDeleting(account)}
                  />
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
              Eliminare il conto {deleting && bankAccountLabel(deleting)}?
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
  const [bank, setBank] = useState<BankName | undefined>(account?.bank);
  const prepared = prepareBankAccount(doc, bank, account?.id);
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
              Un conto per banca: Fineco importa file XLSX, Revolut file CSV.
            </DialogDescription>
          </DialogHeader>
          <Field data-invalid={!prepared.ok && bank ? true : undefined}>
            <FieldLabel id="bank-account-bank">Banca</FieldLabel>
            <SelectField
              aria-labelledby="bank-account-bank"
              className="w-full"
              value={bank ?? ''}
              onValueChange={(value) =>
                setBank(bankNames.find((name) => name === value))
              }
              options={[
                { value: '', label: 'Scegli…', disabled: true },
                ...bankNames.map((name) => ({
                  value: name,
                  label: name,
                  disabled: doc.bankAccounts.some(
                    (entry) => entry.id !== account?.id && entry.bank === name,
                  ),
                })),
              ]}
            />
            {!prepared.ok && bank ? (
              <FieldError>{prepared.error.message}</FieldError>
            ) : null}
          </Field>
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
