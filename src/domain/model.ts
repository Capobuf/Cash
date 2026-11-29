export const CURRENT_SCHEMA_VERSION = 13;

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
  | 'IO';

export interface CashError {
  code: CashErrorCode;
  message: string;
  field?: string;
  source?:
    | 'backup'
    | 'archive'
    | 'MIMIT'
    | 'ISTAT'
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

export interface FoiEvidence {
  fromPeriod: string;
  toPeriod: string;
  fromIndex: DecimalString;
  toIndex: DecimalString;
  fromBase: string;
  toBase: string;
  fromLinkFactor: DecimalString;
  toLinkFactor: DecimalString;
  revaluedAmount: DecimalString;
  acquiredAt: string;
}

export interface BaseSubItem extends EntityMeta {
  description: string;
  variantOwner?: {
    groupId: string;
    optionId: string;
    definitionIndex?: number;
  };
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
export interface VariantOption extends EntityMeta {
  name: string;
  subItems: SubItemDefinition[];
}
export interface VariantGroup extends EntityMeta {
  name: string;
  options: VariantOption[];
  defaultOptionId?: string;
}

export interface PriceReference {
  amount: DecimalString;
  period: string;
  foiEvidence?: FoiEvidence;
}
export interface TemplateItem extends EntityMeta {
  name: string;
  referencePrice?: { amount: DecimalString; period: string };
  subItems: ReusableSubItem[];
  variantGroups: VariantGroup[];
}
export interface Template extends EntityMeta {
  name: string;
  items: TemplateItem[];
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

export interface VariantSelection {
  groupId: string;
  optionId: string;
}
export interface QuoteItem extends EntityMeta {
  name: string;
  subItems: QuoteSubItem[];
  variantGroups: VariantGroup[];
  variantSelections: VariantSelection[];
  referencePrice?: PriceReference;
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
    legacyReferences?: { companyId?: string; productId?: string };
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
   * never changed by editing the movement. Absent on legacy and manual ones. */
  source?: BankExpenseRow;
}

export const bankNames = ['Fineco', 'Revolut'] as const;
export type BankName = (typeof bankNames)[number];

export interface BankAccount extends EntityMeta {
  name: string;
  /** Absent only on legacy accounts whose bank could not be recognized. */
  bank?: BankName;
  /** Earliest pending movement skipped by the last import into this account. */
  pendingSince?: string;
  /** How to read this bank's export; absent until the user chooses it. */
  importConfig?: BankImportConfig;
}

/** Columns are header labels; `headers` is the header row a file must contain. */
export interface BankImportConfig {
  headers: string[];
  date: string;
  dateFallback?: string;
  /** Without it, the time comes from the date cell when that has one. */
  time?: string;
  description: string;
  descriptionFallback?: string;
  /** debit: negative values in a column of outflows; signed: outflow = fee − amount. */
  amount:
    | { kind: 'debit'; debit: string; credit?: string }
    | { kind: 'signed'; amount: string; fee?: string };
  decimal: ',' | '.';
  status?: { column: string; booked: string[] };
  /** Outflows in any other currency cancel the import. */
  currency?: { column: string; value: string };
}

export interface BankExpenseCategory extends EntityMeta {
  name: string;
  parentId?: string;
  systemRole?: 'vat_taxes';
  excludedFromCalculations?: boolean;
}

export interface BankExpenseRule extends EntityMeta {
  matchText: string;
  categoryId: string;
}

export type BankExpenseRow = Pick<
  BankExpense,
  'date' | 'description' | 'amount' | 'time'
>;
export interface BankExpenseImport {
  rows: BankExpenseRow[];
  ignoredIncome: number;
  skippedPending: number;
  pendingFrom?: string;
}
/** What an import does with one row of the file (sheet row number). */
export type BankRowOutcome =
  | { row: number; kind: 'income' }
  | { row: number; kind: 'expense' | 'pending'; expense: BankExpenseRow };
export interface BankExpensePreview extends BankExpenseImport {
  outcomes: BankRowOutcome[];
}
export interface BankExpenseImportSummary {
  accountName: string;
  imported: number;
  duplicates: number;
  repeatedInFile: number;
  ignoredIncome: number;
  skippedPending: number;
}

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
