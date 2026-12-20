export const CURRENT_SCHEMA_VERSION = 17;

export interface EntityMeta {
  id: string;
  createdAt: string;
  updatedAt: string;
}
export type DecimalString = string;

export type CashErrorCode =
  | 'VALIDATION'
  | 'MISSING_DATA'
  | 'SOURCE_UNAVAILABLE'
  | 'SOURCE_INVALID'
  | 'CONFLICT'
  | 'SCHEMA_NEWER'
  | 'MIGRATION_REQUIRED'
  | 'CANCELLED'
  | 'EXPORT_UNCERTAIN'
  | 'CREDENTIALS'
  | 'AUTHENTICATION'
  | 'RATE_LIMIT'
  | 'FILE_NOT_FOUND'
  | 'IO'
  // Database lifecycle.
  | 'DB_BUSY'
  | 'DB_CORRUPT'
  | 'SCHEMA_UNSUPPORTED'
  | 'MIGRATION_FAILED'
  | 'BACKUP_FAILED'
  | 'BACKUP_UNAVAILABLE'
  | 'RESTORE_FAILED'
  | 'DISK_FULL'
  | 'PERMISSION_DENIED'
  | 'ROLLBACK_FAILED';

export interface CashError {
  code: CashErrorCode;
  message: string;
  field?: string;
  source?:
    | 'backup'
    | 'archive'
    | 'MIMIT'
    | 'FattureInCloud'
    | 'OpenRouteService'
    | 'credentials';
  action?: string;
  details?: string[];
}

export type Result<T> =
  { ok: true; value: T } | { ok: false; error: CashError };
export const ok = <T>(value: T): Result<T> => ({ ok: true, value });
export const err = <T = never>(error: CashError): Result<T> => ({
  ok: false,
  error,
});

export interface RecurringHoliday {
  kind: 'recurring';
  name: string;
  month: number;
  day: number;
}
export interface SpecificHoliday {
  kind: 'specific';
  name: string;
  date: string;
}
export type LocalHoliday = RecurringHoliday | SpecificHoliday;

export interface FiscalParameters {
  atecoCode: string;
  profitabilityCoefficient: DecimalString;
  contributionRate: DecimalString;
  contributionCeiling: DecimalString;
  activityPhase: 'reduced_eligible' | 'ordinary';
  reducedEligibilityConfirmed: boolean;
  ordinaryApplicabilityConfirmed: boolean;
  reducedSubstituteTaxRate: DecimalString;
  ordinarySubstituteTaxRate: DecimalString;
  ordinaryThreshold: DecimalString;
  cessationThreshold: DecimalString;
}

export interface CapacityParameters {
  hoursPerDay: DecimalString;
  vacationDays: number;
  unplannedDays: number;
  clientTimePercentage: DecimalString;
  localHolidays: LocalHoliday[];
}

export interface EconomicProfile extends EntityMeta {
  year: number;
  revision: number;
  confirmed: boolean;
  revenueTarget: DecimalString;
  specificAnnualExpenses: DecimalString;
  fiscal: FiscalParameters;
  capacity: CapacityParameters;
}

export interface BusinessCost extends EntityMeta {
  category: string;
  description: string;
  monthlyAmount: DecimalString;
}

export type Fuel = 'Benzina' | 'Gasolio' | 'GPL' | 'Metano';
export type MimitMode = 'SELF' | 'SERVITO';
export interface Vehicle extends EntityMeta {
  name: string;
  fuel: Fuel;
  consumption: DecimalString;
  consumptionUnit: 'km/l' | 'kg/100km';
  annualKm: DecimalString;
  annualInsurance: DecimalString;
  annualTax: DecimalString;
  annualMaintenance: DecimalString;
  /** Its principal expense category, named after it: what it really costs,
   * apart from the estimates above that make the cost per km. */
  categoryId?: string;
}

export interface FicClientRef {
  source: 'fatture_in_cloud';
  companyId: string;
  clientId: string;
  displayName: string;
}
export interface FicClientSnapshot extends FicClientRef {
  vatNumber?: string;
}
export interface FicClientDetailField {
  key: string;
  value: string;
}
export interface FicClientDetails extends FicClientSnapshot {
  fields: FicClientDetailField[];
}
export type ClientSnapshot = FicClientSnapshot;
export interface Coordinates {
  longitude: DecimalString;
  latitude: DecimalString;
}
export interface ResolvedLocation {
  coordinates: Coordinates;
  inputKind: 'address' | 'coordinates';
  inputValue: string;
}
export interface Site extends EntityMeta {
  name: string;
  address?: string;
  client?: FicClientRef;
  location?: ResolvedLocation;
}
export interface SiteSnapshot {
  sourceId: string;
  name: string;
  address?: string;
  coordinates?: Coordinates;
}

export interface GeocodingResult {
  id: string;
  label: string;
  coordinates: Coordinates;
}
export interface RouteResult {
  distanceMeters: DecimalString;
  durationSeconds: DecimalString;
}

export interface FuelEvidence {
  fuel: Fuel;
  mode: MimitMode;
  territory: string;
  network: 'NON_AUTOSTRADALE';
  price: DecimalString;
  priceUnit: 'EUR/l' | 'EUR/kg';
  referenceDate: string;
  acquiredAt: string;
}

export interface BaseSubItem extends EntityMeta {
  description: string;
  /** The template step (in the row's own `instance`) that generated this sub. */
  origin?: { stepId: string };
  manuallyModified?: boolean;
}
export interface TimeSubItem extends BaseSubItem {
  kind: 'time';
  minutes?: number;
}
export interface ExpenseSubItem extends BaseSubItem {
  kind: 'expense';
  amount?: DecimalString;
}
export interface TravelSubItem extends BaseSubItem {
  kind: 'travel';
  departure?: SiteSnapshot;
  destination?: SiteSnapshot;
  vehicleId?: string;
  vehicleName?: string;
  roundTrip: boolean;
  occurrences: number;
  distanceKmPerOccurrence?: DecimalString;
  travelMinutesPerOccurrence?: number;
  distanceSource?: 'route' | 'manual';
  durationSource?: 'route' | 'manual';
  totalMinutes?: number;
  totalDistanceKm?: DecimalString;
  vehicleCostPerKm?: DecimalString;
  totalCost?: DecimalString;
  fuelEvidence?: FuelEvidence;
}
export type QuoteSubItem = TimeSubItem | ExpenseSubItem | TravelSubItem;

export type ReusableSubItem =
  | (EntityMeta & { kind: 'time'; description: string; minutes: number })
  | (EntityMeta & {
      kind: 'expense';
      description: string;
      amount: DecimalString;
    })
  | (EntityMeta & {
      kind: 'travel';
      description: string;
      roundTrip: boolean;
      occurrences: number;
      distanceKmPerOccurrence?: DecimalString;
      travelMinutesPerOccurrence?: number;
    });

export type SubItemDefinition =
  | { kind: 'time'; description: string; minutes: number }
  | { kind: 'expense'; description: string; amount: DecimalString }
  | {
      kind: 'travel';
      description: string;
      roundTrip: boolean;
      occurrences: number;
      distanceKmPerOccurrence?: DecimalString;
      travelMinutesPerOccurrence?: number;
    };

/** A fixed value, or a template parameter answered when the template is used. */
export type ValueSource<T> = { value: T } | { parameterId: string };
/** Travel endpoint; absent on a step = the quote's shared travel context. */
export type SiteRef =
  | { kind: 'default_departure' }
  | { kind: 'quote_main_site' }
  | { kind: 'site'; siteId: string }
  | { kind: 'reference'; referenceId: string };
export type VehicleRef =
  | { kind: 'default' }
  | { kind: 'vehicle'; vehicleId: string }
  | { kind: 'reference'; referenceId: string };

export interface TimeStep extends EntityMeta {
  kind: 'time';
  description: string;
  minutes: ValueSource<number>;
}
export interface ExpenseStep extends EntityMeta {
  kind: 'expense';
  description: string;
  amount: ValueSource<DecimalString>;
}
export interface TravelStep extends EntityMeta {
  kind: 'travel';
  description: string;
  roundTrip: boolean;
  occurrences: number;
  distanceKmPerOccurrence?: DecimalString;
  travelMinutesPerOccurrence?: number;
  departure?: SiteRef;
  destination?: SiteRef;
  vehicle?: VehicleRef;
}
export type LeafStep = TimeStep | ExpenseStep | TravelStep;
export interface GroupStep extends EntityMeta {
  kind: 'group';
  name: string;
  steps: TemplateStep[];
}
export interface ChoiceOption extends EntityMeta {
  name: string;
  steps: TemplateStep[];
}
export interface ChoiceStep extends EntityMeta {
  kind: 'choice';
  name: string;
  mode: 'single' | 'multiple';
  /** Single: an option must be chosen. Multiple: at least one. */
  required: boolean;
  defaultOptionIds: string[];
  options: ChoiceOption[];
}
export interface OptionalStep extends EntityMeta {
  kind: 'optional';
  name: string;
  defaultIncluded: boolean;
  steps: TemplateStep[];
}
export type ConditionRule =
  | { kind: 'choice'; choiceId: string; optionId: string; selected: boolean }
  | { kind: 'optional'; optionalId: string; included: boolean };
export interface ConditionStep extends EntityMeta {
  kind: 'condition';
  name: string;
  match: 'all' | 'any';
  rules: ConditionRule[];
  then: TemplateStep[];
  otherwise: TemplateStep[];
}
export type TemplateStep =
  LeafStep | GroupStep | ChoiceStep | OptionalStep | ConditionStep;

export type TemplateParameter = EntityMeta & {
  label: string;
  required: boolean;
} & (
    | { type: 'minutes'; defaultValue?: number }
    | { type: 'amount'; defaultValue?: DecimalString }
  );
export type TemplateReference = EntityMeta & { label: string } & (
    | {
        kind: 'site';
        defaultSite?: Exclude<SiteRef, { kind: 'reference' }>;
      }
    | {
        kind: 'vehicle';
        defaultVehicle?: Exclude<VehicleRef, { kind: 'reference' }>;
      }
  );

export interface TemplateItem extends EntityMeta {
  name: string;
  steps: TemplateStep[];
}
export interface Template extends EntityMeta {
  name: string;
  parameters: TemplateParameter[];
  references: TemplateReference[];
  items: TemplateItem[];
}

/** Answers given when inserting or reconfiguring a template; absent keys use the defaults. */
export interface TemplateAnswers {
  choices: Record<string, string[]>;
  optionals: Record<string, boolean>;
  values: Record<string, number | DecimalString>;
  /** Reference id → site or vehicle id. */
  references: Record<string, string>;
  /** Travel step id → sites or vehicle chosen for that trip only. */
  travel: Record<string, TravelOverride>;
}
/** Wins over the step's own rule and its shared reference. */
export interface TravelOverride {
  departureSiteId?: string;
  destinationSiteId?: string;
  vehicleId?: string;
}
/** The row's own copy of the template it came from: never linked to the catalog. */
export interface TemplateInstance {
  /** Shared by the rows inserted together, so answers stay in sync. */
  id: string;
  parameters: TemplateParameter[];
  references: TemplateReference[];
  /** Every voce of the template, so conditions across voci still resolve. */
  items: TemplateItem[];
  /** The voci this row materializes. */
  itemIds: string[];
  answers: TemplateAnswers;
}
export interface Catalog {
  subItems: ReusableSubItem[];
  templates: Template[];
}

export interface ProfileSnapshot {
  sourceId: string;
  year: number;
  revision: number;
  revenueTarget: DecimalString;
  specificAnnualExpenses: DecimalString;
  revenueFromTime: DecimalString;
  availableClientMinutes: number;
  hourlyTarget: DecimalString;
  fiscal: FiscalParameters;
}

export interface QuoteItem extends EntityMeta {
  name: string;
  subItems: QuoteSubItem[];
  instance?: TemplateInstance;
  chosenPrice?: DecimalString;
}

export type ExportOutcome = 'pending' | 'success' | 'rejected' | 'uncertain';
export interface ExportGroup {
  itemIds: string[];
  description: string;
  product?: { id: string; name: string };
}
export interface ExportLine {
  itemIds: string[];
  product?: { id: string; name: string };
  description: string;
  amount: DecimalString;
  quantity: 1;
}
export interface ExportAttempt extends EntityMeta {
  companyId: string;
  lines: ExportLine[];
  payloadHash: string;
  outcome: ExportOutcome;
  remoteDocumentId?: string;
  diagnostic?: string;
}

export type QuoteLayoutEntry =
  | { kind: 'item'; itemId: string }
  | { kind: 'container'; id: string; name: string; itemIds: string[] };

export interface Quote extends EntityMeta {
  number: number;
  customTitle?: string;
  date: string;
  profileId?: string;
  profileSnapshot?: ProfileSnapshot;
  client?: ClientSnapshot;
  mainSite?: SiteSnapshot;
  items: QuoteItem[];
  layout?: QuoteLayoutEntry[];
  commission?: DecimalString;
  snapshotRevision: number;
  snapshotUpdatedAt?: string;
  exportAttempts: ExportAttempt[];
}

export interface SharedSettings {
  fuelTerritory?: string;
  defaultDepartureSiteId?: string;
  defaultVehicleId?: string;
  fic: {
    enabled: boolean;
    company?: { id: string; name: string };
    product?: { id: string; name: string };
    taxProfile?: FicTaxProfileSnapshot;
    lastVerification?: {
      at: string;
      result: 'success' | 'error';
      diagnostic?: string;
    };
  };
}

export interface FicTaxProfileSnapshot {
  acquiredAt: string;
  hasProfessionalFund?: boolean;
  companyType?: string;
  companySubtype?: string;
  profession?: string;
  regime?: string;
  profitCoefficient?: DecimalString;
  contributionsPercentage?: DecimalString;
  defaultVat?: { id: string; value?: number; description?: string };
}

export interface FicFinancialPayment {
  id?: string;
  amount: DecimalString;
  dueDate?: string;
  paidDate?: string;
  status: 'paid' | 'not_paid' | 'reversed';
}
export interface FicIssuedDocument {
  id: string;
  type: 'invoice' | 'credit_note';
  date: string;
  number?: string;
  numeration?: string;
  description?: string;
  entityId?: string;
  entityName?: string;
  amountGross: DecimalString;
  stampDuty?: DecimalString;
  payments: FicFinancialPayment[];
}
export interface FicReceivedDocument {
  id: string;
  type: 'expense' | 'passive_credit_note';
  date: string;
  invoiceNumber?: string;
  entityId?: string;
  entityName?: string;
  description?: string;
  category?: string;
  amountGross: DecimalString;
  payments: FicFinancialPayment[];
}
export interface FicPendingReceivedDocument {
  id: string;
  source: 'agyo' | 'mail' | 'browser';
  documentType?: string;
  date?: string;
  subject?: string;
  supplierName?: string;
  amountGross?: DecimalString;
  category?: string;
}
export interface FicFinancialSnapshot {
  source: 'fatture_in_cloud';
  company: { id: string; name: string };
  acquiredAt: string;
  issuedDocuments: FicIssuedDocument[];
  receivedDocuments: FicReceivedDocument[];
  pendingReceivedDocuments?: FicPendingReceivedDocument[];
}

/** One booked bank movement, debit or credit: the single movement register.
 * Manual registrations have no account and no source. */
export interface BankExpense extends EntityMeta {
  /** Booking day. */
  date: string;
  description: string;
  /** Signed: negative debit, positive credit; never zero. */
  amount: DecimalString;
  categoryIds: string[];
  excludedFromCalculations?: boolean;
  accountId?: string;
  /** HH:MM as written in the bank file (Revolut: already Europe/Rome), never shifted
   * by the computer's timezone. */
  time?: string;
  /** The row as the bank file stated it when imported: the import identity,
   * never changed by editing the movement. Absent on manual ones and on those imported before v0.1.8. */
  source?: BankExpenseRow;
}

export const bankNames = ['Fineco', 'Revolut'] as const;
export type BankName = (typeof bankNames)[number];

export interface BankAccount extends EntityMeta {
  name: string;
  bank: BankName;
  /** Periods whose complete statement was imported, merged and sorted. */
  coverage?: DateRange[];
  /** The last successful import and how many of its rows were not yet booked. */
  lastImport?: { at: string; pending: number };
  /** What the bank showed at the end of `date`; later movements are added to it. */
  balance?: { date: string; amount: DecimalString };
}

/** Inclusive ISO dates. */
export interface DateRange {
  from: string;
  to: string;
}

export interface BankExpenseCategory extends EntityMeta {
  name: string;
  parentId?: string;
  systemRole?: 'vat_taxes';
  excludedFromCalculations?: boolean;
  /** A cost of the activity; subcategories inherit it. */
  business?: boolean;
  /** A Lucide icon, named as lucide-react exports it (ShoppingCart). A
   * vehicle's category shows the car whatever this says. */
  icon?: string;
}

export interface BankExpenseRule extends EntityMeta {
  matchText: string;
  categoryId: string;
}

export type BankExpenseRow = Pick<
  BankExpense,
  'date' | 'description' | 'amount' | 'time'
>;
/** A booked row of a bank statement. */
export type BankStatementRow = BankExpenseRow;
/** What a native importer read from one bank file. */
export interface BankStatement {
  bank: BankName;
  fileName: string;
  /** Booked rows only, in file order. */
  rows: BankStatementRow[];
  /** Fineco: declared in the file; Revolut: proposed from the file name. */
  period?: DateRange;
  /** Rows not imported, counted by the state the bank gave them. */
  skipped: Record<string, number>;
}
/** How the last import ended: saved to disk, applied but not saved, or cancelled. */
export type BankExpenseImportSummary =
  | { status: 'cancelled'; accountName: string }
  | {
      status: 'saved' | 'unsaved';
      accountName: string;
      added: number;
      addedIds: string[];
      present: number;
      skipped: Record<string, number>;
      covered?: DateRange;
    };

export interface CashDocument {
  schemaVersion: number;
  documentId: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
  settings: SharedSettings;
  profiles: EconomicProfile[];
  businessCosts: BusinessCost[];
  vehicles: Vehicle[];
  sites: Site[];
  catalog: Catalog;
  quotes: Quote[];
  nextQuoteNumber: number;
  financialSnapshot?: FicFinancialSnapshot;
  fiscalPaymentOverrides?: { year: number; total: DecimalString }[];
  bankAccounts: BankAccount[];
  bankExpenseCategories: BankExpenseCategory[];
  bankExpenses: BankExpense[];
  bankExpenseRules: BankExpenseRule[];
}

export const nowIso = (): string => new Date().toISOString();
export const newId = (): string => globalThis.crypto.randomUUID();
export const meta = (): EntityMeta => {
  const time = nowIso();
  return { id: newId(), createdAt: time, updatedAt: time };
};

// Call on the edited entity and its aggregate parents, never on source snapshots.
export function touch<T extends { updatedAt: string }>(entity: T): T {
  entity.updatedAt = nowIso();
  return entity;
}

export const createTaxCategory = (): BankExpenseCategory => ({
  ...meta(),
  name: 'Imposte P.IVA',
  systemRole: 'vat_taxes',
});

export const modeForFuel = (fuel: Fuel): MimitMode =>
  fuel === 'Benzina' || fuel === 'Gasolio' ? 'SELF' : 'SERVITO';

export const createEmptyDocument = (now = nowIso()): CashDocument => ({
  schemaVersion: CURRENT_SCHEMA_VERSION,
  documentId: newId(),
  revision: 1,
  createdAt: now,
  updatedAt: now,
  settings: { fic: { enabled: false } },
  profiles: [],
  businessCosts: [],
  vehicles: [],
  sites: [],
  catalog: { subItems: [], templates: [] },
  quotes: [],
  nextQuoteNumber: 1,
  bankAccounts: [],
  bankExpenseCategories: [createTaxCategory()],
  bankExpenses: [],
  bankExpenseRules: [],
});

export const createFiscalPreset2026 = (): EconomicProfile => ({
  ...meta(),
  year: 2026,
  revision: 1,
  confirmed: false,
  revenueTarget: '0.00',
  specificAnnualExpenses: '0.00',
  fiscal: {
    atecoCode: '62.20.10',
    profitabilityCoefficient: '67',
    contributionRate: '26.07',
    contributionCeiling: '122295.00',
    activityPhase: 'ordinary',
    reducedEligibilityConfirmed: false,
    ordinaryApplicabilityConfirmed: false,
    reducedSubstituteTaxRate: '5',
    ordinarySubstituteTaxRate: '15',
    ordinaryThreshold: '85000.00',
    cessationThreshold: '100000.00',
  },
  capacity: {
    hoursPerDay: '8',
    vacationDays: 20,
    unplannedDays: 5,
    clientTimePercentage: '60',
    localHolidays: [],
  },
});

export const createBlankProfile = (year: number): EconomicProfile => ({
  ...meta(),
  year,
  revision: 1,
  confirmed: false,
  revenueTarget: '0.00',
  specificAnnualExpenses: '0.00',
  fiscal: {
    atecoCode: '',
    profitabilityCoefficient: '0',
    contributionRate: '0',
    contributionCeiling: '0.00',
    activityPhase: 'ordinary',
    reducedEligibilityConfirmed: false,
    ordinaryApplicabilityConfirmed: false,
    reducedSubstituteTaxRate: '0',
    ordinarySubstituteTaxRate: '0',
    ordinaryThreshold: '0.00',
    cessationThreshold: '0.00',
  },
  capacity: {
    hoursPerDay: '0',
    vacationDays: 0,
    unplannedDays: 0,
    clientTimePercentage: '0',
    localHolidays: [],
  },
});

export const createManualProfile = (year: number): EconomicProfile =>
  year === 2026 ? createFiscalPreset2026() : createBlankProfile(year);
