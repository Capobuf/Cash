import {
  ArrowDown,
  ArrowUp,
  CircleAlert,
  Copy,
  Plus,
  Trash2,
} from 'lucide-react';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { parseDecimalInput } from '../../../domain/decimal';
import { parseDuration } from '../../../domain/duration';
import {
  meta,
  ok,
  touch,
  type ChoiceStep,
  type ConditionRule,
  type ConditionStep,
  type Result,
  type Site,
  type SiteRef,
  type Template,
  type TemplateItem,
  type TemplateParameter,
  type TemplateReference,
  type TemplateStep,
  type TravelStep,
  type ValueSource,
  type Vehicle,
  type VehicleRef,
} from '../../../domain/model';
import {
  addVoce,
  dependentConditions,
  findStep,
  precedingQuestions,
  replaceStep,
  updateVoce,
  usages,
} from '../../../domain/template-editing';
import { flattenSteps } from '../../../domain/template-steps';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { SearchableSelect, SelectField } from '@/components/ui/selection-field';
import { Switch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { decimalInputValue, hours, moneyInputValue } from '@/lib/format';
import { siteOptions } from '@/lib/site-options';
import type { TemplateEditor } from '@/hooks/use-template-editor';
import { blockKinds, stepTitle } from './template-blocks';

export interface ConfirmRequest {
  title: string;
  description: string;
  action: string;
  onConfirm: () => void;
}

/** Segmented control, the same look as the filters in Movimenti. */
export function Segmented({
  value,
  onChange,
  items,
  ...props
}: Omit<
  ComponentProps<typeof ToggleGroup>,
  'value' | 'onValueChange' | 'onChange'
> & {
  value: string;
  onChange: (value: string) => void;
  items: { value: string; label: ReactNode; disabled?: boolean }[];
}) {
  return (
    <ToggleGroup
      size="sm"
      spacing={0.5}
      className="rounded-lg bg-muted p-0.5 [&>*]:text-muted-foreground [&>*]:hover:bg-transparent [&>*]:aria-pressed:bg-background [&>*]:aria-pressed:text-foreground [&>*]:aria-pressed:shadow-sm dark:[&>*]:aria-pressed:bg-input/30"
      value={[value]}
      onValueChange={([next]) => {
        // A segmented control always keeps one choice.
        if (next) onChange(next);
      }}
      {...props}
    >
      {items.map((item) => (
        <ToggleGroupItem
          key={item.value}
          value={item.value}
          disabled={item.disabled}
        >
          {item.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/**
 * A text field holding a parsed value: the text is kept while it does not
 * parse, and replaced only when the value changes from outside (undo).
 */
export function CommitField<T>({
  id,
  label,
  value,
  format,
  parse,
  onCommit,
  description,
  ...input
}: Omit<ComponentProps<typeof Input>, 'value' | 'onChange'> & {
  id: string;
  label: string;
  value: T;
  format: (value: T) => string;
  parse: (text: string) => Result<T>;
  onCommit: (value: T) => void;
  description?: string;
}) {
  const [text, setText] = useState(() => format(value));
  const [seen, setSeen] = useState(value);
  const [error, setError] = useState<string>();
  if (!Object.is(value, seen)) {
    setSeen(value);
    const current = parse(text);
    if (!current.ok || current.value !== value) {
      setText(format(value));
      setError(undefined);
    }
  }
  return (
    <Field data-invalid={Boolean(error) || undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        value={text}
        aria-invalid={Boolean(error) || undefined}
        onChange={(event) => {
          setText(event.target.value);
          const parsed = parse(event.target.value);
          setError(parsed.ok ? undefined : parsed.error.message);
          if (parsed.ok && parsed.value !== value) {
            setSeen(parsed.value);
            onCommit(parsed.value);
          }
        }}
        {...input}
      />
      {error ? (
        <FieldDescription className="text-destructive">
          {error}
        </FieldDescription>
      ) : description ? (
        <FieldDescription>{description}</FieldDescription>
      ) : null}
    </Field>
  );
}

export const minutesField = {
  format: (minutes: number | undefined) =>
    minutes && minutes > 0 ? hours(minutes) : '',
  placeholder: 'es. 1h 30m',
};
const parseMinutes = (text: string): Result<number> =>
  text.trim() ? parseDuration(text) : ok(0);
export const parseOptionalMinutes = (
  text: string,
): Result<number | undefined> =>
  text.trim() ? parseDuration(text) : ok(undefined);
const parseMoney = (text: string): Result<string> =>
  text.trim() ? parseDecimalInput(decimalInputValue(text), 2) : ok('');
export const parseOptionalMoney = (text: string): Result<string | undefined> =>
  text.trim() ? parseDecimalInput(decimalInputValue(text), 2) : ok(undefined);
const parseOptionalKm = (text: string): Result<string | undefined> =>
  text.trim() ? parseDecimalInput(decimalInputValue(text), 1) : ok(undefined);

function TextField({
  id,
  label,
  value,
  onChange,
  description,
  ...input
}: Omit<ComponentProps<typeof Input>, 'value' | 'onChange'> & {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  description?: string;
}) {
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        {...input}
      />
      {description ? <FieldDescription>{description}</FieldDescription> : null}
    </Field>
  );
}

function SwitchField({
  id,
  label,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <Field orientation="horizontal">
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
    </Field>
  );
}

const replaceEntry = <T extends { id: string; updatedAt: string }>(
  list: T[],
  entry: T,
) => list.map((item) => (item.id === entry.id ? touch({ ...entry }) : item));

const usageLabel = (count: number) =>
  count === 0
    ? 'Non usato'
    : count === 1
      ? 'Usato da 1 blocco'
      : `Condiviso da ${count} blocchi`;

export function TemplateProperties({
  editor,
  sites,
  vehicles,
  onDuplicate,
  onDelete,
  confirm,
}: {
  editor: TemplateEditor;
  sites: Site[];
  vehicles: Vehicle[];
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  confirm: (request: ConfirmRequest) => void;
}) {
  const { draft, selectedId } = editor;
  const step = selectedId ? findStep(draft, selectedId) : undefined;
  const voce =
    !step && draft.items.length > 1
      ? draft.items.find((item) => item.id === selectedId)
      : undefined;
  const ownId = step?.id ?? voce?.id;
  const issues = editor.issues.filter((issue) => issue.id === ownId);
  const Icon = step ? blockKinds[step.kind].icon : undefined;
  const title = step ? blockKinds[step.kind].label : voce ? 'Voce' : 'Template';
  return (
    <aside
      aria-label="Proprietà"
      className="flex min-h-0 flex-col rounded-xl border bg-card"
    >
      <div className="flex items-center gap-2 border-b px-4 py-3">
        {Icon ? <Icon className="size-4 text-muted-foreground" /> : null}
        <h2 className="text-sm font-semibold">{title}</h2>
        {step ? (
          <div className="ml-auto flex gap-1">
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Duplica blocco"
              title="Duplica"
              onClick={() => onDuplicate(step.id)}
            >
              <Copy />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Elimina blocco"
              title="Elimina"
              onClick={() => onDelete(step.id)}
            >
              <Trash2 />
            </Button>
          </div>
        ) : null}
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <div className="space-y-5 p-4">
          {issues.length ? (
            <ul className="space-y-1 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
              {issues.map((issue) => (
                <li key={issue.message} className="flex gap-2">
                  <CircleAlert className="mt-0.5 size-4 shrink-0" />
                  {issue.message}
                </li>
              ))}
            </ul>
          ) : null}
          {step ? (
            <StepFields
              key={step.id}
              step={step}
              editor={editor}
              sites={sites}
              vehicles={vehicles}
              confirm={confirm}
            />
          ) : voce ? (
            <VoceFields
              key={voce.id}
              voce={voce}
              editor={editor}
              onDelete={() => onDelete(voce.id)}
            />
          ) : (
            <TemplateFields editor={editor} sites={sites} vehicles={vehicles} />
          )}
        </div>
      </ScrollArea>
    </aside>
  );
}

function TemplateFields({
  editor,
  sites,
  vehicles,
}: {
  editor: TemplateEditor;
  sites: Site[];
  vehicles: Vehicle[];
}) {
  const { draft } = editor;
  const [only] = draft.items.length === 1 ? draft.items : [];
  return (
    <FieldGroup>
      <TextField
        id="template-name"
        label="Nome template"
        value={draft.name}
        placeholder="es. Fornitura e configurazione PC"
        autoFocus={!draft.name}
        description="Le modifiche valgono solo per i preventivi creati dopo il salvataggio."
        onChange={(name) =>
          editor.apply((t) => {
            const next = touch({ ...t, name });
            // The implicit voce follows the template name until renamed.
            if (t.items.length === 1 && t.items[0]!.name === t.name)
              next.items = [touch({ ...t.items[0]!, name })];
            return next;
          }, 'template-name')
        }
      />
      {only ? (
        <VoceFields voce={only} editor={editor} implicit />
      ) : (
        <FieldSet>
          <FieldLegend variant="label">Voci</FieldLegend>
          <div className="space-y-1">
            {draft.items.map((item, index) => (
              <Button
                key={item.id}
                variant="ghost"
                className="w-full justify-start"
                onClick={() => editor.select(item.id)}
              >
                {item.name.trim() || `Voce ${index + 1}`}
              </Button>
            ))}
          </div>
        </FieldSet>
      )}
      <Button
        variant="outline"
        size="sm"
        className="self-start"
        onClick={() => {
          const item: TemplateItem = { ...meta(), name: '', steps: [] };
          editor.apply((t) => addVoce(t, item));
          editor.select(item.id);
        }}
      >
        <Plus />
        Aggiungi voce
      </Button>
      {draft.parameters.length ? (
        <FieldSet>
          <FieldLegend variant="label">Valori da chiedere</FieldLegend>
          {draft.parameters.map((parameter) => (
            <EntryCard
              key={parameter.id}
              usage={usages(draft, parameter.id).length}
              onDelete={() =>
                editor.apply((t) =>
                  touch({
                    ...t,
                    parameters: t.parameters.filter(
                      (entry) => entry.id !== parameter.id,
                    ),
                  }),
                )
              }
            >
              <ParameterFields parameter={parameter} editor={editor} />
            </EntryCard>
          ))}
        </FieldSet>
      ) : null}
      {draft.references.length ? (
        <FieldSet>
          <FieldLegend variant="label">Riferimenti</FieldLegend>
          {draft.references.map((reference) => (
            <EntryCard
              key={reference.id}
              usage={usages(draft, reference.id).length}
              onDelete={() =>
                editor.apply((t) =>
                  touch({
                    ...t,
                    references: t.references.filter(
                      (entry) => entry.id !== reference.id,
                    ),
                  }),
                )
              }
            >
              <ReferenceFields
                reference={reference}
                editor={editor}
                sites={sites}
                vehicles={vehicles}
              />
            </EntryCard>
          ))}
        </FieldSet>
      ) : null}
    </FieldGroup>
  );
}

function EntryCard({
  usage,
  onDelete,
  children,
}: {
  usage: number;
  onDelete: () => void;
  children: ReactNode;
}) {
  return (
    <div className="space-y-3 rounded-lg border p-3">
      {children}
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        {usageLabel(usage)}
        <Button
          size="xs"
          variant="ghost"
          disabled={usage > 0}
          title={
            usage > 0 ? 'Prima scollegalo dai blocchi che lo usano' : undefined
          }
          onClick={onDelete}
        >
          <Trash2 />
          Elimina
        </Button>
      </div>
    </div>
  );
}

function VoceFields({
  voce,
  editor,
  implicit = false,
  onDelete,
}: {
  voce: TemplateItem;
  editor: TemplateEditor;
  implicit?: boolean;
  onDelete?: () => void;
}) {
  const set = (next: TemplateItem, key?: string) =>
    editor.apply((t) => updateVoce(t, next), key);
  const price = voce.referencePrice;
  const setPrice = (amount = '', period = '') =>
    set(
      amount || period
        ? { ...voce, referencePrice: { amount, period } }
        : (({ referencePrice: _, ...rest }) => rest)(voce),
      `${voce.id}:price`,
    );
  return (
    <FieldGroup>
      <TextField
        id={`voce-name-${voce.id}`}
        label="Nome nel preventivo"
        value={voce.name}
        placeholder="es. Configurazione PC"
        description={
          implicit
            ? 'Nome della riga creata nel preventivo.'
            : 'Ogni voce diventa una riga del preventivo.'
        }
        onChange={(name) => set({ ...voce, name }, `${voce.id}:name`)}
      />
      <FieldSet>
        <FieldLegend variant="label">Prezzo storico di riferimento</FieldLegend>
        <div className="grid grid-cols-2 gap-3">
          <CommitField
            id={`voce-price-${voce.id}`}
            label="Importo"
            inputMode="decimal"
            placeholder="0,00"
            value={price?.amount || undefined}
            format={(amount) => moneyInputValue(amount)}
            parse={parseOptionalMoney}
            onCommit={(amount) => setPrice(amount, price?.period)}
          />
          <TextField
            id={`voce-period-${voce.id}`}
            label="Mese"
            type="month"
            value={price?.period ?? ''}
            onChange={(period) => setPrice(price?.amount, period)}
          />
        </div>
      </FieldSet>
      {onDelete ? (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onClick={onDelete}
        >
          <Trash2 />
          Elimina voce
        </Button>
      ) : null}
    </FieldGroup>
  );
}

function ParameterFields({
  parameter,
  editor,
}: {
  parameter: TemplateParameter;
  editor: TemplateEditor;
}) {
  const set = (next: TemplateParameter, key?: string) =>
    editor.apply(
      (t) => touch({ ...t, parameters: replaceEntry(t.parameters, next) }),
      key,
    );
  return (
    <FieldGroup className="gap-3">
      <TextField
        id={`parameter-label-${parameter.id}`}
        label="Domanda nel preventivo"
        value={parameter.label}
        placeholder={
          parameter.type === 'minutes' ? 'es. Durata' : 'es. Costo del PC'
        }
        onChange={(label) =>
          set({ ...parameter, label }, `${parameter.id}:label`)
        }
      />
      {parameter.type === 'minutes' ? (
        <CommitField
          id={`parameter-default-${parameter.id}`}
          label="Valore predefinito (facoltativo)"
          value={parameter.defaultValue}
          {...minutesField}
          parse={parseOptionalMinutes}
          onCommit={(defaultValue) =>
            set(
              defaultValue === undefined
                ? (({ defaultValue: _, ...rest }) => rest)(parameter)
                : { ...parameter, defaultValue },
              `${parameter.id}:default`,
            )
          }
        />
      ) : (
        <CommitField
          id={`parameter-default-${parameter.id}`}
          label="Valore predefinito (facoltativo)"
          inputMode="decimal"
          placeholder="0,00"
          value={parameter.defaultValue}
          format={(amount) => moneyInputValue(amount)}
          parse={parseOptionalMoney}
          onCommit={(defaultValue) =>
            set(
              defaultValue === undefined
                ? (({ defaultValue: _, ...rest }) => rest)(parameter)
                : { ...parameter, defaultValue },
              `${parameter.id}:default`,
            )
          }
        />
      )}
      <SwitchField
        id={`parameter-required-${parameter.id}`}
        label="Obbligatorio nel preventivo"
        checked={parameter.required}
        onChange={(required) => set({ ...parameter, required })}
      />
    </FieldGroup>
  );
}

const siteDefaults = [
  { value: 'default_departure', label: 'Sede di partenza predefinita' },
  { value: 'quote_main_site', label: 'Sede principale del preventivo' },
];

/** Encodes a site or vehicle choice as a select value. */
const encodeRef = (ref?: SiteRef | VehicleRef) =>
  !ref
    ? 'context'
    : ref.kind === 'site'
      ? `site:${ref.siteId}`
      : ref.kind === 'vehicle'
        ? `vehicle:${ref.vehicleId}`
        : ref.kind === 'reference'
          ? `reference:${ref.referenceId}`
          : ref.kind;

function decodeSite(value: string): SiteRef | undefined {
  if (value === 'context' || value === 'none') return undefined;
  if (value.startsWith('site:'))
    return { kind: 'site', siteId: value.slice(5) };
  if (value.startsWith('reference:'))
    return { kind: 'reference', referenceId: value.slice(10) };
  return { kind: value as 'default_departure' | 'quote_main_site' };
}
function decodeVehicle(value: string): VehicleRef | undefined {
  if (value === 'context' || value === 'none') return undefined;
  if (value.startsWith('vehicle:'))
    return { kind: 'vehicle', vehicleId: value.slice(8) };
  if (value.startsWith('reference:'))
    return { kind: 'reference', referenceId: value.slice(10) };
  return { kind: 'default' };
}

/** Sites a template may name: only those without a client (templates have no client). */
function siteChoices(sites: Site[], current?: string) {
  const options = siteOptions(sites).map((option) => ({
    ...option,
    group: 'Sedi registrate',
  }));
  if (current && !sites.some((site) => site.id === current))
    options.push({
      value: `site:${current}`,
      label: 'Sede non più disponibile',
      group: 'Sedi registrate',
    });
  return options.map((option) =>
    option.value.startsWith('site:')
      ? option
      : { ...option, value: `site:${option.value}` },
  );
}

function vehicleChoices(vehicles: Vehicle[], current?: string) {
  const options = vehicles.map((vehicle) => ({
    value: `vehicle:${vehicle.id}`,
    label: vehicle.name,
    group: 'Veicoli',
  }));
  if (current && !vehicles.some((vehicle) => vehicle.id === current))
    options.push({
      value: `vehicle:${current}`,
      label: 'Veicolo non più disponibile',
      group: 'Veicoli',
    });
  return options;
}

function ReferenceFields({
  reference,
  editor,
  sites,
  vehicles,
}: {
  reference: TemplateReference;
  editor: TemplateEditor;
  sites: Site[];
  vehicles: Vehicle[];
}) {
  const set = (next: TemplateReference, key?: string) =>
    editor.apply(
      (t) => touch({ ...t, references: replaceEntry(t.references, next) }),
      key,
    );
  return (
    <FieldGroup className="gap-3">
      <TextField
        id={`reference-label-${reference.id}`}
        label={
          reference.kind === 'site' ? 'Nome del luogo' : 'Nome del veicolo'
        }
        value={reference.label}
        placeholder={
          reference.kind === 'site' ? 'es. Fornitore' : 'es. Furgone'
        }
        description="Si sceglie una volta nel preventivo e vale per tutti i blocchi che lo usano."
        onChange={(label) =>
          set({ ...reference, label }, `${reference.id}:label`)
        }
      />
      <Field>
        <FieldLabel htmlFor={`reference-default-${reference.id}`}>
          Predefinito (facoltativo)
        </FieldLabel>
        {reference.kind === 'site' ? (
          <SearchableSelect
            id={`reference-default-${reference.id}`}
            value={
              reference.defaultSite ? encodeRef(reference.defaultSite) : 'none'
            }
            options={[
              { value: 'none', label: 'Da scegliere nel preventivo' },
              ...siteDefaults,
              ...siteChoices(
                sites,
                reference.defaultSite?.kind === 'site'
                  ? reference.defaultSite.siteId
                  : undefined,
              ),
            ]}
            onValueChange={(value) => {
              const { defaultSite: _, ...rest } = reference;
              const site = decodeSite(value);
              set(
                site && site.kind !== 'reference'
                  ? { ...rest, defaultSite: site }
                  : rest,
              );
            }}
          />
        ) : (
          <SearchableSelect
            id={`reference-default-${reference.id}`}
            value={
              reference.defaultVehicle
                ? encodeRef(reference.defaultVehicle)
                : 'none'
            }
            options={[
              { value: 'none', label: 'Da scegliere nel preventivo' },
              { value: 'default', label: 'Veicolo predefinito' },
              ...vehicleChoices(
                vehicles,
                reference.defaultVehicle?.kind === 'vehicle'
                  ? reference.defaultVehicle.vehicleId
                  : undefined,
              ),
            ]}
            onValueChange={(value) => {
              const { defaultVehicle: _, ...rest } = reference;
              const vehicle = decodeVehicle(value);
              set(
                vehicle && vehicle.kind !== 'reference'
                  ? { ...rest, defaultVehicle: vehicle }
                  : rest,
              );
            }}
          />
        )}
      </Field>
    </FieldGroup>
  );
}

function StepFields({
  step,
  editor,
  sites,
  vehicles,
  confirm,
}: {
  step: TemplateStep;
  editor: TemplateEditor;
  sites: Site[];
  vehicles: Vehicle[];
  confirm: (request: ConfirmRequest) => void;
}) {
  const set = (next: TemplateStep, key?: string) =>
    editor.apply((t) => replaceStep(t, next), key);
  const nameField = (label: string, placeholder: string) =>
    'name' in step ? (
      <TextField
        id={`step-name-${step.id}`}
        label={label}
        value={step.name}
        placeholder={placeholder}
        autoFocus={!step.name}
        onChange={(name) => set({ ...step, name }, `${step.id}:name`)}
      />
    ) : null;
  switch (step.kind) {
    case 'time':
    case 'expense':
      return (
        <FieldGroup>
          <TextField
            id={`step-description-${step.id}`}
            label="Descrizione"
            value={step.description}
            placeholder={
              step.kind === 'time'
                ? 'es. Configurazione iniziale'
                : 'es. Acquisto PC'
            }
            autoFocus={!step.description}
            onChange={(description) =>
              set({ ...step, description }, `${step.id}:description`)
            }
          />
          <ValueSourceField step={step} editor={editor} />
        </FieldGroup>
      );
    case 'travel':
      return (
        <TravelFields
          step={step}
          editor={editor}
          sites={sites}
          vehicles={vehicles}
        />
      );
    case 'group':
      return (
        <FieldGroup>
          {nameField('Nome della fase', 'es. Approvvigionamento')}
          <FieldDescription>
            Organizza i passaggi in una fase operativa: non crea una riga nel
            preventivo.
          </FieldDescription>
        </FieldGroup>
      );
    case 'optional':
      return (
        <FieldGroup>
          {nameField('Domanda', 'es. Applicazioni di base')}
          <SwitchField
            id={`optional-default-${step.id}`}
            label="Incluso per impostazione predefinita"
            checked={step.defaultIncluded}
            onChange={(defaultIncluded) => set({ ...step, defaultIncluded })}
          />
          <FieldDescription>
            I passaggi dentro l’opzionale valgono solo se viene incluso.
          </FieldDescription>
        </FieldGroup>
      );
    case 'choice':
      return (
        <ChoiceFields
          step={step}
          set={set}
          editor={editor}
          confirm={confirm}
          nameField={nameField('Domanda', 'es. Gestione cliente')}
        />
      );
    case 'condition':
      return (
        <ConditionFields
          step={step}
          set={set}
          template={editor.draft}
          nameField={nameField('Nome', 'es. Se serve il trasferimento dati')}
        />
      );
  }
}

function ValueSourceField({
  step,
  editor,
}: {
  step: Extract<TemplateStep, { kind: 'time' | 'expense' }>;
  editor: TemplateEditor;
}) {
  const type = step.kind === 'time' ? 'minutes' : 'amount';
  const source: ValueSource<unknown> =
    step.kind === 'time' ? step.minutes : step.amount;
  const label = step.kind === 'time' ? 'Durata' : 'Importo';
  const withSource = (next: ValueSource<number> | ValueSource<string>) =>
    (step.kind === 'time'
      ? { ...step, minutes: next as ValueSource<number> }
      : { ...step, amount: next as ValueSource<string> }) as TemplateStep;
  const compatible = editor.draft.parameters.filter(
    (parameter) => parameter.type === type,
  );
  const parameter =
    'parameterId' in source
      ? editor.draft.parameters.find((entry) => entry.id === source.parameterId)
      : undefined;
  const link = (parameterId: string) =>
    editor.apply((t) => replaceStep(t, withSource({ parameterId })));
  const create = () => {
    const created = {
      ...meta(),
      type,
      label: step.description.trim() || label,
      required: true,
    } as TemplateParameter;
    editor.apply((t) =>
      replaceStep(
        touch({ ...t, parameters: [...t.parameters, created] }),
        withSource({ parameterId: created.id }),
      ),
    );
  };
  return (
    <FieldSet>
      <FieldLegend variant="label">{label}</FieldLegend>
      <Segmented
        aria-label={`Origine ${label.toLocaleLowerCase('it')}`}
        value={'parameterId' in source ? 'parameter' : 'fixed'}
        items={[
          { value: 'fixed', label: 'Valore fisso' },
          { value: 'parameter', label: 'Da chiedere nel preventivo' },
        ]}
        onChange={(value) => {
          if (value === 'fixed')
            editor.apply((t) =>
              replaceStep(
                t,
                withSource(type === 'minutes' ? { value: 0 } : { value: '' }),
              ),
            );
          else if (compatible[0]) link(compatible[0].id);
          else create();
        }}
      />
      {'value' in source ? (
        step.kind === 'time' && 'value' in step.minutes ? (
          <CommitField
            id={`step-minutes-${step.id}`}
            label="Durata"
            value={step.minutes.value}
            {...minutesField}
            parse={parseMinutes}
            description="Minuti oppure ore e minuti."
            onCommit={(value) =>
              editor.apply(
                (t) => replaceStep(t, withSource({ value })),
                `${step.id}:value`,
              )
            }
          />
        ) : step.kind === 'expense' && 'value' in step.amount ? (
          <CommitField
            id={`step-amount-${step.id}`}
            label="Importo"
            inputMode="decimal"
            placeholder="0,00"
            value={step.amount.value}
            format={(amount) => moneyInputValue(amount)}
            parse={parseMoney}
            onCommit={(value) =>
              editor.apply(
                (t) => replaceStep(t, withSource({ value })),
                `${step.id}:value`,
              )
            }
          />
        ) : null
      ) : (
        <>
          <Field>
            <FieldLabel htmlFor={`step-parameter-${step.id}`}>
              Valore da chiedere
            </FieldLabel>
            <SelectField
              id={`step-parameter-${step.id}`}
              value={parameter?.id ?? ''}
              options={[
                ...compatible.map((entry) => ({
                  value: entry.id,
                  label: entry.label.trim() || 'Senza nome',
                })),
                { value: 'new', label: 'Nuovo valore da chiedere' },
              ]}
              onValueChange={(value) =>
                value === 'new' ? create() : link(value)
              }
            />
          </Field>
          {parameter ? (
            <div className="space-y-2 rounded-lg border p-3">
              <ParameterFields parameter={parameter} editor={editor} />
              <p className="text-xs text-muted-foreground">
                {usageLabel(usages(editor.draft, parameter.id).length)}
              </p>
            </div>
          ) : null}
        </>
      )}
    </FieldSet>
  );
}

function TravelFields({
  step,
  editor,
  sites,
  vehicles,
}: {
  step: TravelStep;
  editor: TemplateEditor;
  sites: Site[];
  vehicles: Vehicle[];
}) {
  const set = (next: TravelStep, key?: string) =>
    editor.apply((t) => replaceStep(t, next), key);
  const references = (kind: TemplateReference['kind']) =>
    editor.draft.references
      .filter((entry) => entry.kind === kind)
      .map((entry) => ({
        value: `reference:${entry.id}`,
        label: entry.label.trim() || 'Riferimento senza nome',
        group: 'Riferimenti del template',
      }));
  const newReference = {
    value: 'new',
    label: 'Nuovo riferimento…',
    group: 'Riferimenti del template',
  };
  const endpoint = (
    field: 'departure' | 'destination' | 'vehicle',
    value: string,
  ) => {
    const kind = field === 'vehicle' ? 'vehicle' : 'site';
    const created =
      value === 'new'
        ? ({ ...meta(), kind, label: '' } as TemplateReference)
        : undefined;
    const ref = created
      ? { kind: 'reference' as const, referenceId: created.id }
      : kind === 'site'
        ? decodeSite(value)
        : decodeVehicle(value);
    const { [field]: _, ...rest } = step;
    const next = (ref ? { ...rest, [field]: ref } : rest) as TravelStep;
    editor.apply((t) =>
      replaceStep(
        created ? touch({ ...t, references: [...t.references, created] }) : t,
        next,
      ),
    );
  };
  const linked = [step.departure, step.destination, step.vehicle]
    .map((ref) =>
      ref?.kind === 'reference'
        ? editor.draft.references.find((entry) => entry.id === ref.referenceId)
        : undefined,
    )
    .filter(
      (entry, index, all): entry is TemplateReference =>
        Boolean(entry) && all.indexOf(entry) === index,
    );
  const siteField = (field: 'departure' | 'destination', label: string) => (
    <Field>
      <FieldLabel htmlFor={`travel-${field}-${step.id}`}>{label}</FieldLabel>
      <SearchableSelect
        id={`travel-${field}-${step.id}`}
        value={encodeRef(step[field])}
        options={[
          { value: 'context', label: 'Dal contesto del preventivo' },
          ...siteDefaults,
          ...siteChoices(
            sites,
            step[field]?.kind === 'site' ? step[field].siteId : undefined,
          ),
          ...references('site'),
          newReference,
        ]}
        onValueChange={(value) => endpoint(field, value)}
      />
    </Field>
  );
  return (
    <FieldGroup>
      <TextField
        id={`step-description-${step.id}`}
        label="Descrizione (facoltativa)"
        value={step.description}
        placeholder="es. Ritiro computer"
        onChange={(description) =>
          set({ ...step, description }, `${step.id}:description`)
        }
      />
      {siteField('departure', 'Partenza')}
      {siteField('destination', 'Destinazione')}
      <Field>
        <FieldLabel htmlFor={`travel-vehicle-${step.id}`}>Veicolo</FieldLabel>
        <SearchableSelect
          id={`travel-vehicle-${step.id}`}
          value={encodeRef(step.vehicle)}
          options={[
            { value: 'context', label: 'Dal contesto del preventivo' },
            { value: 'default', label: 'Veicolo predefinito' },
            ...vehicleChoices(
              vehicles,
              step.vehicle?.kind === 'vehicle'
                ? step.vehicle.vehicleId
                : undefined,
            ),
            ...references('vehicle'),
            newReference,
          ]}
          onValueChange={(value) => endpoint('vehicle', value)}
        />
      </Field>
      {linked.map((reference) => (
        <div key={reference.id} className="space-y-2 rounded-lg border p-3">
          <ReferenceFields
            reference={reference}
            editor={editor}
            sites={sites}
            vehicles={vehicles}
          />
          <p className="text-xs text-muted-foreground">
            {usageLabel(usages(editor.draft, reference.id).length)}
          </p>
        </div>
      ))}
      <SwitchField
        id={`travel-roundtrip-${step.id}`}
        label="Andata e ritorno"
        checked={step.roundTrip}
        onChange={(roundTrip) => set({ ...step, roundTrip })}
      />
      <CommitField
        id={`travel-occurrences-${step.id}`}
        label="Occorrenze"
        type="number"
        min={1}
        step={1}
        value={step.occurrences}
        format={String}
        parse={(text) =>
          /^\d+$/.test(text.trim()) && Number(text) > 0
            ? ok(Number(text))
            : {
                ok: false,
                error: {
                  code: 'VALIDATION',
                  message: 'Inserisci un numero intero maggiore di zero.',
                },
              }
        }
        onCommit={(occurrences) =>
          set({ ...step, occurrences }, `${step.id}:occurrences`)
        }
      />
      <div className="grid grid-cols-2 gap-3">
        <CommitField
          id={`travel-distance-${step.id}`}
          label="Distanza manuale/occ."
          inputMode="decimal"
          placeholder="km"
          value={step.distanceKmPerOccurrence}
          format={(value) => value?.replace('.', ',') ?? ''}
          parse={parseOptionalKm}
          onCommit={(distanceKmPerOccurrence) => {
            const { distanceKmPerOccurrence: _, ...rest } = step;
            set(
              distanceKmPerOccurrence === undefined
                ? rest
                : { ...rest, distanceKmPerOccurrence },
              `${step.id}:distance`,
            );
          }}
        />
        <CommitField
          id={`travel-minutes-${step.id}`}
          label="Tempo manuale/occ."
          value={step.travelMinutesPerOccurrence}
          {...minutesField}
          placeholder="es. 45m"
          parse={parseOptionalMinutes}
          onCommit={(travelMinutesPerOccurrence) => {
            const { travelMinutesPerOccurrence: _, ...rest } = step;
            set(
              travelMinutesPerOccurrence === undefined
                ? rest
                : { ...rest, travelMinutesPerOccurrence },
              `${step.id}:travel-minutes`,
            );
          }}
        />
      </div>
      <FieldDescription>
        Senza valori manuali, distanza e tempo si calcolano nel preventivo.
      </FieldDescription>
    </FieldGroup>
  );
}

function ChoiceFields({
  step,
  set,
  editor,
  confirm,
  nameField,
}: {
  step: ChoiceStep;
  set: (next: TemplateStep, key?: string) => void;
  editor: TemplateEditor;
  confirm: (request: ConfirmRequest) => void;
  nameField: ReactNode;
}) {
  const setOption = (
    index: number,
    patch: Partial<ChoiceStep['options'][number]>,
    key?: string,
  ) =>
    set(
      {
        ...step,
        options: step.options.map((option, at) =>
          at === index ? touch({ ...option, ...patch }) : option,
        ),
      },
      key,
    );
  const moveOption = (index: number, delta: -1 | 1) => {
    const options = [...step.options];
    const [moved] = options.splice(index, 1);
    options.splice(index + delta, 0, moved!);
    set({ ...step, options });
  };
  const removeOption = (index: number) => {
    const option = step.options[index]!;
    const remove = () =>
      set({
        ...step,
        options: step.options.filter((_, at) => at !== index),
        defaultOptionIds: step.defaultOptionIds.filter(
          (id) => id !== option.id,
        ),
      });
    const ids = new Set([
      option.id,
      ...flattenSteps(option.steps).flatMap((entry) => [
        entry.id,
        ...(entry.kind === 'choice'
          ? entry.options.map((child) => child.id)
          : []),
      ]),
    ]);
    const dependents = dependentConditions(editor.draft, ids, step);
    if (!option.steps.length && !dependents.length) remove();
    else
      confirm({
        title: `Eliminare l’opzione “${option.name.trim() || index + 1}”?`,
        description: [
          option.steps.length
            ? `Verranno eliminati anche i ${flattenSteps(option.steps).length} passaggi al suo interno.`
            : '',
          dependents.length
            ? `Queste condizioni andranno corrette: ${dependents.map(stepTitle).join(', ')}.`
            : '',
        ]
          .filter(Boolean)
          .join(' '),
        action: 'Elimina opzione',
        onConfirm: remove,
      });
  };
  return (
    <FieldGroup>
      {nameField}
      <Field>
        <FieldLabel>Modalità</FieldLabel>
        <Segmented
          aria-label="Modalità della scelta"
          value={step.mode}
          items={[
            { value: 'single', label: 'Una sola opzione' },
            { value: 'multiple', label: 'Più opzioni' },
          ]}
          onChange={(mode) =>
            set({
              ...step,
              mode: mode as ChoiceStep['mode'],
              defaultOptionIds:
                mode === 'single'
                  ? step.defaultOptionIds.slice(0, 1)
                  : step.defaultOptionIds,
            })
          }
        />
      </Field>
      <SwitchField
        id={`choice-required-${step.id}`}
        label={
          step.mode === 'single'
            ? 'Risposta obbligatoria'
            : 'Almeno un’opzione obbligatoria'
        }
        checked={step.required}
        onChange={(required) => set({ ...step, required })}
      />
      <FieldSet>
        <FieldLegend variant="label">Opzioni</FieldLegend>
        {step.options.map((option, index) => {
          const isDefault = step.defaultOptionIds.includes(option.id);
          const [only] = option.steps;
          const quick =
            !option.steps.length ||
            (option.steps.length === 1 &&
              only?.kind === 'time' &&
              'value' in only.minutes);
          return (
            <div key={option.id} className="space-y-3 rounded-lg border p-3">
              <div className="flex items-center gap-1">
                <Input
                  aria-label={`Nome opzione ${index + 1}`}
                  value={option.name}
                  placeholder={`Opzione ${index + 1}`}
                  className="h-8"
                  onChange={(event) =>
                    setOption(
                      index,
                      { name: event.target.value },
                      `${option.id}:name`,
                    )
                  }
                />
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label="Sposta su"
                  disabled={index === 0}
                  onClick={() => moveOption(index, -1)}
                >
                  <ArrowUp />
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label="Sposta giù"
                  disabled={index === step.options.length - 1}
                  onClick={() => moveOption(index, 1)}
                >
                  <ArrowDown />
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Elimina opzione ${index + 1}`}
                  onClick={() => removeOption(index)}
                >
                  <Trash2 />
                </Button>
              </div>
              <Field orientation="horizontal">
                <Checkbox
                  id={`choice-default-${option.id}`}
                  checked={isDefault}
                  onCheckedChange={(checked) =>
                    set({
                      ...step,
                      defaultOptionIds: checked
                        ? step.mode === 'single'
                          ? [option.id]
                          : [...step.defaultOptionIds, option.id]
                        : step.defaultOptionIds.filter(
                            (id) => id !== option.id,
                          ),
                    })
                  }
                />
                <FieldLabel htmlFor={`choice-default-${option.id}`}>
                  Predefinita
                </FieldLabel>
              </Field>
              {quick ? (
                <CommitField
                  id={`choice-minutes-${option.id}`}
                  label="Durata dell’attività"
                  value={
                    only?.kind === 'time' && 'value' in only.minutes
                      ? only.minutes.value
                      : 0
                  }
                  {...minutesField}
                  parse={parseMinutes}
                  description="Vuota: l’opzione non aggiunge lavoro."
                  onCommit={(minutes) =>
                    setOption(
                      index,
                      {
                        steps:
                          minutes <= 0
                            ? []
                            : only?.kind === 'time'
                              ? [
                                  touch({
                                    ...only,
                                    minutes: { value: minutes },
                                  }),
                                ]
                              : [
                                  {
                                    ...meta(),
                                    kind: 'time',
                                    description:
                                      step.name.trim() || option.name.trim(),
                                    minutes: { value: minutes },
                                  },
                                ],
                      },
                      `${option.id}:minutes`,
                    )
                  }
                />
              ) : (
                <p className="text-sm text-muted-foreground">
                  {flattenSteps(option.steps).length} passaggi: modificali nel
                  Builder o nella Lista.
                </p>
              )}
            </div>
          );
        })}
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() =>
            set({
              ...step,
              options: [...step.options, { ...meta(), name: '', steps: [] }],
            })
          }
        >
          <Plus />
          Aggiungi opzione
        </Button>
      </FieldSet>
    </FieldGroup>
  );
}

const ruleValue = (rule: ConditionRule) =>
  rule.kind === 'choice'
    ? `choice:${rule.choiceId}:${rule.optionId}`
    : `optional:${rule.optionalId}`;

function ConditionFields({
  step,
  set,
  template,
  nameField,
}: {
  step: ConditionStep;
  set: (next: TemplateStep) => void;
  template: Template;
  nameField: ReactNode;
}) {
  const targets = precedingQuestions(template, step.id).flatMap((question) =>
    question.kind === 'choice'
      ? question.options.map((option) => ({
          value: `choice:${question.id}:${option.id}`,
          label: `${question.name.trim() || 'Scelta'}: ${option.name.trim() || 'opzione'}`,
        }))
      : [
          {
            value: `optional:${question.id}`,
            label: question.name.trim() || 'Opzionale',
          },
        ],
  );
  const decode = (value: string, positive: boolean): ConditionRule => {
    const [kind, id, optionId] = value.split(':');
    return kind === 'choice'
      ? {
          kind: 'choice',
          choiceId: id!,
          optionId: optionId!,
          selected: positive,
        }
      : { kind: 'optional', optionalId: id!, included: positive };
  };
  const setRule = (index: number, rule: ConditionRule) =>
    set({
      ...step,
      rules: step.rules.map((entry, at) => (at === index ? rule : entry)),
    });
  return (
    <FieldGroup>
      {nameField}
      <Field>
        <FieldLabel>Si applica quando</FieldLabel>
        <Segmented
          aria-label="Combinazione delle regole"
          value={step.match}
          items={[
            { value: 'all', label: 'Tutte le regole' },
            { value: 'any', label: 'Almeno una regola' },
          ]}
          onChange={(match) =>
            set({ ...step, match: match as ConditionStep['match'] })
          }
        />
      </Field>
      <FieldSet>
        <FieldLegend variant="label">Regole</FieldLegend>
        {step.rules.map((rule, index) => {
          const value = ruleValue(rule);
          const positive =
            rule.kind === 'choice' ? rule.selected : rule.included;
          const known = targets.some((target) => target.value === value);
          return (
            <div key={index} className="space-y-2 rounded-lg border p-3">
              <div className="flex items-center gap-1">
                <SearchableSelect
                  aria-label={`Regola ${index + 1}`}
                  value={known ? value : ''}
                  options={targets}
                  onValueChange={(next) =>
                    setRule(index, decode(next, positive))
                  }
                />
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Elimina regola ${index + 1}`}
                  onClick={() =>
                    set({
                      ...step,
                      rules: step.rules.filter((_, at) => at !== index),
                    })
                  }
                >
                  <Trash2 />
                </Button>
              </div>
              <SelectField
                aria-label={`Verifica della regola ${index + 1}`}
                value={positive ? 'yes' : 'no'}
                options={
                  rule.kind === 'choice'
                    ? [
                        { value: 'yes', label: 'è selezionata' },
                        { value: 'no', label: 'non è selezionata' },
                      ]
                    : [
                        { value: 'yes', label: 'è incluso' },
                        { value: 'no', label: 'è escluso' },
                      ]
                }
                onValueChange={(next) =>
                  setRule(index, decode(value, next === 'yes'))
                }
              />
              {known ? null : (
                <FieldDescription className="text-destructive">
                  La scelta usata non esiste più o non viene prima di questa
                  condizione.
                </FieldDescription>
              )}
            </div>
          );
        })}
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          disabled={!targets.length}
          onClick={() =>
            set({
              ...step,
              rules: [...step.rules, decode(targets[0]!.value, true)],
            })
          }
        >
          <Plus />
          Aggiungi regola
        </Button>
        {targets.length ? null : (
          <FieldDescription>
            Le regole leggono scelte e opzionali che vengono prima della
            condizione: aggiungine uno sopra.
          </FieldDescription>
        )}
      </FieldSet>
      <FieldDescription>
        I passaggi di “Se vero” e “Altrimenti” si modificano nel Builder o nella
        Lista.
      </FieldDescription>
    </FieldGroup>
  );
}
