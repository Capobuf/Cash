import { Amount, Amounts } from '@/components/Amount';
import { useState } from 'react';
import { financialPaymentSummary } from '../../domain/financial-analysis';
import { inMonthRange, type MonthRange } from '../../domain/financial-overview';
import { d, sumMoney } from '../../domain/decimal';
import type {
  FicFinancialPayment,
  FicFinancialSnapshot,
  FicIssuedDocument,
  FicReceivedDocument,
  FicPendingReceivedDocument,
} from '../../domain/model';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ScrollArea } from '@/components/ui/scroll-area';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { dateIt, eur } from '@/lib/format';

type RegisteredDocument = FicIssuedDocument | FicReceivedDocument;
type Selection =
  | { kind: 'registered'; document: RegisteredDocument }
  | { kind: 'pending'; document: FicPendingReceivedDocument };
type SelectionKey = { companyId: string; id: string } & (
  | { kind: 'registered'; type: RegisteredDocument['type'] }
  | { kind: 'pending'; source: FicPendingReceivedDocument['source'] }
);
const typeLabels = {
  invoice: 'Fattura emessa',
  credit_note: 'Nota di credito emessa',
  expense: 'Costo registrato',
  passive_credit_note: 'Nota di credito ricevuta',
};
const numberOf = (document: RegisteredDocument) =>
  'invoiceNumber' in document
    ? document.invoiceNumber
    : 'number' in document
      ? `${document.number ?? ''}${document.numeration ?? ''}` || undefined
      : undefined;
const statusOf = (document: RegisteredDocument, today: string) => {
  const status = financialPaymentSummary(document, today).status;
  return status === 'Da incassare' &&
    (document.type === 'expense' || document.type === 'passive_credit_note')
    ? 'Da pagare'
    : status;
};

const totalOf = (amounts: string[]) => `Totale ${eur(sumMoney(amounts))}`;

export function FinancialDocuments({
  snapshot,
  year,
  range,
  today,
  initialTab = 'invoices',
}: {
  snapshot: FicFinancialSnapshot;
  year?: number;
  /** Narrows period documents and collections; open balances stay annual, like their KPI. */
  range?: MonthRange;
  today: string;
  initialTab?: string;
}) {
  const [selection, setSelection] = useState<SelectionKey>();
  const setSelected = (value: Selection | undefined) =>
    setSelection(
      value
        ? {
            companyId: snapshot.company.id,
            id: value.document.id,
            ...(value.kind === 'registered'
              ? { kind: value.kind, type: value.document.type }
              : { kind: value.kind, source: value.document.source }),
          }
        : undefined,
    );
  // Resolve details from the latest snapshot, including updated payments.
  const selected: Selection | undefined = (() => {
    if (!selection || selection.companyId !== snapshot.company.id) return;
    if (selection.kind === 'pending') {
      const document = snapshot.pendingReceivedDocuments?.find(
        (document) =>
          document.id === selection.id && document.source === selection.source,
      );
      return document ? { kind: 'pending', document } : undefined;
    }
    const document = [
      ...snapshot.issuedDocuments,
      ...snapshot.receivedDocuments,
    ].find(
      (document) =>
        document.id === selection.id && document.type === selection.type,
    );
    return document ? { kind: 'registered', document } : undefined;
  })();
  const annual = (document: RegisteredDocument) =>
    document.date.slice(0, 4) === String(year);
  const inPeriod = (date: string | undefined) =>
    date?.slice(0, 4) === String(year) && inMonthRange(date, range);
  const periodic = (document: RegisteredDocument) => inPeriod(document.date);
  const allInvoices = snapshot.issuedDocuments.filter(
    (document) => document.type === 'invoice',
  );
  const invoices = allInvoices.filter(annual);
  // Same rule as the Incassato KPI: payments dated in the period, on invoices of any year.
  const collections = allInvoices.flatMap((document) =>
    document.payments
      .filter(
        (payment) => payment.status === 'paid' && inPeriod(payment.paidDate),
      )
      .map((payment, index) => ({ document, payment, index })),
  );
  const outstandingByClient = [
    ...invoices
      .reduce((clients, document) => {
        const summary = financialPaymentSummary(document, today);
        if (!d(summary.outstanding).gt(0)) return clients;
        const name = document.entityName ?? 'Cliente non indicato';
        const row = clients.get(name) ?? {
          name,
          count: 0,
          outstanding: [] as string[],
          overdue: [] as string[],
        };
        row.count += 1;
        row.outstanding.push(summary.outstanding);
        row.overdue.push(summary.overdue);
        return clients.set(name, row);
      }, new Map<string, { name: string; count: number; outstanding: string[]; overdue: string[] }>())
      .values(),
  ].map((row) => ({
    name: row.name,
    count: row.count,
    outstanding: sumMoney(row.outstanding),
    overdue: sumMoney(row.overdue),
  }));
  const groups: Array<{
    id: string;
    label: string;
    documents: RegisteredDocument[];
  }> = [
    {
      id: 'invoices',
      label: 'Fatture emesse',
      documents: invoices.filter(periodic),
    },
    {
      id: 'outstanding',
      label: 'Da incassare',
      documents: invoices.filter((document) =>
        d(financialPaymentSummary(document, today).outstanding).gt(0),
      ),
    },
    {
      id: 'overdue',
      label: 'Scadute',
      documents: invoices.filter((document) =>
        d(financialPaymentSummary(document, today).overdue).gt(0),
      ),
    },
    {
      id: 'costs',
      label: 'Costi registrati',
      documents: snapshot.receivedDocuments.filter(
        (document) => document.type === 'expense' && periodic(document),
      ),
    },
    {
      id: 'credits',
      label: 'Note di credito',
      documents: [
        ...snapshot.issuedDocuments,
        ...snapshot.receivedDocuments,
      ].filter(
        (document) =>
          (document.type === 'credit_note' ||
            document.type === 'passive_credit_note') &&
          periodic(document),
      ),
    },
  ];
  // Pending is an inbox, including undated documents and all years; never annual costs.
  const pending = snapshot.pendingReceivedDocuments ?? [];
  const amounts = pending.flatMap((document) =>
    document.amountGross === undefined ? [] : [document.amountGross],
  );
  const detail =
    selected?.kind === 'registered'
      ? financialPaymentSummary(selected.document, today)
      : undefined;
  const fields: Array<[string, string | undefined]> = !selected
    ? []
    : selected.kind === 'pending'
      ? [
          ['ID FIC', selected.document.id],
          ['Tipo', selected.document.documentType],
          ['Sorgente pending', selected.document.source],
          [
            'Data',
            selected.document.date ? dateIt(selected.document.date) : undefined,
          ],
          ['Fornitore', selected.document.supplierName],
          [
            'Importo',
            selected.document.amountGross === undefined
              ? undefined
              : eur(selected.document.amountGross),
          ],
          ['Oggetto', selected.document.subject],
          ['Categoria', selected.document.category],
          ['Stato', 'Da registrare in Fatture in Cloud'],
        ]
      : [
          ['ID FIC', selected.document.id],
          ['Tipo', typeLabels[selected.document.type]],
          ['Data', dateIt(selected.document.date)],
          ['Numero', numberOf(selected.document)],
          ['Cliente / fornitore', selected.document.entityName],
          ['Importo', eur(selected.document.amountGross)],
          [
            'Descrizione',
            'description' in selected.document
              ? selected.document.description
              : undefined,
          ],
          [
            'Categoria',
            'category' in selected.document
              ? selected.document.category
              : undefined,
          ],
          ['Stato derivato', statusOf(selected.document, today)],
          ['Totale pagato', eur(detail?.paid)],
          ['Residuo', eur(detail?.outstanding)],
        ];
  const registeredColumns = (
    groupId: string,
  ): DataTableColumn<RegisteredDocument>[] => [
    {
      id: 'date',
      header: 'Data / numero',
      value: (document) =>
        `${document.date} ${numberOf(document) ?? ''}`.trim(),
      cell: (document) => (
        <>
          {dateIt(document.date)}
          <p className="text-xs text-muted-foreground">
            {numberOf(document) ?? '—'}
          </p>
        </>
      ),
    },
    {
      id: 'entity',
      header: 'Cliente / fornitore',
      value: (document) => document.entityName,
      cell: (document) => (
        <>
          {document.entityName ?? '—'}
          {groupId === 'credits' ? (
            <p className="text-xs text-muted-foreground">
              {typeLabels[document.type]}
            </p>
          ) : null}
        </>
      ),
      className: 'max-w-60 whitespace-normal',
    },
    {
      id: 'amount',
      header: 'Importo',
      value: (document) => Number(document.amountGross),
      cell: (document) => <Amount still>{eur(document.amountGross)}</Amount>,
      className: 'text-right tabular-nums',
      headClassName: 'text-right',
    },
    {
      id: 'paid',
      header: 'Pagato',
      value: (document) =>
        Number(financialPaymentSummary(document, today).paid),
      cell: (document) => (
        <Amount still>
          {eur(financialPaymentSummary(document, today).paid)}
        </Amount>
      ),
      className: 'text-right tabular-nums',
      headClassName: 'text-right',
    },
    {
      id: 'outstanding',
      header: 'Residuo',
      value: (document) =>
        Number(financialPaymentSummary(document, today).outstanding),
      cell: (document) => (
        <Amount still>
          {eur(financialPaymentSummary(document, today).outstanding)}
        </Amount>
      ),
      className: 'text-right tabular-nums',
      headClassName: 'text-right',
    },
    {
      id: 'status',
      header: 'Stato',
      value: (document) => statusOf(document, today),
      cell: (document) => {
        const status = financialPaymentSummary(document, today).status;
        return (
          <Badge variant={status === 'Scaduta' ? 'destructive' : 'secondary'}>
            {statusOf(document, today)}
          </Badge>
        );
      },
    },
    {
      id: 'details',
      header: 'Dettagli',
      value: () => 'Dettaglio',
      cell: (document) => (
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Apri documento ${numberOf(document) ?? dateIt(document.date)}${document.entityName ? ` · ${document.entityName}` : ''}`}
          onClick={(event) => {
            event.stopPropagation();
            setSelected({ kind: 'registered', document });
          }}
        >
          Dettaglio
        </Button>
      ),
    },
  ];
  const pendingColumns: DataTableColumn<FicPendingReceivedDocument>[] = [
    {
      id: 'date',
      header: 'Data',
      value: (document) => document.date,
      cell: (document) => (document.date ? dateIt(document.date) : '—'),
    },
    {
      id: 'supplier',
      header: 'Fornitore / oggetto',
      value: (document) =>
        `${document.supplierName ?? ''} ${document.subject ?? ''}`.trim(),
      cell: (document) => (
        <>
          {document.supplierName ?? '—'}
          <p className="text-xs text-muted-foreground">{document.subject}</p>
        </>
      ),
      className: 'max-w-80 whitespace-normal',
    },
    {
      id: 'source',
      header: 'Sorgente',
      value: (document) => document.source,
      cell: (document) => <Badge variant="outline">{document.source}</Badge>,
    },
    {
      id: 'amount',
      header: 'Importo',
      value: (document) =>
        document.amountGross === undefined
          ? undefined
          : Number(document.amountGross),
      cell: (document) =>
        document.amountGross === undefined ? '—' : eur(document.amountGross),
      className: 'text-right tabular-nums',
      headClassName: 'text-right',
    },
    {
      id: 'details',
      header: 'Dettagli',
      value: () => 'Dettaglio',
      cell: (document) => (
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Apri documento in ingresso${document.supplierName ? ` · ${document.supplierName}` : ''}${document.subject ? ` · ${document.subject}` : ''}`}
          onClick={(event) => {
            event.stopPropagation();
            setSelected({ kind: 'pending', document });
          }}
        >
          Dettaglio
        </Button>
      ),
    },
  ];
  type CollectionRow = {
    document: RegisteredDocument;
    payment: FicFinancialPayment;
    index: number;
  };
  const collectionColumns: DataTableColumn<CollectionRow>[] = [
    {
      id: 'paidDate',
      header: 'Data pagamento',
      value: (row) => row.payment.paidDate,
      cell: (row) =>
        row.payment.paidDate ? dateIt(row.payment.paidDate) : '—',
    },
    {
      id: 'document',
      header: 'Fattura',
      value: (row) =>
        `${numberOf(row.document) ?? ''} ${row.document.date}`.trim(),
      cell: (row) => (
        <>
          {numberOf(row.document) ?? '—'}
          <p className="text-xs text-muted-foreground">
            {dateIt(row.document.date)}
          </p>
        </>
      ),
    },
    {
      id: 'entity',
      header: 'Cliente',
      value: (row) => row.document.entityName,
      cell: (row) => row.document.entityName ?? '—',
      className: 'max-w-60 whitespace-normal',
    },
    {
      id: 'amount',
      header: 'Importo',
      value: (row) => Number(row.payment.amount),
      cell: (row) => <Amount still>{eur(row.payment.amount)}</Amount>,
      className: 'text-right tabular-nums',
      headClassName: 'text-right',
    },
  ];
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Documenti Fatture in Cloud</CardTitle>
        </CardHeader>
        <CardContent>
          <Tabs defaultValue={initialTab}>
            <TabsList
              variant="line"
              className="h-auto max-w-full flex-wrap justify-start"
            >
              <TabsTrigger value="invoices">
                {groups[0]!.label} ({groups[0]!.documents.length})
              </TabsTrigger>
              <TabsTrigger value="collections">
                Incassi ({collections.length})
              </TabsTrigger>
              {groups.slice(1, 4).map((group) => (
                <TabsTrigger key={group.id} value={group.id}>
                  {group.label} ({group.documents.length})
                </TabsTrigger>
              ))}
              <TabsTrigger value="pending">
                In ingresso ({pending.length})
              </TabsTrigger>
              <TabsTrigger value="credits">
                Note di credito ({groups[4]!.documents.length})
              </TabsTrigger>
            </TabsList>
            <TabsContent value="collections">
              {collections.length ? (
                <DataTable
                  preferencesKey="financial-collections"
                  data={collections}
                  columns={collectionColumns}
                  getRowKey={(row) =>
                    `${row.document.id}:${row.index}:${row.payment.paidDate}`
                  }
                  emptyMessage="Nessun incasso nel periodo."
                  searchPlaceholder="Cerca incassi…"
                  initialSort={{ id: 'paidDate', direction: 'desc' }}
                  summary={(rows) =>
                    totalOf(rows.map((row) => row.payment.amount))
                  }
                  onRowClick={(row) =>
                    setSelected({ kind: 'registered', document: row.document })
                  }
                  getRowAriaLabel={(row) =>
                    `Apri documento ${numberOf(row.document) ?? dateIt(row.document.date)}`
                  }
                />
              ) : (
                <p className="py-6 text-sm text-muted-foreground">
                  Nessun incasso nel periodo selezionato.
                </p>
              )}
            </TabsContent>
            {groups.map((group) => (
              <TabsContent key={group.id} value={group.id}>
                {group.id === 'outstanding' && outstandingByClient.length ? (
                  <section className="mb-4 space-y-2">
                    <h3 className="text-sm font-semibold">Per Cliente</h3>
                    <DataTable
                      preferencesKey="financial-outstanding-clients"
                      data={outstandingByClient}
                      columns={[
                        {
                          id: 'name',
                          header: 'Cliente',
                          value: (row) => row.name,
                          className: 'max-w-60 whitespace-normal',
                        },
                        {
                          id: 'count',
                          header: 'Fatture aperte',
                          value: (row) => row.count,
                          className: 'text-right tabular-nums',
                          headClassName: 'text-right',
                        },
                        {
                          id: 'outstanding',
                          header: 'Residuo',
                          value: (row) => Number(row.outstanding),
                          cell: (row) => (
                            <Amount still>{eur(row.outstanding)}</Amount>
                          ),
                          className: 'text-right tabular-nums',
                          headClassName: 'text-right',
                        },
                        {
                          id: 'overdue',
                          header: 'Di cui scaduto',
                          value: (row) => Number(row.overdue),
                          cell: (row) => (
                            <Amount still>{eur(row.overdue)}</Amount>
                          ),
                          className: 'text-right tabular-nums',
                          headClassName: 'text-right',
                        },
                      ]}
                      getRowKey={(row) => row.name}
                      emptyMessage="Nessun credito aperto."
                      initialSort={{ id: 'outstanding', direction: 'desc' }}
                    />
                  </section>
                ) : null}
                {group.documents.length ? (
                  <DataTable
                    preferencesKey={`financial-documents:${group.id}`}
                    data={group.documents}
                    columns={registeredColumns(group.id)}
                    getRowKey={(document) => `${document.type}:${document.id}`}
                    emptyMessage="Nessun documento in questa sezione per l’anno selezionato."
                    searchPlaceholder="Cerca documenti…"
                    initialSort={{ id: 'date', direction: 'desc' }}
                    summary={(documents) =>
                      totalOf(
                        documents.map((document) => {
                          const summary = financialPaymentSummary(
                            document,
                            today,
                          );
                          return group.id === 'outstanding'
                            ? summary.outstanding
                            : group.id === 'overdue'
                              ? summary.overdue
                              : document.amountGross;
                        }),
                      ) +
                      (group.id === 'outstanding'
                        ? ' residuo'
                        : group.id === 'overdue'
                          ? ' scaduto'
                          : '')
                    }
                    onRowClick={(document) =>
                      setSelected({ kind: 'registered', document })
                    }
                    getRowAriaLabel={(document) =>
                      `Apri documento ${numberOf(document) ?? dateIt(document.date)}`
                    }
                  />
                ) : (
                  <p className="py-6 text-sm text-muted-foreground">
                    Nessun documento in questa sezione per il periodo
                    selezionato.
                  </p>
                )}
              </TabsContent>
            ))}
            <TabsContent value="pending">
              <div className="space-y-2 py-4">
                <h3 className="font-medium">
                  Da registrare in Fatture in Cloud
                </h3>
                <p className="text-sm">
                  {pending.length} documenti ·{' '}
                  <Amounts>
                    {amounts.length
                      ? `${eur(sumMoney(amounts))} su ${amounts.length} documenti con importo disponibile`
                      : 'Importo complessivo non disponibile'}
                  </Amounts>
                </p>
                <p className="text-xs text-muted-foreground">
                  Solo informativi: esclusi da costi documentati, costi pagati e
                  stima fiscale.
                </p>
                {snapshot.pendingReceivedDocuments === undefined ? (
                  <p className="text-sm text-muted-foreground">
                    Questo snapshot non include ancora i documenti in ingresso.
                    Esegui un aggiornamento completo.
                  </p>
                ) : null}
              </div>
              {pending.length ? (
                <DataTable
                  preferencesKey="financial-pending"
                  data={pending}
                  columns={pendingColumns}
                  getRowKey={(document) => `${document.source}:${document.id}`}
                  emptyMessage="Nessun documento in ingresso nello snapshot."
                  searchPlaceholder="Cerca documenti in ingresso…"
                  initialSort={{ id: 'date', direction: 'desc' }}
                  onRowClick={(document) =>
                    setSelected({ kind: 'pending', document })
                  }
                  getRowAriaLabel={(document) =>
                    `Apri documento in ingresso ${document.supplierName ?? document.subject ?? document.id}`
                  }
                />
              ) : (
                <p className="pb-4 text-sm text-muted-foreground">
                  Nessun documento in ingresso nello snapshot.
                </p>
              )}
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>
      <Sheet
        open={!!selected}
        onOpenChange={(open) => {
          if (!open) setSelected(undefined);
        }}
      >
        <SheetContent className="data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
          <SheetHeader className="pr-12">
            <SheetTitle>Dettaglio documento</SheetTitle>
            <SheetDescription>
              Sola lettura · {snapshot.company.name}. I documenti si gestiscono
              in Fatture in Cloud.
            </SheetDescription>
          </SheetHeader>
          <ScrollArea className="min-h-0 flex-1">
            <div className="space-y-6 px-4 pb-6">
              <dl className="grid grid-cols-2 gap-4">
                {fields.map(([label, value]) => (
                  <div key={label} className="min-w-0">
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className="mt-1 break-words">
                      <Amounts>{value ?? '—'}</Amounts>
                    </dd>
                  </div>
                ))}
              </dl>
              {selected?.kind === 'registered' ? (
                <section>
                  <h3 className="mb-2 font-medium">Pagamenti e scadenze</h3>
                  {selected.document.payments.length ? (
                    <DataTable
                      preferencesKey="financial-payments"
                      data={selected.document.payments}
                      columns={[
                        {
                          id: 'amount',
                          header: 'Importo',
                          value: (payment) => Number(payment.amount),
                          cell: (payment) => (
                            <Amount still>{eur(payment.amount)}</Amount>
                          ),
                          className: 'text-right tabular-nums',
                          headClassName: 'text-right',
                        },
                        {
                          id: 'status',
                          header: 'Stato FIC',
                          value: (payment) => payment.status,
                          cell: (payment) => (
                            <Badge variant="secondary">{payment.status}</Badge>
                          ),
                        },
                        {
                          id: 'dueDate',
                          header: 'Scadenza',
                          value: (payment) => payment.dueDate,
                          cell: (payment) =>
                            payment.dueDate ? dateIt(payment.dueDate) : '—',
                        },
                        {
                          id: 'paidDate',
                          header: 'Pagamento',
                          value: (payment) => payment.paidDate,
                          cell: (payment) =>
                            payment.paidDate ? dateIt(payment.paidDate) : '—',
                        },
                      ]}
                      getRowKey={(payment, index) =>
                        `${payment.amount}:${payment.status}:${payment.dueDate ?? ''}:${payment.paidDate ?? ''}:${index}`
                      }
                      emptyMessage="Nessun pagamento o scadenza disponibile."
                      initialSort={{ id: 'dueDate', direction: 'asc' }}
                    />
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      Nessun pagamento o scadenza disponibile.
                    </p>
                  )}
                </section>
              ) : null}
            </div>
          </ScrollArea>
        </SheetContent>
      </Sheet>
    </>
  );
}
