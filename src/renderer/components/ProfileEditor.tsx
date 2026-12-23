import { SelectField } from '@/components/ui/selection-field';
import {
  AlertTriangle,
  CalendarPlus,
  CheckCircle2,
  Cloud,
  MoreHorizontal,
} from 'lucide-react';
import { useMemo, useRef, useState, type FormEvent } from 'react';
import {
  previewProfile,
  type ProfileAnalysis,
} from '../../domain/calculations';
import {
  italianNationalHolidayEntries,
  localDate,
} from '../../domain/calendar';
import {
  calculateBreakEven,
  calculateRealNeed,
  type RealNeed,
} from '../../domain/real-need';
import { d, money, parseDecimalInput } from '../../domain/decimal';
import { ok, type Result } from '../../domain/model';
import { confirmProfile, saveProfileRevision } from '../../domain/profiles';
import type {
  CashDocument,
  EconomicProfile,
  LocalHoliday,
} from '../../domain/model';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from '@/components/ui/input-group';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { DataTable } from '@/components/ui/data-table';
import { eur, formReader, moneyInputValue } from '@/lib/format';
import type { AppState } from '../state';

function draftFromForm(
  source: EconomicProfile,
  form: HTMLFormElement,
  localHolidays: LocalHoliday[],
): Result<EconomicProfile> {
  const { data, get, money } = formReader(form);
  const draft = structuredClone(source);
  draft.year = Number(get('year'));
  const net = parseDecimalInput(money('desiredMonthlyNet'), 2);
  if (!net.ok) return net;
  draft.desiredMonthlyNet = net.value;
  for (const name of [
    'contributionCeiling',
    'ordinaryThreshold',
    'cessationThreshold',
  ] as const) {
    const parsed = parseDecimalInput(money(name), 2);
    if (!parsed.ok) return parsed;
    draft.fiscal[name] = parsed.value;
  }
  Object.assign(draft.capacity, {
    hoursPerDay: get('hoursPerDay'),
    clientTimePercentage: get('clientTimePercentage'),
    vacationDays: Number(get('vacationDays')),
    unplannedDays: Number(get('unplannedDays')),
    localHolidays,
  });
  Object.assign(draft.fiscal, {
    atecoCode: get('atecoCode'),
    profitabilityCoefficient: get('profitabilityCoefficient'),
    contributionRate: get('contributionRate') || '0',
    activityPhase: get(
      'activityPhase',
    ) as EconomicProfile['fiscal']['activityPhase'],
    reducedEligibilityConfirmed:
      data.get('reducedEligibilityConfirmed') === 'on',
    ordinaryApplicabilityConfirmed:
      data.get('ordinaryApplicabilityConfirmed') === 'on',
    reducedSubstituteTaxRate: get('reducedSubstituteTaxRate'),
    ordinarySubstituteTaxRate: get('ordinarySubstituteTaxRate'),
  });
  return ok(draft);
}

export function ProfileEditor({
  profile,
  doc,
  appState,
}: {
  profile: EconomicProfile;
  doc: CashDocument;
  appState: AppState;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const [tab, setTab] = useState('goals');
  const [contributionRate, setContributionRate] = useState(
    Number(profile.fiscal.contributionRate) === 0
      ? ''
      : profile.fiscal.contributionRate,
  );
  const [holidays, setHolidays] = useState<LocalHoliday[]>(() =>
    structuredClone(profile.capacity.localHolidays),
  );
  const [calendarYear, setCalendarYear] = useState(profile.year);
  const [holidayIndex, setHolidayIndex] = useState<number | null>();
  const need = useMemo(() => calculateRealNeed(doc, localDate()), [doc]);
  const fixedCosts = need?.businessAnnual ?? '0.00';
  const analyse = (candidate: EconomicProfile): PreviewState => {
    const result = previewProfile(candidate, fixedCosts);
    return result.ok
      ? {
          value: result.value,
          breakEven: need
            ? calculateBreakEven(
                need.annual,
                candidate.fiscal,
                result.value.availableClientMinutes,
              )
            : undefined,
        }
      : { error: result.error.message };
  };
  const [preview, setPreview] = useState(() => analyse(profile));
  const editingHoliday =
    typeof holidayIndex === 'number' ? holidays[holidayIndex] : undefined;
  const nationalHolidays = italianNationalHolidayEntries(calendarYear);
  const ficTaxProfile = doc.settings.fic.taxProfile;
  const ficTaxYear = ficTaxProfile
    ? new Date(ficTaxProfile.acquiredAt).getFullYear()
    : undefined;
  const importedFromFic = ficTaxYear === profile.year;
  const ficProvidesProfitability =
    importedFromFic && ficTaxProfile?.profitCoefficient !== undefined;
  const needsInpsConfiguration =
    !profile.confirmed ||
    calendarYear !== profile.year ||
    !(Number(profile.fiscal.contributionRate) > 0);
  const ficProvidesRegime =
    importedFromFic && ficTaxProfile?.regime !== undefined;

  const updatePreview = (
    form: HTMLFormElement,
    phase?: EconomicProfile['fiscal']['activityPhase'],
  ) => {
    const draft = draftFromForm(profile, form, holidays);
    if (!draft.ok) {
      setPreview({ error: draft.error.message });
      return;
    }
    // Base UI commits the hidden form input after onValueChange returns.
    if (phase !== undefined) draft.value.fiscal.activityPhase = phase;
    setPreview(analyse(draft.value));
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = draftFromForm(profile, event.currentTarget, holidays);
    if (!parsed.ok) {
      appState.setError(parsed.error);
      return;
    }
    const draft = parsed.value;
    if (
      doc.profiles.some(
        (entry) => entry.id !== profile.id && entry.year === draft.year,
      )
    ) {
      appState.setError({
        code: 'CONFLICT',
        field: 'profile.year',
        message: `Esiste già un profilo per il ${draft.year}.`,
        action: 'Scegli un anno diverso o modifica il profilo esistente.',
      });
      return;
    }
    let saved = saveProfileRevision(profile, draft);
    const action = (event.nativeEvent as SubmitEvent)
      .submitter as HTMLButtonElement | null;
    if (action?.value === 'confirm') {
      const confirmed = confirmProfile(saved, fixedCosts);
      if (!confirmed.ok) {
        appState.setError(confirmed.error);
        return;
      }
      saved = confirmed.value;
    }
    appState.mutate((document) => {
      document.profiles[
        document.profiles.findIndex((entry) => entry.id === profile.id)
      ] = saved;
    });
  };

  return (
    <div>
      <form
        ref={formRef}
        onSubmit={submit}
        onInput={(event) => updatePreview(event.currentTarget)}
        className="space-y-5"
        noValidate
      >
        {needsInpsConfiguration ? (
          <Alert>
            <AlertTriangle />
            <AlertTitle>
              Verifica l’aliquota INPS per il {calendarYear}
            </AlertTitle>
            <AlertDescription>
              <p>
                Aliquota e massimale possono cambiare ogni anno. Inserisci i
                valori dell’anno nella scheda Fiscalità e conferma il profilo.
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setTab('fiscal')}
              >
                Configura INPS
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}
        <Tabs value={tab} onValueChange={setTab} className="space-y-5">
          <TabsList>
            <TabsTrigger value="goals">Obiettivi</TabsTrigger>
            <TabsTrigger value="capacity">Capacità lavorativa</TabsTrigger>
            <TabsTrigger value="fiscal">Fiscalità</TabsTrigger>
            <TabsTrigger value="preview">Anteprima</TabsTrigger>
          </TabsList>
          <TabsContent value="goals" keepMounted>
            <Section
              title="Obiettivi annuali"
              description="Quanto vuoi in tasca ogni mese, dopo costi di lavoro, contributi e imposta: Cash ne ricava il fatturato e la tariffa oraria."
            >
              <FieldGroup className="grid grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="profile-year">
                    Anno fiscale
                    {importedFromFic ? (
                      <Badge variant="outline">FIC</Badge>
                    ) : null}
                  </FieldLabel>
                  <Input
                    id="profile-year"
                    name="year"
                    type="number"
                    defaultValue={profile.year}
                    min={2000}
                    max={2200}
                    onChange={(event) => {
                      setCalendarYear(Number(event.target.value));
                      setContributionRate('');
                    }}
                    readOnly={importedFromFic}
                    required
                  />
                </Field>
                <MoneyField
                  id="desiredMonthlyNet"
                  label="Netto mensile desiderato"
                  value={profile.desiredMonthlyNet}
                  description={
                    need
                      ? `Le tue spese reali di vita: ${eur(personalMonthly(need))}/mese.`
                      : undefined
                  }
                />
              </FieldGroup>
            </Section>
          </TabsContent>
          <TabsContent value="capacity" keepMounted className="space-y-4">
            <Section
              title="Capacità lavorativa"
              description="Disponibilità reale dedicabile ai lavori dei clienti."
            >
              <FieldGroup className="grid grid-cols-3">
                <NumberField
                  id="hoursPerDay"
                  label="Ore al giorno"
                  value={profile.capacity.hoursPerDay}
                  suffix="ore"
                  step={0.01}
                  max={24}
                />
                <NumberField
                  id="clientTimePercentage"
                  label="Tempo dedicabile ai clienti"
                  value={profile.capacity.clientTimePercentage}
                  suffix="%"
                  step={0.0001}
                  max={100}
                />
                <NumberField
                  id="vacationDays"
                  label="Ferie"
                  value={profile.capacity.vacationDays}
                  suffix="giorni"
                  step={1}
                />
                <NumberField
                  id="unplannedDays"
                  label="Malattia e imprevisti"
                  value={profile.capacity.unplannedDays}
                  suffix="giorni"
                  step={1}
                />
              </FieldGroup>
            </Section>
            <div className="rounded-lg border">
              <div className="flex items-center justify-between border-b p-4">
                <div>
                  <p className="font-medium">Festività italiane e locali</p>
                  <p className="text-sm text-muted-foreground">
                    Le festività nazionali sono incluse automaticamente; puoi
                    aggiungere ricorrenze locali o date specifiche.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setHolidayIndex(null)}
                >
                  <CalendarPlus />
                  Aggiungi festività locale
                </Button>
              </div>
              <DataTable
                preferencesKey="profile-holidays"
                data={[
                  ...nationalHolidays.map((holiday) => ({
                    id: `national-${holiday.date}`,
                    name: holiday.name,
                    type: 'Nazionale',
                    date: holiday.date,
                    displayDate: holiday.date.split('-').reverse().join('/'),
                    index: undefined as number | undefined,
                  })),
                  ...holidays.map((holiday, index) => ({
                    id: `local-${index}`,
                    name: holiday.name,
                    type:
                      holiday.kind === 'recurring'
                        ? 'Locale ricorrente'
                        : 'Locale specifica',
                    date:
                      holiday.kind === 'recurring'
                        ? `${calendarYear}-${String(holiday.month).padStart(2, '0')}-${String(holiday.day).padStart(2, '0')}`
                        : holiday.date,
                    displayDate:
                      holiday.kind === 'recurring'
                        ? `${String(holiday.day).padStart(2, '0')}/${String(holiday.month).padStart(2, '0')}`
                        : holiday.date.split('-').reverse().join('/'),
                    index,
                  })),
                ]}
                getRowKey={(row) => row.id}
                emptyMessage="Nessuna festività."
                columns={[
                  {
                    id: 'name',
                    header: 'Nome',
                    value: (row) => row.name,
                    className: 'font-medium',
                  },
                  {
                    id: 'type',
                    header: 'Tipo',
                    value: (row) => row.type,
                    cell: (row) =>
                      row.index === undefined ? (
                        <Badge variant="outline">Nazionale</Badge>
                      ) : (
                        row.type
                      ),
                  },
                  {
                    id: 'date',
                    header: 'Data',
                    value: (row) => row.date,
                    cell: (row) => row.displayDate,
                  },
                  {
                    id: 'actions',
                    header: 'Azioni',
                    value: () => undefined,
                    sortable: false,
                    configurable: false,
                    cell: ({ index, name }) =>
                      index === undefined ? null : (
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            render={
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-sm"
                                aria-label={`Azioni per ${name}`}
                              />
                            }
                          >
                            <MoreHorizontal />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem
                              onClick={() => setHolidayIndex(index)}
                            >
                              Modifica
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              variant="destructive"
                              onClick={() =>
                                setHolidays((current) =>
                                  current.filter(
                                    (_, candidate) => candidate !== index,
                                  ),
                                )
                              }
                            >
                              Elimina
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      ),
                  },
                ]}
              />
            </div>
          </TabsContent>
          <TabsContent value="fiscal" keepMounted className="space-y-4">
            {importedFromFic ? (
              <Alert>
                <Cloud />
                <AlertTitle>Fiscalità collegata</AlertTitle>
                <AlertDescription>
                  Regime{' '}
                  {ficTaxProfile?.regime === 'forfettario_5'
                    ? 'forfettario 5%'
                    : (ficTaxProfile?.regime ?? 'non indicato')}
                  {ficTaxProfile?.profitCoefficient
                    ? ` · coefficiente ${ficTaxProfile.profitCoefficient}%`
                    : ''}
                  . Regime e redditività seguono Fatture in Cloud; aliquota e
                  massimale INPS si configurano manualmente.
                </AlertDescription>
              </Alert>
            ) : null}
            <Section
              title="Parametri fiscali"
              description={
                importedFromFic
                  ? 'Configura INPS e completa gli altri parametri annuali.'
                  : 'Verifica questi dati con il tuo consulente prima di confermare.'
              }
            >
              <FieldGroup className="grid grid-cols-3">
                <Field>
                  <FieldLabel htmlFor="atecoCode">Codice ATECO 2025</FieldLabel>
                  <Input
                    id="atecoCode"
                    name="atecoCode"
                    defaultValue={profile.fiscal.atecoCode}
                    required
                  />
                </Field>
                <NumberField
                  id="profitabilityCoefficient"
                  label="Coefficiente di redditività"
                  value={profile.fiscal.profitabilityCoefficient}
                  suffix="%"
                  step={0.0001}
                  max={100}
                  readOnly={ficProvidesProfitability}
                />
                <Field>
                  <FieldLabel htmlFor="contributionRate">
                    Aliquota INPS · Gestione Separata
                  </FieldLabel>
                  <InputGroup>
                    <InputGroupInput
                      id="contributionRate"
                      name="contributionRate"
                      type="number"
                      value={contributionRate}
                      onChange={(event) =>
                        setContributionRate(event.target.value)
                      }
                      min={0.0001}
                      max={100}
                      step={0.0001}
                      placeholder="Da configurare"
                      aria-describedby="inps-instructions"
                      required
                    />
                    <InputGroupAddon align="inline-end">
                      <InputGroupText>%</InputGroupText>
                    </InputGroupAddon>
                  </InputGroup>
                </Field>
                <MoneyField
                  id="contributionCeiling"
                  label="Massimale contributivo"
                  value={profile.fiscal.contributionCeiling}
                />
                <Field>
                  <FieldLabel htmlFor="activityPhase">
                    Fase attività
                    {ficProvidesRegime ? (
                      <Badge variant="outline">FIC</Badge>
                    ) : null}
                  </FieldLabel>
                  {ficProvidesRegime ? (
                    <input
                      type="hidden"
                      name="activityPhase"
                      value={profile.fiscal.activityPhase}
                    />
                  ) : null}
                  <SelectField
                    id="activityPhase"
                    name="activityPhase"
                    defaultValue={profile.fiscal.activityPhase}
                    disabled={ficProvidesRegime}
                    onValueChange={(value) => {
                      if (formRef.current)
                        updatePreview(
                          formRef.current,
                          value as EconomicProfile['fiscal']['activityPhase'],
                        );
                    }}
                    options={[
                      {
                        value: 'ordinary',
                        label: 'Oltre i primi 5 periodi / non spettante',
                      },
                      {
                        value: 'reduced_eligible',
                        label: 'Primi 5 periodi · agevolazione spettante',
                      },
                    ]}
                  />
                </Field>
                <NumberField
                  id="reducedSubstituteTaxRate"
                  label="Aliquota agevolata"
                  value={profile.fiscal.reducedSubstituteTaxRate}
                  suffix="%"
                  step={0.0001}
                  max={100}
                  readOnly={ficProvidesRegime}
                />
                <NumberField
                  id="ordinarySubstituteTaxRate"
                  label="Aliquota ordinaria"
                  value={profile.fiscal.ordinarySubstituteTaxRate}
                  suffix="%"
                  step={0.0001}
                  max={100}
                  readOnly={ficProvidesRegime}
                />
                <MoneyField
                  id="ordinaryThreshold"
                  label="Soglia ordinaria"
                  value={profile.fiscal.ordinaryThreshold}
                />
                <MoneyField
                  id="cessationThreshold"
                  label="Soglia di cessazione"
                  value={profile.fiscal.cessationThreshold}
                />
                <Field orientation="horizontal" className="col-span-3">
                  <Checkbox
                    id="reducedEligibilityConfirmed"
                    name="reducedEligibilityConfirmed"
                    defaultChecked={profile.fiscal.reducedEligibilityConfirmed}
                  />
                  <FieldLabel htmlFor="reducedEligibilityConfirmed">
                    Confermo di possedere i requisiti per l’aliquota agevolata
                  </FieldLabel>
                </Field>
                <Field orientation="horizontal" className="col-span-3">
                  <Checkbox
                    id="ordinaryApplicabilityConfirmed"
                    name="ordinaryApplicabilityConfirmed"
                    defaultChecked={
                      profile.fiscal.ordinaryApplicabilityConfirmed
                    }
                  />
                  <FieldLabel htmlFor="ordinaryApplicabilityConfirmed">
                    Confermo l’applicabilità oltre la soglia ordinaria
                  </FieldLabel>
                </Field>
              </FieldGroup>
              <div
                id="inps-instructions"
                className="space-y-2 text-sm text-muted-foreground"
              >
                <p className="font-medium text-foreground">
                  Dove trovare aliquota e massimale INPS
                </p>
                <ol className="list-decimal space-y-1 pl-5">
                  <li>
                    Su inps.it cerca «Gestione Separata aliquote contributive{' '}
                    {calendarYear}» e apri la circolare ufficiale riferita a
                    quell’anno.
                  </li>
                  <li>
                    Consulta la sezione «Professionisti»: scegli la voce in base
                    alla presenza di pensione o di altra previdenza
                    obbligatoria. Il solo codice ATECO non determina l’aliquota.
                  </li>
                  <li>
                    Inserisci l’aliquota complessiva e il massimale di reddito
                    annuo. Non usare la rivalsa esposta in fattura né il
                    minimale per l’accredito pensionistico.
                  </li>
                </ol>
                <p>
                  Questi due parametri sono manuali e non vengono sovrascritti
                  da Fatture in Cloud. Se la circolare dell’anno non è ancora
                  pubblicata, i valori dell’anno precedente sono soltanto
                  un’ipotesi per la stima.
                </p>
              </div>
            </Section>
          </TabsContent>
          <TabsContent value="preview">
            <Preview {...preview} need={need} />
          </TabsContent>
        </Tabs>
        <div className="flex items-center justify-between border-t pt-5">
          <p className="max-w-2xl text-xs text-muted-foreground">
            Cash fornisce una stima interna per la preventivazione e non
            sostituisce il commercialista.
          </p>
          <div className="flex gap-2">
            <Button
              type="submit"
              name="profileAction"
              value="save"
              variant="secondary"
            >
              Salva come Da verificare
            </Button>
            <Button type="submit" name="profileAction" value="confirm">
              <CheckCircle2 />
              Conferma profilo
            </Button>
          </div>
        </div>
      </form>
      {holidayIndex !== undefined ? (
        <HolidayDialog
          open
          value={editingHoliday}
          onOpenChange={(open) => {
            if (!open) setHolidayIndex(undefined);
          }}
          onSave={(holiday) => {
            setHolidays((current) =>
              holidayIndex === null
                ? [...current, holiday]
                : current.map((entry, index) =>
                    index === holidayIndex ? holiday : entry,
                  ),
            );
            setHolidayIndex(undefined);
          }}
        />
      ) : null}
    </div>
  );
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-4 rounded-lg border p-5">
      <div>
        <h3 className="font-medium">{title}</h3>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      {children}
    </div>
  );
}
function MoneyField({
  id,
  label,
  value,
  description,
}: {
  id: string;
  label: string;
  value: string;
  description?: string;
}) {
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <InputGroup>
        <InputGroupAddon>
          <InputGroupText>€</InputGroupText>
        </InputGroupAddon>
        <InputGroupInput
          id={id}
          name={id}
          defaultValue={moneyInputValue(value)}
          inputMode="decimal"
          required
        />
      </InputGroup>
      {description ? <FieldDescription>{description}</FieldDescription> : null}
    </Field>
  );
}
function NumberField({
  id,
  label,
  value,
  suffix,
  step,
  max,
  required = true,
  readOnly = false,
}: {
  id: string;
  label: string;
  value: string | number;
  suffix: string;
  step: number;
  max?: number;
  required?: boolean;
  readOnly?: boolean;
}) {
  return (
    <Field>
      <FieldLabel htmlFor={id}>
        {label}
        {readOnly ? <Badge variant="outline">FIC</Badge> : null}
      </FieldLabel>
      <InputGroup>
        <InputGroupInput
          id={id}
          name={id}
          type="number"
          defaultValue={value}
          min={0}
          max={max}
          step={step}
          required={required}
          readOnly={readOnly}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupText>{suffix}</InputGroupText>
        </InputGroupAddon>
      </InputGroup>
    </Field>
  );
}

interface PreviewState {
  value?: ProfileAnalysis;
  error?: string;
  /** Revenue and hourly rate that only cover the real need. */
  breakEven?: ReturnType<typeof calculateBreakEven>;
}

/** What the accounts spend outside work: life, the vehicles included. */
const personalMonthly = (need: RealNeed) =>
  money(d(need.monthly).minus(need.businessMonthly));

function Preview({
  value,
  error,
  breakEven,
  need,
}: PreviewState & { need?: RealNeed }) {
  if (error)
    return (
      <Alert variant="destructive">
        <AlertTitle>Anteprima non disponibile</AlertTitle>
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  const tiles = (rows: string[][]) =>
    rows.map(([label, result]) => (
      <div key={label} className="rounded-lg border bg-muted/20 p-4">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="mt-1 text-lg font-semibold tabular-nums">{result}</p>
      </div>
    ));
  const taxesHourly = value
    ? money(
        d(value.hourlyTarget)
          .minus(value.netHourly)
          .minus(value.fixedCostsHourly),
      )
    : undefined;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-4 gap-3">
        {tiles([
          ['Fatturato obiettivo', eur(value?.revenueTarget)],
          ['Contributi', eur(value?.contributions)],
          ['Imposta', eur(value?.substituteTax)],
          [
            'Aliquota effettiva',
            value?.effectiveTaxRate ? `${value.effectiveTaxRate}%` : '—',
          ],
          ['Netto desiderato', `${eur(value?.annualNet)}/anno`],
          ['Costi fissi di lavoro', `${eur(value?.annualFixedCosts)}/anno`],
          [
            'Ore cliente',
            value ? `${(value.availableClientMinutes / 60).toFixed(1)} h` : '—',
          ],
          ['Tariffa obiettivo', value ? `${eur(value.hourlyTarget)}/h` : '—'],
        ])}
      </div>
      {value ? (
        <p className="text-sm text-muted-foreground tabular-nums">
          Ogni ora a {eur(value.hourlyTarget)}: {eur(value.netHourly)} a te,{' '}
          {eur(value.fixedCostsHourly)} ai costi fissi, {eur(taxesHourly)} a
          contributi e imposta. Le spese di ogni lavoro si aggiungono nel
          preventivo, maggiorate di contributi e imposta.
        </p>
      ) : null}
      {value?.warnings.length ? (
        <Alert>
          <AlertTriangle />
          <AlertDescription>{value.warnings.join(' ')}</AlertDescription>
        </Alert>
      ) : null}
      <div className="space-y-2">
        <h3 className="text-sm font-medium">Dai conti bancari</h3>
        {need ? (
          <>
            <div className="grid grid-cols-4 gap-3">
              {tiles([
                ['Spese reali di vita', `${eur(personalMonthly(need))}/mese`],
                ['Costi fissi di lavoro', `${eur(need.businessMonthly)}/mese`],
                ['Incasso di pareggio', eur(breakEven?.revenue)],
                [
                  'Tariffa minima',
                  breakEven ? `${eur(breakEven.hourly)}/h` : '—',
                ],
              ])}
            </div>
            <p className="text-xs text-muted-foreground">
              Media delle uscite degli ultimi {need.months}{' '}
              {need.months === 1 ? 'mese completo' : 'mesi completi'}, imposte
              escluse. I costi fissi sono le categorie segnate «Costo di
              lavoro», veicoli esclusi: i preventivi li addebitano a km. La
              tariffa minima copre tutte le spese reali dopo contributi e
              imposta: sotto quella soglia il lavoro non paga le spese.
            </p>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            Serve almeno un mese completo di movimenti importati per calcolare
            costi fissi, spese reali e tariffa minima: fino ad allora i costi
            fissi valgono zero.
          </p>
        )}
      </div>
    </div>
  );
}

function HolidayDialog({
  open,
  value,
  onOpenChange,
  onSave,
}: {
  open: boolean;
  value?: LocalHoliday;
  onOpenChange: (open: boolean) => void;
  onSave: (holiday: LocalHoliday) => void;
}) {
  const [kind, setKind] = useState<LocalHoliday['kind']>(
    value?.kind ?? 'recurring',
  );
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const { get } = formReader(event.currentTarget);
    const holiday: LocalHoliday =
      kind === 'recurring'
        ? {
            kind,
            name: get('name'),
            month: Number(get('month')),
            day: Number(get('day')),
          }
        : { kind, name: get('name'), date: get('date') };
    onSave(holiday);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form
          key={value ? JSON.stringify(value) : 'new-holiday'}
          onSubmit={submit}
          className="contents"
        >
          <DialogHeader>
            <DialogTitle>
              {value ? 'Modifica festività' : 'Aggiungi festività locale'}
            </DialogTitle>
            <DialogDescription>
              Usa una ricorrenza annuale oppure una data specifica.
            </DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="holiday-name">Nome</FieldLabel>
              <Input
                id="holiday-name"
                name="name"
                defaultValue={value?.name}
                autoFocus
                required
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="holiday-kind">Tipo</FieldLabel>
              <SelectField
                id="holiday-kind"
                value={kind}
                onValueChange={(value) =>
                  setKind(value as LocalHoliday['kind'])
                }
                options={[
                  { value: 'recurring', label: 'Ricorrente ogni anno' },
                  { value: 'specific', label: 'Specifica per un anno' },
                ]}
              />
            </Field>
            {kind === 'recurring' ? (
              <div className="grid grid-cols-2 gap-3">
                <Field>
                  <FieldLabel htmlFor="holiday-day">Giorno</FieldLabel>
                  <Input
                    id="holiday-day"
                    name="day"
                    type="number"
                    defaultValue={value?.kind === 'recurring' ? value.day : 1}
                    min={1}
                    max={31}
                    required
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="holiday-month">Mese</FieldLabel>
                  <Input
                    id="holiday-month"
                    name="month"
                    type="number"
                    defaultValue={value?.kind === 'recurring' ? value.month : 1}
                    min={1}
                    max={12}
                    required
                  />
                </Field>
              </div>
            ) : (
              <Field>
                <FieldLabel htmlFor="holiday-date">Data</FieldLabel>
                <Input
                  id="holiday-date"
                  name="date"
                  type="date"
                  defaultValue={value?.kind === 'specific' ? value.date : ''}
                  required
                />
              </Field>
            )}
          </FieldGroup>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Annulla
            </Button>
            <Button type="submit">Conferma</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
