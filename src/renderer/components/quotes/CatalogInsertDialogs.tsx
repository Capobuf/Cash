import { templateSearchText } from '@/lib/template-search';
import { siteOptions } from '@/lib/site-options';
import { Spinner } from '@/components/ui/spinner';
import { SearchableSelect } from '@/components/ui/selection-field';
import { BookOpen, Check, X } from 'lucide-react';
import { quoteColumns } from './QuoteItemRow';
import { snapshotRates } from '../../../domain/calculations';
import { useState, type ComponentProps } from 'react';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import type {
  CashDocument,
  Quote,
  QuoteItem,
  ReusableSubItem,
  TemplateAnswers,
} from '../../../domain/model';
import {
  emptyAnswers,
  planReconfiguration,
} from '../../../domain/template-steps';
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
import { Field, FieldLabel } from '@/components/ui/field';
import { eur, hours } from '@/lib/format';
import {
  configure,
  TemplateConfigurator,
  type SharedTravel,
  type TravelEnv,
} from './TemplateConfigurator';

export function CatalogPickerEditor({
  itemId,
  replaceItem = false,
  doc,
  quote,
  disabled,
  onClose,
  onAdd,
}: {
  itemId: string;
  replaceItem?: boolean;
  doc: CashDocument;
  quote: Quote;
  disabled: boolean;
  onClose: () => void;
  onAdd: (
    item: ReusableSubItem,
    context: { siteId?: string; vehicleId?: string },
  ) => Promise<boolean>;
}) {
  const [selectedId, setSelectedId] = useState('');
  const [siteId, setSiteId] = useState(quote.mainSite?.sourceId ?? '');
  const [vehicleId, setVehicleId] = useState(
    doc.settings.defaultVehicleId ?? '',
  );
  const [busy, setBusy] = useState(false);
  const selected = doc.catalog.subItems.find(
    (entry) => entry.id === selectedId,
  );
  const complete =
    selected && (selected.kind !== 'travel' || Boolean(siteId && vehicleId));
  return (
    <form
      role="rowgroup"
      data-quote-catalog-editor
      aria-label={
        replaceItem ? 'Sostituisci dal catalogo' : 'Aggiungi dal catalogo'
      }
      aria-busy={busy}
      onSubmit={async (event) => {
        event.preventDefault();
        if (disabled || busy || !selected || !complete) return;
        setBusy(true);
        try {
          if (await onAdd(selected, { siteId, vehicleId })) onClose();
        } finally {
          setBusy(false);
        }
      }}
    >
      <div
        role="row"
        className={`${quoteColumns} min-h-12 border-b bg-muted/20 py-1`}
      >
        <div role="cell" className="flex justify-end border-r pr-3">
          <BookOpen className="size-3.5 text-muted-foreground" />
        </div>
        <div role="cell" className="min-w-0 pl-2">
          <SearchableSelect
            id={`catalog-entry-${itemId}`}
            aria-label="Sottoriga dal catalogo"
            className="w-full"
            disabled={disabled || busy}
            value={selectedId}
            onValueChange={setSelectedId}
            options={[
              { value: '', label: 'Scegli dal catalogo', disabled: true },
              ...doc.catalog.subItems.map((item) => ({
                value: item.id,
                label: item.description,
              })),
            ]}
          />
        </div>
        <div role="cell" className="text-right text-sm tabular-nums">
          {selected?.kind === 'time' ? hours(selected.minutes) : ''}
        </div>
        <div role="cell" className="text-right text-sm tabular-nums">
          {selected?.kind === 'expense' ? eur(selected.amount) : ''}
        </div>
        <div role="cell" className="text-right text-sm text-muted-foreground" />
        <div role="cell" className="text-right text-sm text-muted-foreground" />
        <div role="cell" className="flex justify-end">
          <Button
            type="submit"
            size="icon-sm"
            disabled={disabled || busy || !complete}
            aria-label={
              replaceItem ? 'Sostituisci dal catalogo' : 'Aggiungi dal catalogo'
            }
            title={
              replaceItem ? 'Sostituisci dal catalogo' : 'Aggiungi dal catalogo'
            }
          >
            {busy ? <Spinner /> : <Check />}
          </Button>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            disabled={busy}
            aria-label="Annulla inserimento dal catalogo"
            title="Annulla"
            onClick={onClose}
          >
            <X />
          </Button>
        </div>
      </div>
      {selected?.kind === 'travel' ? (
        <div role="row">
          <div
            role="cell"
            aria-colspan={7}
            className="grid grid-cols-2 gap-3 border-b bg-muted/15 px-6 py-3"
          >
            <Field>
              <FieldLabel htmlFor={`catalog-site-${itemId}`}>Sede</FieldLabel>
              <SearchableSelect
                id={`catalog-site-${itemId}`}
                value={siteId}
                disabled={disabled || busy}
                onValueChange={setSiteId}
                options={[
                  { value: '', label: 'Scegli sede' },
                  ...siteOptions(doc.sites, quote.client),
                ]}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`catalog-vehicle-${itemId}`}>
                Veicolo
              </FieldLabel>
              <SearchableSelect
                id={`catalog-vehicle-${itemId}`}
                value={vehicleId}
                disabled={disabled || busy}
                onValueChange={setVehicleId}
                options={[
                  { value: '', label: 'Scegli veicolo' },
                  ...doc.vehicles.map((vehicle) => ({
                    value: vehicle.id,
                    label: vehicle.name,
                  })),
                ]}
              />
            </Field>
          </div>
        </div>
      ) : null}
    </form>
  );
}

// Only main rows use this selector. Subrow insertion keeps CatalogPickerEditor.
export function CatalogRowEditor({
  onTemplate,
  ...props
}: Omit<ComponentProps<typeof CatalogPickerEditor>, 'replaceItem'> & {
  onTemplate: ComponentProps<typeof InsertTemplateEditor>['onInsert'];
}) {
  return (
    <div role="row">
      <div role="cell" aria-colspan={7}>
        <Tabs
          defaultValue={
            props.doc.catalog.subItems.length ? 'subitems' : 'templates'
          }
          className="space-y-2 border-b py-2"
        >
          <TabsList className="mx-3" aria-label="Contenuto dal catalogo">
            <TabsTrigger
              value="subitems"
              disabled={!props.doc.catalog.subItems.length}
            >
              Voci riutilizzabili
            </TabsTrigger>
            <TabsTrigger
              value="templates"
              disabled={!props.doc.catalog.templates.length}
            >
              Template
            </TabsTrigger>
          </TabsList>
          <TabsContent value="subitems">
            <CatalogPickerEditor {...props} replaceItem />
          </TabsContent>
          <TabsContent value="templates">
            <InsertTemplateEditor
              doc={props.doc}
              quote={props.quote}
              disabled={props.disabled}
              onClose={props.onClose}
              onInsert={onTemplate}
              replaceItem
            />
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}

export function InsertTemplateEditor({
  replaceItem = false,
  singleRow = false,
  doc,
  quote,
  disabled,
  onClose,
  onInsert,
}: {
  replaceItem?: boolean;
  singleRow?: boolean;
  doc: CashDocument;
  quote: Quote;
  disabled: boolean;
  onClose: () => void;
  onInsert: (
    templateId: string,
    answers: TemplateAnswers,
    context: SharedTravel,
  ) => Promise<boolean>;
}) {
  const [templateId, setTemplateId] = useState('');
  const template = doc.catalog.templates.find(
    (entry) => entry.id === templateId,
  );
  const [answers, setAnswers] = useState<TemplateAnswers>(emptyAnswers);
  const [shared, setShared] = useState(() => quoteTravel(doc, quote));
  const [busy, setBusy] = useState(false);
  const env = quoteEnv(doc, quote);
  const config = template && configure(template, answers, env, shared);
  const problems = config?.problems() ?? [];
  const complete = Boolean(template?.items.length) && !problems.length;
  return (
    <section
      data-quote-template-editor
      aria-label={
        replaceItem ? 'Applica template alla riga' : 'Inserisci template'
      }
      aria-busy={busy}
      className="space-y-3 border-b bg-muted/10 py-3"
    >
      <div className="flex items-center gap-3 px-3">
        <h4 className="shrink-0 text-sm font-medium">
          {replaceItem ? 'Applica template alla riga' : 'Inserisci template'}
        </h4>
        {template ? (
          <span className="text-xs text-muted-foreground">
            Anteprima · da confermare
          </span>
        ) : null}
      </div>
      {replaceItem ? (
        <p className="px-3 text-sm text-muted-foreground">
          Tutti i dati tecnici e le varianti del template saranno riuniti in
          questa riga principale, che prenderà il nome del template. Prezzo
          scelto e posizione resteranno invariati.
        </p>
      ) : null}
      {singleRow ? (
        <p className="px-3 text-sm text-muted-foreground">
          Le voci del template saranno riunite in una sola riga principale, con
          tutte le relative varianti.
        </p>
      ) : null}
      <div className="px-3">
        <SearchableSelect
          className="max-w-md"
          id="quote-template-picker"
          aria-label="Template da inserire"
          value={templateId}
          disabled={disabled || busy}
          onValueChange={(id) => {
            setTemplateId(id);
            setAnswers(emptyAnswers());
          }}
          options={[
            { value: '', label: 'Scegli template', disabled: true },
            ...doc.catalog.templates.map((entry) => ({
              value: entry.id,
              label: entry.name,
              searchText: templateSearchText(entry),
            })),
          ]}
        />
      </div>
      {template && config ? (
        <TemplateConfigurator
          source={template}
          config={config}
          answers={answers}
          onAnswersChange={setAnswers}
          shared={shared}
          onSharedChange={setShared}
          env={env}
          rates={snapshotRates(quote.profileSnapshot)}
          problems={problems}
          disabled={disabled || busy}
        />
      ) : null}
      <div className="flex justify-end gap-2 px-3">
        <Button variant="outline" disabled={busy} onClick={onClose}>
          Annulla
        </Button>
        <Button
          disabled={disabled || !complete || busy}
          onClick={async () => {
            if (!template || !complete || disabled || busy) return;
            setBusy(true);
            try {
              if (await onInsert(template.id, answers, shared)) onClose();
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? <Spinner aria-hidden="true" /> : null}
          {busy
            ? replaceItem
              ? 'Applicazione…'
              : 'Inserimento…'
            : replaceItem
              ? 'Applica template alla riga'
              : singleRow
                ? 'Inserisci riga da template'
                : template
                  ? `Inserisci ${template.items.length} ${template.items.length === 1 ? 'voce' : 'voci'}`
                  : 'Inserisci template'}
        </Button>
      </div>
    </section>
  );
}

const quoteEnv = (doc: CashDocument, quote: Quote): TravelEnv => ({
  sites: doc.sites,
  vehicles: doc.vehicles,
  settings: doc.settings,
  mainSiteId: quote.mainSite?.sourceId,
  client: quote.client,
});
const quoteTravel = (doc: CashDocument, quote: Quote): SharedTravel => ({
  siteId: quote.mainSite?.sourceId ?? '',
  vehicleId: doc.settings.defaultVehicleId ?? '',
});

/**
 * Reconfigures a row's own copy of its template, together with the rows
 * inserted with it. Only trips that will be rebuilt need a site.
 */
export function ReconfigureEditor({
  item,
  rows,
  initialAnswers,
  doc,
  quote,
  disabled,
  onClose,
  onApply,
}: {
  item: QuoteItem;
  rows: QuoteItem[];
  initialAnswers: TemplateAnswers;
  doc: CashDocument;
  quote: Quote;
  disabled: boolean;
  onClose: () => void;
  onApply: (
    answers: TemplateAnswers,
    context: SharedTravel,
    force: boolean,
  ) => Promise<boolean>;
}) {
  const instance = item.instance!;
  const [answers, setAnswers] = useState(initialAnswers);
  const [shared, setShared] = useState(() => quoteTravel(doc, quote));
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const env = quoteEnv(doc, quote);
  const config = configure(
    instance,
    answers,
    env,
    shared,
    rows.flatMap((row) => row.instance!.itemIds),
  );
  const plans = rows.map((row) => planReconfiguration(row, answers));
  const problems = config.problems(
    plans.flatMap((plan) =>
      plan.create.filter((leaf) => leaf.step.kind === 'travel'),
    ),
  );
  const warnings = plans.flatMap((plan) => plan.warnings);
  const changed = JSON.stringify(answers) !== JSON.stringify(instance.answers);
  const apply = async () => {
    setBusy(true);
    try {
      if (await onApply(answers, shared, true)) onClose();
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  };
  return (
    <section
      data-quote-configure-editor
      aria-label={`Configura ${item.name || 'la voce'}`}
      aria-busy={busy}
      className="space-y-3 border-b bg-muted/10 py-3"
    >
      <div className="flex items-center gap-3 px-3">
        <h4 className="shrink-0 text-sm font-medium">Configura</h4>
        <span className="text-xs text-muted-foreground">
          {rows.length > 1
            ? `Vale per le ${rows.length} voci inserite insieme · `
            : ''}
          Si ricalcolano solo le sottovoci interessate
        </span>
      </div>
      <TemplateConfigurator
        source={instance}
        config={config}
        answers={answers}
        onAnswersChange={setAnswers}
        shared={shared}
        onSharedChange={setShared}
        env={env}
        rates={snapshotRates(quote.profileSnapshot)}
        problems={problems}
        disabled={disabled || busy}
      />
      <div className="flex justify-end gap-2 px-3">
        <Button variant="outline" disabled={busy} onClick={onClose}>
          Annulla
        </Button>
        <Button
          disabled={disabled || busy || !changed || problems.length > 0}
          onClick={() => {
            if (warnings.length) setConfirming(true);
            else void apply();
          }}
        >
          {busy ? <Spinner aria-hidden="true" /> : null}
          {busy ? 'Applicazione…' : 'Applica configurazione'}
        </Button>
      </div>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Perdere le modifiche manuali?</AlertDialogTitle>
            <AlertDialogDescription>
              Queste sottovoci modificate a mano non servono più con la nuova
              configurazione. Le altre restano invariate.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <ul className="space-y-1 text-sm">
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
          <AlertDialogFooter>
            <AlertDialogCancel>Annulla</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={busy}
              onClick={() => void apply()}
            >
              Applica comunque
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
