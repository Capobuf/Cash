import { useId, useState, type ReactNode } from 'react';
import {
  ArrowRight,
  CircleAlert,
  Landmark,
  Pencil,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { cn } from 'cn';
import {
  bankAccountDeletionError,
  bankCoverageStatus,
  bankPeriodProblem,
  prepareBankAccount,
} from '../../domain/bank-accounts';
import { isBankDebit } from '../../domain/bank-expenses';
import { localDate } from '../../domain/calendar';
import { d, money, parseDecimalInput } from '../../domain/decimal';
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
import { Button } from '@/components/ui/button';
import {
  SettingsPageFrame,
  SettingsPageHeader,
} from '@/components/settings/SettingsLayout';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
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
import { dateIt, decimalInputValue, eur, moneyInputValue } from '@/lib/format';

/** A typed balance, negative allowed: undefined while the field is empty. */
const parseBalance = (value: string) =>
  value.trim()
    ? parseDecimalInput(decimalInputValue(value), 2, false)
    : undefined;
import { bankBrands } from '@/lib/bank-brands';

const periodIt = (range: DateRange) =>
  `${dateIt(range.from)} – ${dateIt(range.to)}`;
const fileFormat: Record<BankName, string> = {
  Fineco: 'File XLSX',
  Revolut: 'File CSV',
};
const importedIt = (count: number) =>
  `${count} ${count === 1 ? 'movimento importato' : 'movimenti importati'}`;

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

/**
 * The visual identity of an account, shared by Movimenti and Impostazioni:
 * brand colour, logo and chip at the ID-1 card ratio. Each context fills the
 * logo slot and the footer with its own actions.
 */
export function BankCardFrame({
  account,
  logo,
  interactive = false,
  children,
}: {
  account: Pick<BankAccount, 'bank'>;
  /** Replaces the plain logo, e.g. with a control wrapping it. */
  logo?: ReactNode;
  /** The whole card reacts to the pointer through a stretched control. */
  interactive?: boolean;
  children: ReactNode;
}) {
  const brand = bankBrands[account.bank];
  return (
    // ID-1 payment card ratio: every card has the same size whatever it shows.
    <div
      className={cn(
        'relative isolate flex aspect-[85.6/53.98] flex-col justify-between gap-2 overflow-hidden rounded-2xl p-4 shadow-lg',
        interactive &&
          'transition-transform hover:-translate-y-0.5 has-[[data-slot=bank-card-filter]:focus-visible]:outline-2 has-[[data-slot=bank-card-filter]:focus-visible]:outline-offset-2 has-[[data-slot=bank-card-filter]:focus-visible]:outline-ring motion-reduce:transition-none',
        brand.card,
      )}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -top-16 -right-16 -z-10 size-52 rounded-full bg-current/10 blur-md"
      />
      {logo ?? (
        <img
          src={brand.logo}
          alt={account.bank}
          className={cn('h-5 w-auto self-start', brand.cardLogo)}
        />
      )}
      <CardChip />
      {children}
    </div>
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
  const label = account.bank;
  const brand = bankBrands[account.bank];
  const alert = 'flex gap-1.5 [&>svg]:mt-px [&>svg]:size-3.5 [&>svg]:shrink-0';
  return (
    <div className="space-y-2">
      <BankCardFrame
        account={account}
        interactive
        logo={
          // Stretched button: the whole card filters the movements by this account.
          <button
            type="button"
            data-slot="bank-card-filter"
            aria-pressed={selected}
            aria-label={`Mostra solo i movimenti di ${label}`}
            onClick={onSelect}
            className="flex h-7 min-w-0 shrink-0 items-center gap-2 self-start text-left outline-none after:absolute after:inset-0 after:cursor-pointer"
          >
            <img
              id={nameId}
              src={brand.logo}
              alt={label}
              className={cn('h-5 w-auto', brand.cardLogo)}
            />
          </button>
        }
      >
        <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2">
          <p className="min-w-0">
            <span className="block text-xs tracking-wider uppercase opacity-75">
              {downloadFrom ? 'Prossima importazione' : 'Periodi importati'}
            </span>
            <span className="block font-medium tabular-nums">
              {downloadFrom
                ? `dal ${dateIt(downloadFrom)} a oggi`
                : imported
                  ? 'Non ancora noti'
                  : 'Nessuno'}
            </span>
            <span className="block text-xs tabular-nums opacity-75">
              {importedIt(imported)}
            </span>
          </p>
          <Button
            size="sm"
            className="relative z-10 bg-white text-neutral-950 hover:bg-white/85"
            aria-describedby={nameId}
            disabled={readOnly || importing}
            onClick={onImport}
          >
            {importing ? <Spinner aria-hidden="true" /> : <Upload />}
            {importing ? 'Importazione in corso…' : 'Importa file'}
          </Button>
        </div>
      </BankCardFrame>
      {gaps.length ? (
        <ul
          aria-label={`Avvisi per ${label}`}
          className="space-y-1 px-1 text-xs"
        >
          <li className={cn(alert, 'font-medium text-destructive')}>
            <CircleAlert aria-hidden="true" />
            <span>Mancano: {gaps.map(periodIt).join(', ')}.</span>
          </li>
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
  const [balance, setBalance] = useState('');
  const parsedBalance = parseBalance(balance);
  const balanceDate = (complete && period.to) || localDate();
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
          <DialogTitle>Importa in {account?.bank}</DialogTitle>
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
          <Field
            data-invalid={parsedBalance && !parsedBalance.ok ? true : undefined}
          >
            <FieldLabel htmlFor="bank-import-balance">
              Saldo del conto al {dateIt(balanceDate)} (€, facoltativo)
            </FieldLabel>
            <Input
              id="bank-import-balance"
              className="w-44"
              inputMode="decimal"
              placeholder="Es. 12.345,67"
              value={balance}
              onChange={(event) => setBalance(event.target.value)}
            />
            <FieldDescription>
              Il saldo contabile che la banca mostra a fine giornata: Cash lo
              aggiorna con i movimenti successivi e ne ricava i soldi liberi.
            </FieldDescription>
            {parsedBalance && !parsedBalance.ok ? (
              <FieldError>{parsedBalance.error.message}</FieldError>
            ) : null}
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => appState.cancelBankImport()}>
            Annulla
          </Button>
          <Button
            disabled={Boolean(problem) || parsedBalance?.ok === false}
            onClick={() =>
              void appState.confirmBankImport(
                complete ? (period as DateRange) : undefined,
                parsedBalance?.ok
                  ? { date: balanceDate, amount: parsedBalance.value }
                  : undefined,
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
  onOpenMovements,
}: {
  doc: CashDocument;
  appState: AppState;
  /** Finanze → Movimenti, where statements are imported. */
  onOpenMovements?: () => void;
}) {
  const [editing, setEditing] = useState<{ account?: BankAccount }>();
  const [deleting, setDeleting] = useState<BankAccount>();
  const readOnly =
    appState.session?.readOnly || appState.status === 'Conflitto esterno';
  const allBanksUsed = bankNames.every((bank) =>
    doc.bankAccounts.some((account) => account.bank === bank),
  );
  // With every bank used there is nothing to create: no dead button.
  const newAccount = allBanksUsed ? null : (
    <Button disabled={readOnly} onClick={() => setEditing({})}>
      <Plus />
      Nuovo conto
    </Button>
  );
  return (
    <SettingsPageFrame>
      <SettingsPageHeader
        title="Conti bancari"
        description="Un conto per banca: Fineco importa file XLSX, Revolut file CSV. I movimenti si importano da Finanze → Movimenti."
        actions={
          <>
            {onOpenMovements && doc.bankAccounts.length ? (
              <Button variant="outline" onClick={onOpenMovements}>
                Vai ai movimenti
                <ArrowRight aria-hidden="true" />
              </Button>
            ) : null}
            {newAccount}
          </>
        }
      />
      {readOnly ? (
        <p className="text-sm text-muted-foreground" role="status">
          L’archivio è in sola lettura o in conflitto: i conti non si possono
          modificare.
        </p>
      ) : null}
      {!doc.bankAccounts.length ? (
        <Empty className="border border-dashed">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Landmark aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>Nessun conto configurato</EmptyTitle>
            <EmptyDescription>
              Crea un conto per ogni banca da cui importi i movimenti.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>{newAccount}</EmptyContent>
        </Empty>
      ) : (
        <ul className="flex flex-wrap justify-center gap-6">
          {doc.bankAccounts.map((account) => {
            const label = account.bank;
            const used = doc.bankExpenses.filter(
              (expense) => expense.accountId === account.id,
            ).length;
            const deletion = bankAccountDeletionError(doc, account.id);
            return (
              <li key={account.id} className="w-full max-w-sm min-w-0">
                <BankCardFrame account={account}>
                  <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2">
                    <p className="min-w-0">
                      <span className="block text-xs tracking-wider uppercase opacity-75">
                        {fileFormat[account.bank]}
                      </span>
                      <span className="block font-medium tabular-nums">
                        {importedIt(used)}
                      </span>
                      <span className="block text-xs tabular-nums opacity-75">
                        {account.balance
                          ? `Saldo ${eur(account.balance.amount)} al ${dateIt(account.balance.date)}`
                          : 'Saldo non indicato'}
                      </span>
                    </p>
                    <div className="flex gap-1 [&_button]:bg-white/15 [&_button]:text-current [&_button]:hover:bg-white/25 [&_button]:hover:text-current">
                      <IconAction
                        label={`Modifica ${label}`}
                        icon={Pencil}
                        disabled={readOnly}
                        onClick={() => setEditing({ account })}
                      />
                      <IconAction
                        label={`Elimina ${label}`}
                        icon={Trash2}
                        disabled={readOnly}
                        disabledReason={deletion}
                        onClick={() => setDeleting(account)}
                      />
                    </div>
                  </div>
                </BankCardFrame>
                {deletion ? (
                  <p className="mt-2 px-1 text-xs text-muted-foreground">
                    {deletion}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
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
              Eliminare il conto {deleting?.bank}?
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
    </SettingsPageFrame>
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
  const [balance, setBalance] = useState(
    moneyInputValue(account?.balance?.amount),
  );
  const [balanceDate, setBalanceDate] = useState(
    account?.balance?.date ?? localDate(),
  );
  const parsedBalance = parseBalance(balance);
  const balanceError =
    parsedBalance?.ok === false
      ? parsedBalance.error.message
      : parsedBalance && (!balanceDate || balanceDate > localDate())
        ? 'Indica la data del saldo, non successiva a oggi.'
        : undefined;
  const prepared = prepareBankAccount(doc, bank, account?.id);
  const save = () => {
    if (!prepared.ok || balanceError) return;
    const value = { ...prepared.value };
    if (parsedBalance?.ok)
      value.balance = { date: balanceDate, amount: parsedBalance.value };
    else delete value.balance;
    const saved = appState.mutate((document) => {
      const index = document.bankAccounts.findIndex(
        (entry) => entry.id === value.id,
      );
      if (index >= 0) document.bankAccounts[index] = value;
      else document.bankAccounts.push(value);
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
          <Field data-invalid={balanceError ? true : undefined}>
            <FieldLabel htmlFor="bank-account-balance">
              Saldo del conto (€, facoltativo)
            </FieldLabel>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                id="bank-account-balance"
                className="w-40"
                inputMode="decimal"
                placeholder="Es. 12.345,67"
                value={balance}
                onChange={(event) => setBalance(event.target.value)}
              />
              <span className="text-sm text-muted-foreground">al</span>
              <Input
                aria-label="Data del saldo"
                type="date"
                className="w-44"
                value={balanceDate}
                onChange={(event) => setBalanceDate(event.target.value)}
              />
            </div>
            <FieldDescription>
              Il saldo contabile a fine giornata: Cash lo aggiorna con i
              movimenti importati dopo quella data.
            </FieldDescription>
            {balanceError ? <FieldError>{balanceError}</FieldError> : null}
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Annulla
            </Button>
            <Button
              type="submit"
              disabled={!prepared.ok || Boolean(balanceError)}
            >
              {account ? 'Salva' : 'Crea conto'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
