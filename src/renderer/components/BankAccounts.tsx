import { useId, useState } from 'react';
import {
  CircleAlert,
  Landmark,
  Pencil,
  Plus,
  Settings2,
  Trash2,
  Upload,
} from 'lucide-react';
import { cn } from 'cn';
import {
  bankAccountDeletionError,
  bankCoverageStatus,
  bankPeriodProblem,
  bankAccountLabel,
  prepareBankAccount,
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { dateIt, eur } from '@/lib/format';
import { bankBrands } from '@/lib/bank-brands';

const periodIt = (range: DateRange) =>
  `${dateIt(range.from)} – ${dateIt(range.to)}`;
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

// Movimenti: one payment card per account; the account filtered alone, centred.
export function BankAccountsImportCard({
  doc,
  appState,
  readOnly,
  selectedAccount,
  onSelectAccount,
}: {
  doc: CashDocument;
  appState: AppState;
  readOnly: boolean;
  /** The movements' account filter: 'all', 'none' or an account id. */
  selectedAccount: string;
  onSelectAccount(account: string): void;
}) {
  const preview = appState.bankImportPreview;
  const selected = doc.bankAccounts.filter(
    (account) => account.id === selectedAccount,
  );
  const shown = selected.length ? selected : doc.bankAccounts;
  return (
    <section aria-labelledby="bank-import-title" className="space-y-3">
      <div className="space-y-1">
        <h2
          id="bank-import-title"
          className="text-base leading-snug font-medium"
        >
          Importa dai conti
        </h2>
        <p className="text-sm text-muted-foreground">
          {doc.bankAccounts.length
            ? 'Puoi importare file sovrapposti o lo stesso file più volte: i movimenti già presenti vengono riconosciuti e restano come li hai classificati. Si importano solo i movimenti contabilizzati.'
            : 'Per importare i movimenti di Fineco (XLSX) o Revolut (CSV), crea prima un conto in Impostazioni → Conti bancari.'}
        </p>
      </div>
      {doc.bankAccounts.length ? (
        <ul
          className={
            selected.length
              ? 'flex justify-center'
              : 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] gap-4'
          }
        >
          {shown.map((account) => (
            <li
              key={account.id}
              className="w-full max-w-sm min-w-0"
              // Named for the view transition that moves it to and from the centre.
              style={{
                viewTransitionName: `bank-card-${account.id}`,
                viewTransitionClass: 'bank-card',
              }}
            >
              <BankAccountCard
                account={account}
                imported={
                  doc.bankExpenses.filter(
                    (expense) => expense.accountId === account.id,
                  ).length
                }
                importing={appState.bankExpenseImporting}
                readOnly={readOnly}
                selected={account.id === selectedAccount}
                onImport={() => void appState.importBankExpenses(account.id)}
                onSelect={() =>
                  onSelectAccount(
                    account.id === selectedAccount ? 'all' : account.id,
                  )
                }
              />
            </li>
          ))}
        </ul>
      ) : (
        <div className="flex min-h-40 w-full max-w-sm flex-col items-center justify-center gap-2 rounded-2xl border border-dashed p-6 text-center text-sm text-muted-foreground">
          <Landmark className="size-6" aria-hidden="true" />
          Nessun conto configurato
        </div>
      )}
      {preview ? (
        <BankImportDialog
          key={`${preview.accountId}:${preview.statement.fileName}`}
          doc={doc}
          appState={appState}
          preview={preview}
        />
      ) : null}
    </section>
  );
}

// Decorative contact chip, from the shadcnspace "Card 18 - Credit Card" reference.
function CardChip() {
  return (
    <svg width="36" height="28" viewBox="0 0 44 34" aria-hidden="true">
      <rect width="44" height="34" rx="5" fill="#C9963A" />
      <rect x="14" width="16" height="34" fill="#B8852A" />
      <rect y="11" width="44" height="12" fill="#B8852A" />
      <rect x="14" y="11" width="16" height="12" fill="#E0B060" />
    </svg>
  );
}

/** An account as a payment card: what to import next; clicking it filters the movements. */
function BankAccountCard({
  account,
  imported,
  importing,
  readOnly,
  selected,
  onImport,
  onSelect,
}: {
  account: BankAccount;
  imported: number;
  importing: boolean;
  readOnly: boolean;
  selected: boolean;
  onImport(): void;
  onSelect(): void;
}) {
  const nameId = useId();
  const { gaps, downloadFrom } = bankCoverageStatus(account);
  const label = bankAccountLabel(account);
  const brand = account.bank ? bankBrands[account.bank] : undefined;
  const muted = brand ? 'opacity-75' : 'text-muted-foreground';
  const alert = 'flex gap-1.5 [&>svg]:mt-px [&>svg]:size-3.5 [&>svg]:shrink-0';
  return (
    <div className="space-y-2">
      {/* ID-1 payment card ratio: every card has the same size whatever it shows. */}
      <div
        className={cn(
          'relative isolate flex aspect-[85.6/53.98] flex-col justify-between gap-2 overflow-hidden rounded-2xl p-4 shadow-lg transition-transform hover:-translate-y-0.5 has-[[data-slot=bank-card-filter]:focus-visible]:outline-2 has-[[data-slot=bank-card-filter]:focus-visible]:outline-offset-2 has-[[data-slot=bank-card-filter]:focus-visible]:outline-ring motion-reduce:transition-none',
          brand?.card ?? 'border bg-card text-card-foreground',
        )}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -top-16 -right-16 -z-10 size-52 rounded-full bg-current/10 blur-md"
        />
        {/* Stretched button: the whole card filters the movements by this account. */}
        <button
          type="button"
          data-slot="bank-card-filter"
          aria-pressed={selected}
          aria-label={`Mostra solo i movimenti di ${label}`}
          onClick={onSelect}
          className="flex h-7 min-w-0 shrink-0 items-center gap-2 self-start text-left outline-none after:absolute after:inset-0 after:cursor-pointer"
        >
          {brand ? (
            <img
              id={nameId}
              src={brand.logo}
              alt={label}
              className={cn('h-5 w-auto', brand.cardLogo)}
            />
          ) : (
            <>
              <Landmark className="size-5 shrink-0" aria-hidden="true" />
              <span id={nameId} className="truncate font-semibold">
                {label}
              </span>
            </>
          )}
        </button>
        <CardChip />
        <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2">
          <p className="min-w-0">
            <span
              className={cn('block text-xs tracking-wider uppercase', muted)}
            >
              {downloadFrom ? 'Prossima importazione' : 'Periodi importati'}
            </span>
            <span className="block font-medium tabular-nums">
              {downloadFrom
                ? `dal ${dateIt(downloadFrom)} a oggi`
                : imported
                  ? 'Non ancora noti'
                  : 'Nessuno'}
            </span>
            <span className={cn('block text-xs tabular-nums', muted)}>
              {importedIt(imported)}
            </span>
          </p>
          <Button
            size="sm"
            className={cn(
              'relative z-10',
              brand && 'bg-white text-neutral-950 hover:bg-white/85',
            )}
            aria-describedby={nameId}
            disabled={readOnly || importing || !account.bank}
            onClick={onImport}
          >
            {importing ? <Spinner aria-hidden="true" /> : <Upload />}
            {importing ? 'Importazione in corso…' : 'Importa file'}
          </Button>
        </div>
      </div>
      {gaps.length || !account.bank ? (
        <ul
          aria-label={`Avvisi per ${label}`}
          className="space-y-1 px-1 text-xs"
        >
          {gaps.length ? (
            <li className={cn(alert, 'font-medium text-destructive')}>
              <CircleAlert aria-hidden="true" />
              <span>Mancano: {gaps.map(periodIt).join(', ')}.</span>
            </li>
          ) : null}
          {!account.bank ? (
            <li className={cn(alert, 'text-muted-foreground')}>
              <Settings2 aria-hidden="true" />
              <span>Scegli la banca in Impostazioni → Conti bancari.</span>
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}

// The single import summary: counts and the period to declare covered.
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
  const problem = complete
    ? bankPeriodProblem(statement.rows, period, localDate())
    : undefined;
  const pending = Object.values(statement.skipped).reduce((a, b) => a + b, 0);
  const sum = (rows: BankStatementRow[]) =>
    eur(money(rows.reduce((total, row) => total.plus(row.amount), d(0))));
  const newDebits = plan.added.filter(isBankDebit);
  const newCredits = plan.added.filter((row) => !isBankDebit(row));
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) appState.cancelBankImport();
      }}
    >
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            Importa in {account && bankAccountLabel(account)}
          </DialogTitle>
          <DialogDescription>{statement.fileName}</DialogDescription>
        </DialogHeader>
        <div className="max-h-[60vh] space-y-5 overflow-y-auto text-sm">
          <div className="rounded-lg border">
            <Table className="tabular-nums">
              <TableHeader>
                <TableRow>
                  <TableHead>Movimenti</TableHead>
                  <TableHead className="text-right">Numero</TableHead>
                  <TableHead className="text-right">Importo</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell>Nel file</TableCell>
                  <TableCell className="text-right">
                    {statement.rows.length}
                  </TableCell>
                  <TableCell />
                </TableRow>
                <TableRow>
                  <TableCell>Già presenti</TableCell>
                  <TableCell className="text-right">{plan.present}</TableCell>
                  <TableCell />
                </TableRow>
                <TableRow className="font-medium">
                  <TableCell>Nuovi da importare</TableCell>
                  <TableCell className="text-right">
                    {plan.added.length}
                  </TableCell>
                  <TableCell />
                </TableRow>
                <TableRow>
                  <TableCell className="pl-6">Uscite</TableCell>
                  <TableCell className="text-right">
                    {newDebits.length}
                  </TableCell>
                  <TableCell className="text-right">{sum(newDebits)}</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell className="pl-6">Entrate</TableCell>
                  <TableCell className="text-right">
                    {newCredits.length}
                  </TableCell>
                  <TableCell className="text-right">
                    {sum(newCredits)}
                  </TableCell>
                </TableRow>
                {pending ? (
                  <TableRow className="text-muted-foreground">
                    <TableCell>
                      Non definitivi (
                      {Object.keys(statement.skipped).join(', ')}
                      ), esclusi
                    </TableCell>
                    <TableCell className="text-right">{pending}</TableCell>
                    <TableCell />
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
          </div>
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
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => appState.cancelBankImport()}>
            Annulla
          </Button>
          <Button
            disabled={Boolean(problem)}
            onClick={() =>
              void appState.confirmBankImport(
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
