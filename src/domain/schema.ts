import Decimal from 'decimal.js';
import { z } from 'zod';
import { calculateProfile } from './calculations';
import {
  bankNames,
  CURRENT_SCHEMA_VERSION,
  type CashDocument,
  type CashError,
  type TemplateStep,
} from './model';
import {
  flattenSteps,
  isLeaf,
  templateIssues,
  type StepSource,
} from './template-steps';
import {
  normalizeBankDescription,
  normalizeBankRuleText,
} from './bank-expenses';

const nonBlank = z
  .string()
  .refine((value) => value.trim().length > 0, 'campo obbligatorio');

type ValidationIssue = { path: PropertyKey[]; code: string; message: string };
const pathLabels: Record<string, string> = {
  bankAccounts: 'Conti',
  accountId: 'conto',
  bankExpenses: 'Movimenti bancari',
  bankExpenseCategories: 'Categorie spese',
  bankExpenseRules: 'Regole automatiche',
  categoryIds: 'categorie manuali',
  matchText: 'testo da riconoscere',
  categoryId: 'categoria',
  parentId: 'categoria principale',
  vehicles: 'Veicoli',
  businessCosts: 'Costi aziendali',
  sites: 'Sedi',
  profiles: 'Profili',
  quotes: 'Preventivi',
  catalog: 'Catalogo',
  settings: 'Impostazioni',
  name: 'nome',
  customTitle: 'titolo personalizzato',
  displayName: 'denominazione',
  category: 'categoria',
  description: 'descrizione',
  address: 'indirizzo',
  coordinates: 'coordinate',
  consumption: 'consumo',
  annualKm: 'km annui',
  annualInsurance: 'assicurazione annua',
  annualTax: 'bollo annuo',
  annualMaintenance: 'manutenzione annua',
  monthlyAmount: 'importo mensile',
  revenueTarget: 'fatturato obiettivo',
  specificAnnualExpenses: 'spese specifiche annue',
  contributionCeiling: 'massimale contributivo',
  ordinaryThreshold: 'soglia ordinaria',
  cessationThreshold: 'soglia di cessazione',
  year: 'anno',
  fiscal: 'parametri fiscali',
  capacity: 'capacità lavorativa',
};

const issueLocation = (path: PropertyKey[]): string =>
  path
    .map((part) =>
      typeof part === 'number'
        ? `${part + 1}`
        : (pathLabels[String(part)] ?? String(part)),
    )
    .join(' · ');

export function validationErrorFromIssues(
  issues: readonly ValidationIssue[],
): CashError {
  const details = issues.slice(0, 8).map((issue) => {
    const location = issueLocation(issue.path);
    const message =
      issue.code === 'too_small' &&
      ['name', 'displayName', 'category', 'description'].includes(
        String(issue.path.at(-1)),
      )
        ? 'campo obbligatorio'
        : issue.message;
    return location ? `${location}: ${message}` : message;
  });
  return {
    code: 'VALIDATION',
    source: 'archive',
    message: 'Alcuni dati non sono validi.',
    action:
      'Correggi i campi indicati: le modifiche non valide non verranno salvate.',
    details,
  };
}

const uuid = z.string().uuid();
const iso = z.string().datetime({ offset: true });
const decimal = z
  .string()
  .regex(/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/, 'decimale non valido');
const boundedDecimal = (
  maxDecimals: number,
  min?: string,
  max?: string,
  exclusiveMin = false,
) =>
  decimal.superRefine((value, ctx) => {
    const parsed = new Decimal(value);
    if (parsed.decimalPlaces() > maxDecimals)
      ctx.addIssue({
        code: 'custom',
        message: `massimo ${maxDecimals} decimali`,
      });
    if (min !== undefined && (exclusiveMin ? parsed.lte(min) : parsed.lt(min)))
      ctx.addIssue({ code: 'custom', message: 'valore sotto il minimo' });
    if (max !== undefined && parsed.gt(max))
      ctx.addIssue({ code: 'custom', message: 'valore sopra il massimo' });
  });
const moneyInput = boundedDecimal(2, '0');
const percentage = boundedDecimal(4, '0', '100');
const distance = boundedDecimal(1, '0');
const coordinate = boundedDecimal(7);
const positiveConsumption = boundedDecimal(2, '0', undefined, true);
const perKmValue = boundedDecimal(6, '0');
const entity = { id: uuid, createdAt: iso, updatedAt: iso };
const ficClientRefSchema = z.object({
  source: z.literal('fatture_in_cloud'),
  companyId: z.string().min(1),
  clientId: z.string().min(1),
  displayName: z.string().min(1),
});
const clientSnapshotSchema = ficClientRefSchema.extend({
  vatNumber: z.string().optional(),
});
const coordinatesSchema = z
  .object({ longitude: coordinate, latitude: coordinate })
  .superRefine((value, ctx) => {
    if (
      new Decimal(value.longitude).lt(-180) ||
      new Decimal(value.longitude).gt(180)
    )
      ctx.addIssue({
        code: 'custom',
        path: ['longitude'],
        message: 'longitudine fuori intervallo',
      });
    if (
      new Decimal(value.latitude).lt(-90) ||
      new Decimal(value.latitude).gt(90)
    )
      ctx.addIssue({
        code: 'custom',
        path: ['latitude'],
        message: 'latitudine fuori intervallo',
      });
  });
const resolvedLocationSchema = z.object({
  coordinates: coordinatesSchema,
  inputKind: z.enum(['address', 'coordinates']),
  inputValue: z.string().min(1),
});
const siteSnapshotSchema = z.object({
  sourceId: uuid,
  name: nonBlank,
  address: z.string().min(1).optional(),
  coordinates: coordinatesSchema.optional(),
});
const fuel = z.enum(['Benzina', 'Gasolio', 'GPL', 'Metano']);

export const fuelEvidenceSchema = z.object({
  fuel,
  mode: z.enum(['SELF', 'SERVITO']),
  territory: z.string().min(1),
  network: z.literal('NON_AUTOSTRADALE'),
  price: boundedDecimal(3, '0', undefined, true),
  priceUnit: z.enum(['EUR/l', 'EUR/kg']),
  referenceDate: z.string().date(),
  acquiredAt: iso,
});

const baseSub = {
  ...entity,
  description: nonBlank,
  origin: z.object({ stepId: uuid }).optional(),
  manuallyModified: z.boolean().optional(),
};
const quoteTravelSchema = z
  .object({
    ...baseSub,
    description: z.string(),
    kind: z.literal('travel'),
    departure: siteSnapshotSchema.optional(),
    destination: siteSnapshotSchema.optional(),
    vehicleId: uuid.optional(),
    vehicleName: z.string().min(1).optional(),
    roundTrip: z.boolean(),
    occurrences: z.number().int().positive(),
    distanceKmPerOccurrence: distance.optional(),
    travelMinutesPerOccurrence: z.number().int().positive().optional(),
    distanceSource: z.enum(['route', 'manual']).optional(),
    durationSource: z.enum(['route', 'manual']).optional(),
    totalMinutes: z.number().int().positive().optional(),
    totalDistanceKm: distance.optional(),
    vehicleCostPerKm: perKmValue.optional(),
    totalCost: moneyInput.optional(),
    fuelEvidence: fuelEvidenceSchema.optional(),
  })
  .superRefine((travel, ctx) => {
    if (
      (travel.distanceKmPerOccurrence === undefined) !==
      (travel.totalDistanceKm === undefined)
    )
      ctx.addIssue({
        code: 'custom',
        message:
          'distanza per occorrenza e totale devono essere entrambe presenti',
      });
    if (
      (travel.travelMinutesPerOccurrence === undefined) !==
      (travel.totalMinutes === undefined)
    )
      ctx.addIssue({
        code: 'custom',
        message:
          'tempo per occorrenza e totale devono essere entrambi presenti',
      });
    if (
      travel.totalCost !== undefined &&
      (travel.vehicleCostPerKm === undefined ||
        travel.totalDistanceKm === undefined)
    )
      ctx.addIssue({
        code: 'custom',
        message: 'il costo richiede distanza e costo chilometrico',
      });
  });
export const quoteSubItemSchema = z.discriminatedUnion('kind', [
  z.object({
    ...baseSub,
    description: z.string(),
    kind: z.literal('time'),
    minutes: z.number().int().positive().optional(),
  }),
  z.object({
    ...baseSub,
    description: z.string(),
    kind: z.literal('expense'),
    amount: moneyInput.optional(),
  }),
  quoteTravelSchema,
]);

const reusableTravelFields = {
  kind: z.literal('travel'),
  description: z.string(),
  roundTrip: z.boolean(),
  occurrences: z.number().int().positive(),
  distanceKmPerOccurrence: distance.optional(),
  travelMinutesPerOccurrence: z.number().int().positive().optional(),
};
const reusableSubItemSchema = z.discriminatedUnion('kind', [
  z.object({
    ...entity,
    kind: z.literal('time'),
    description: nonBlank,
    minutes: z.number().int().positive(),
  }),
  z.object({
    ...entity,
    kind: z.literal('expense'),
    description: nonBlank,
    amount: moneyInput,
  }),
  z.object({ ...entity, ...reusableTravelFields }),
]);
const siteRefSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('default_departure') }),
  z.object({ kind: z.literal('quote_main_site') }),
  z.object({ kind: z.literal('site'), siteId: uuid }),
  z.object({ kind: z.literal('reference'), referenceId: uuid }),
]);
const vehicleRefSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('default') }),
  z.object({ kind: z.literal('vehicle'), vehicleId: uuid }),
  z.object({ kind: z.literal('reference'), referenceId: uuid }),
]);
const positiveMinutes = z.number().int().positive();
const valueSource = <T extends z.ZodType>(value: T) =>
  z.union([z.object({ value }), z.object({ parameterId: uuid })]);
const stepSchema: z.ZodType<TemplateStep> = z.lazy(() =>
  z.discriminatedUnion('kind', [
    z.object({
      ...entity,
      kind: z.literal('time'),
      description: nonBlank,
      minutes: valueSource(positiveMinutes),
    }),
    z.object({
      ...entity,
      kind: z.literal('expense'),
      description: nonBlank,
      amount: valueSource(moneyInput),
    }),
    z.object({
      ...entity,
      ...reusableTravelFields,
      departure: siteRefSchema.optional(),
      destination: siteRefSchema.optional(),
      vehicle: vehicleRefSchema.optional(),
    }),
    z.object({
      ...entity,
      kind: z.literal('group'),
      name: nonBlank,
      steps: z.array(stepSchema),
    }),
    z.object({
      ...entity,
      kind: z.literal('choice'),
      name: nonBlank,
      mode: z.enum(['single', 'multiple']),
      required: z.boolean(),
      defaultOptionIds: z.array(uuid),
      options: z.array(
        z.object({ ...entity, name: nonBlank, steps: z.array(stepSchema) }),
      ),
    }),
    z.object({
      ...entity,
      kind: z.literal('optional'),
      name: nonBlank,
      defaultIncluded: z.boolean(),
      steps: z.array(stepSchema),
    }),
    z.object({
      ...entity,
      kind: z.literal('condition'),
      name: nonBlank,
      match: z.enum(['all', 'any']),
      rules: z.array(
        z.discriminatedUnion('kind', [
          z.object({
            kind: z.literal('choice'),
            choiceId: uuid,
            optionId: uuid,
            selected: z.boolean(),
          }),
          z.object({
            kind: z.literal('optional'),
            optionalId: uuid,
            included: z.boolean(),
          }),
        ]),
      ),
      then: z.array(stepSchema),
      otherwise: z.array(stepSchema),
    }),
  ]),
);
const templateParameterSchema = z.discriminatedUnion('type', [
  z.object({
    ...entity,
    label: nonBlank,
    required: z.boolean(),
    type: z.literal('minutes'),
    defaultValue: positiveMinutes.optional(),
  }),
  z.object({
    ...entity,
    label: nonBlank,
    required: z.boolean(),
    type: z.literal('amount'),
    defaultValue: moneyInput.optional(),
  }),
]);
const templateReferenceSchema = z.discriminatedUnion('kind', [
  z.object({
    ...entity,
    label: nonBlank,
    kind: z.literal('site'),
    defaultSite: z
      .discriminatedUnion('kind', [
        z.object({ kind: z.literal('default_departure') }),
        z.object({ kind: z.literal('quote_main_site') }),
        z.object({ kind: z.literal('site'), siteId: uuid }),
      ])
      .optional(),
  }),
  z.object({
    ...entity,
    label: nonBlank,
    kind: z.literal('vehicle'),
    defaultVehicle: z
      .discriminatedUnion('kind', [
        z.object({ kind: z.literal('default') }),
        z.object({ kind: z.literal('vehicle'), vehicleId: uuid }),
      ])
      .optional(),
  }),
]);
const stepIssues = (source: StepSource, ctx: z.RefinementCtx) => {
  for (const message of templateIssues(source))
    ctx.addIssue({ code: 'custom', message });
};

const fiscalSchema = z.object({
  atecoCode: z.string(),
  profitabilityCoefficient: percentage,
  contributionRate: percentage,
  contributionCeiling: moneyInput,
  activityPhase: z.enum(['reduced_eligible', 'ordinary']),
  reducedEligibilityConfirmed: z.boolean(),
  ordinaryApplicabilityConfirmed: z.boolean(),
  reducedSubstituteTaxRate: percentage,
  ordinarySubstituteTaxRate: percentage,
  ordinaryThreshold: moneyInput,
  cessationThreshold: moneyInput,
});
const holidaySchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('recurring'),
    name: nonBlank,
    month: z.number().int().min(1).max(12),
    day: z.number().int().min(1).max(31),
  }),
  z.object({
    kind: z.literal('specific'),
    name: nonBlank,
    date: z.string().date(),
  }),
]);
const capacitySchema = z.object({
  hoursPerDay: boundedDecimal(4, '0', '24'),
  vacationDays: z.number().int().nonnegative(),
  unplannedDays: z.number().int().nonnegative(),
  clientTimePercentage: percentage,
  localHolidays: z.array(holidaySchema),
});
export const profileSchema = z
  .object({
    ...entity,
    year: z.number().int().min(2000).max(2200),
    revision: z.number().int().positive(),
    confirmed: z.boolean(),
    revenueTarget: moneyInput,
    specificAnnualExpenses: moneyInput,
    fiscal: fiscalSchema,
    capacity: capacitySchema,
  })
  .superRefine((profile, ctx) => {
    if (!profile.confirmed) {
      if (
        new Decimal(profile.fiscal.cessationThreshold).lt(
          profile.fiscal.ordinaryThreshold,
        )
      )
        ctx.addIssue({
          code: 'custom',
          path: ['fiscal', 'cessationThreshold'],
          message:
            'la soglia di cessazione deve essere almeno pari alla soglia ordinaria',
        });
      return;
    }
    // Share confirmProfile's validation. Empty costs isolate the profile's
    // static parameters; archive business costs are validated separately.
    const validation = calculateProfile(profile, []);
    if (!validation.ok) {
      const field = validation.error.field;
      const path =
        field === 'fiscal.thresholds'
          ? ['fiscal', 'cessationThreshold']
          : field && field in profile.fiscal
            ? ['fiscal', field]
            : field && field in profile.capacity
              ? ['capacity', field]
              : (field?.split('.') ?? []);
      ctx.addIssue({
        code: 'custom',
        path,
        message: validation.error.message,
      });
    }
  });

const profileSnapshotSchema = z.object({
  sourceId: uuid,
  year: z.number().int(),
  revision: z.number().int().positive(),
  revenueTarget: decimal,
  specificAnnualExpenses: decimal,
  revenueFromTime: decimal,
  availableClientMinutes: z.number().int().positive(),
  hourlyTarget: decimal,
  fiscal: fiscalSchema,
});
const templateItemSchema = z.object({
  ...entity,
  name: nonBlank,
  steps: z.array(stepSchema),
});
const templateInstanceSchema = z
  .object({
    id: uuid,
    parameters: z.array(templateParameterSchema),
    references: z.array(templateReferenceSchema),
    items: z.array(templateItemSchema).min(1),
    itemIds: z.array(uuid).min(1),
    answers: z.object({
      choices: z.record(uuid, z.array(uuid)),
      optionals: z.record(uuid, z.boolean()),
      values: z.record(uuid, z.union([positiveMinutes, moneyInput])),
      references: z.record(uuid, uuid),
      travel: z.record(
        uuid,
        z.object({
          departureSiteId: uuid.optional(),
          destinationSiteId: uuid.optional(),
          vehicleId: uuid.optional(),
        }),
      ),
    }),
  })
  .superRefine((instance, ctx) => {
    stepIssues(instance, ctx);
    if (
      instance.itemIds.some(
        (id) => !instance.items.some((item) => item.id === id),
      )
    )
      ctx.addIssue({
        code: 'custom',
        path: ['itemIds'],
        message: 'voce del template inesistente',
      });
  });
const quoteItemSchema = z
  .object({
    ...entity,
    name: z.string(),
    subItems: z.array(quoteSubItemSchema),
    instance: templateInstanceSchema.optional(),
    chosenPrice: moneyInput.optional(),
  })
  .superRefine((item, ctx) => {
    // Step ids are scoped to the row's own copy of the template.
    const leaves = new Set(
      item.instance?.items.flatMap((entry) =>
        flattenSteps(entry.steps).flatMap((step) =>
          isLeaf(step) ? [step.id] : [],
        ),
      ),
    );
    const origins = new Set<string>();
    item.subItems.forEach((sub, index) => {
      if (!sub.origin) return;
      if (!leaves.has(sub.origin.stepId) || origins.has(sub.origin.stepId))
        ctx.addIssue({
          code: 'custom',
          path: ['subItems', index, 'origin'],
          message: 'provenienza della sottoriga non valida',
        });
      origins.add(sub.origin.stepId);
    });
  });
const exportLineSchema = z.object({
  itemIds: z.array(uuid).min(1),
  product: z.object({ id: nonBlank, name: nonBlank }).optional(),
  description: nonBlank,
  amount: moneyInput,
  quantity: z.literal(1),
});
const exportAttemptSchema = z.object({
  ...entity,
  companyId: z.string().min(1),
  lines: z.array(exportLineSchema).min(1),
  payloadHash: z.string().regex(/^[a-f0-9]{64}$/),
  outcome: z.enum(['pending', 'success', 'rejected', 'uncertain']),
  remoteDocumentId: z.string().optional(),
  diagnostic: z.string().optional(),
});
const templateSchema = z
  .object({
    ...entity,
    name: nonBlank,
    parameters: z.array(templateParameterSchema),
    references: z.array(templateReferenceSchema),
    items: z.array(templateItemSchema).min(1),
  })
  .superRefine(stepIssues);

const financialPaymentSchema = z
  .object({
    id: z.string().min(1).optional(),
    amount: moneyInput,
    dueDate: z.string().date().optional(),
    paidDate: z.string().date().optional(),
    status: z.enum(['paid', 'not_paid', 'reversed']),
  })
  .superRefine((payment, ctx) => {
    if (payment.status === 'paid' && !payment.paidDate)
      ctx.addIssue({
        code: 'custom',
        path: ['paidDate'],
        message: 'Un pagamento paid richiede una data di pagamento valida.',
      });
  });
const financialDocumentFields = {
  id: z.string().min(1),
  date: z.string().date(),
  entityId: z.string().min(1).optional(),
  entityName: z.string().optional(),
  amountGross: moneyInput,
  payments: z.array(financialPaymentSchema),
};
export const financialSnapshotSchema = z
  .object({
    pendingReceivedDocuments: z
      .array(
        z.object({
          id: z.string().min(1),
          source: z.enum(['agyo', 'mail', 'browser']),
          documentType: z.string().optional(),
          date: z.string().date().optional(),
          subject: z.string().optional(),
          supplierName: z.string().optional(),
          amountGross: moneyInput.optional(),
          category: z.string().optional(),
        }),
      )
      .optional(),
    source: z.literal('fatture_in_cloud'),
    company: z.object({ id: z.string().min(1), name: z.string().min(1) }),
    acquiredAt: iso,
    issuedDocuments: z.array(
      z.object({
        ...financialDocumentFields,
        stampDuty: moneyInput.optional(),
        type: z.enum(['invoice', 'credit_note']),
        number: z.string().optional(),
        numeration: z.string().optional(),
        description: z.string().optional(),
      }),
    ),
    receivedDocuments: z.array(
      z.object({
        ...financialDocumentFields,
        type: z.enum(['expense', 'passive_credit_note']),
        invoiceNumber: z.string().optional(),
        description: z.string().optional(),
        category: z.string().optional(),
      }),
    ),
  })
  .superRefine((snapshot, ctx) => {
    const pendingIds = new Set<string>();
    (snapshot.pendingReceivedDocuments ?? []).forEach((document, index) => {
      const key = `${document.source}:${document.id}`;
      if (pendingIds.has(key))
        ctx.addIssue({
          code: 'custom',
          path: ['pendingReceivedDocuments', index, 'id'],
          message: 'ID pending FIC duplicato nella stessa sorgente.',
        });
      pendingIds.add(key);
    });
    for (const collection of [
      'issuedDocuments',
      'receivedDocuments',
    ] as const) {
      const ids = new Set<string>();
      snapshot[collection].forEach((document, index) => {
        if (ids.has(document.id))
          ctx.addIssue({
            code: 'custom',
            path: [collection, index, 'id'],
            message: 'ID FIC duplicato.',
          });
        ids.add(document.id);
      });
    }
  });

export const bankExpenseRowSchema = z.object({
  date: z.string().date(),
  description: z
    .string()
    .min(1)
    .refine(
      (value) => value === normalizeBankDescription(value),
      'descrizione non normalizzata',
    ),
  // Signed: − debit, + credit. A net zero is not an economic movement.
  amount: z
    .string()
    .regex(/^-?(?:0|[1-9]\d*)\.\d{2}$/)
    .refine(
      (value) =>
        /^-?(?:0|[1-9]\d*)\.\d{2}$/.test(value) && !new Decimal(value).isZero(),
      'importo nullo',
    ),
  time: z
    .string()
    .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
    .optional(),
});
export const dateRangeSchema = z
  .object({ from: z.string().date(), to: z.string().date() })
  .strict()
  .refine((range) => range.from <= range.to, 'periodo non valido');
export const bankStatementSchema = z.object({
  bank: z.enum(bankNames),
  fileName: z.string(),
  rows: z.array(bankExpenseRowSchema),
  period: dateRangeSchema.optional(),
  skipped: z.record(z.string(), z.number().int().positive()),
});
export const bankExpenseRuleSchema = z.object({
  ...entity,
  matchText: z
    .string()
    .trim()
    .refine(
      (value) => normalizeBankRuleText(value).length > 0,
      'Inserisci almeno una lettera o un numero.',
    ),
  categoryId: uuid,
});

const bankExpenseSchema = bankExpenseRowSchema.extend({
  ...entity,
  categoryIds: z.array(uuid),
  excludedFromCalculations: z.boolean().optional(),
  accountId: uuid.optional(),
  source: bankExpenseRowSchema.strict().optional(),
});
export const bankAccountSchema = z.object({
  ...entity,
  name: z.string().trim().min(1),
  bank: z.enum(bankNames),
  coverage: z
    .array(dateRangeSchema)
    .refine(
      (ranges) =>
        ranges.every((range, i) => !i || ranges[i - 1]!.to < range.from),
      'periodi importati non ordinati o sovrapposti',
    )
    .optional(),
  lastImport: z
    .object({ at: iso, pending: z.number().int().nonnegative() })
    .strict()
    .optional(),
  // Signed: an overdrawn account has a negative balance.
  balance: z
    .object({
      date: z.string().date(),
      amount: z.string().regex(/^-?(?:0|[1-9]\d*)\.\d{2}$/),
    })
    .strict()
    .optional(),
});

export const cashDocumentSchema: z.ZodType<CashDocument> = z
  .object({
    bankAccounts: z.array(bankAccountSchema),
    bankExpenses: z.array(bankExpenseSchema),
    bankExpenseCategories: z.array(
      z.object({
        ...entity,
        name: z.string().trim().min(1),
        parentId: uuid.optional(),
        systemRole: z.literal('vat_taxes').optional(),
        excludedFromCalculations: z.boolean().optional(),
        business: z.boolean().optional(),
        icon: z
          .string()
          .regex(/^[A-Z][A-Za-z0-9]*$/)
          .optional(),
      }),
    ),
    bankExpenseRules: z.array(bankExpenseRuleSchema),
    financialSnapshot: financialSnapshotSchema.optional(),
    fiscalPaymentOverrides: z
      .array(
        z.object({
          year: z.number().int().min(2000).max(2200),
          total: moneyInput,
        }),
      )
      .superRefine((entries, ctx) => {
        const years = new Set<number>();
        entries.forEach((entry, index) => {
          if (years.has(entry.year))
            ctx.addIssue({
              code: 'custom',
              path: [index, 'year'],
              message: 'Correzione fiscale già presente per questo anno.',
            });
          years.add(entry.year);
        });
      })
      .optional(),
    schemaVersion: z.literal(CURRENT_SCHEMA_VERSION),
    documentId: uuid,
    revision: z.number().int().positive(),
    createdAt: iso,
    updatedAt: iso,
    settings: z.object({
      fuelTerritory: z.string().min(1).optional(),
      defaultDepartureSiteId: uuid.optional(),
      defaultVehicleId: uuid.optional(),
      fic: z.object({
        enabled: z.boolean(),
        company: z
          .object({ id: z.string().min(1), name: z.string().min(1) })
          .optional(),
        product: z
          .object({ id: z.string().min(1), name: z.string().min(1) })
          .optional(),
        taxProfile: z
          .object({
            acquiredAt: iso,
            hasProfessionalFund: z.boolean().optional(),
            companyType: z.string().optional(),
            companySubtype: z.string().optional(),
            profession: z.string().optional(),
            regime: z.string().optional(),
            profitCoefficient: decimal.optional(),
            contributionsPercentage: decimal.optional(),
            defaultVat: z
              .object({
                id: z.string().min(1),
                value: z.number().optional(),
                description: z.string().optional(),
              })
              .optional(),
          })
          .optional(),
        lastVerification: z
          .object({
            at: iso,
            result: z.enum(['success', 'error']),
            diagnostic: z.string().optional(),
          })
          .optional(),
      }),
    }),
    profiles: z.array(profileSchema),
    businessCosts: z.array(
      z.object({
        ...entity,
        category: nonBlank,
        description: nonBlank,
        monthlyAmount: moneyInput,
      }),
    ),
    vehicles: z.array(
      z.object({
        ...entity,
        name: nonBlank,
        fuel,
        consumption: positiveConsumption,
        consumptionUnit: z.enum(['km/l', 'kg/100km']),
        annualKm: boundedDecimal(1, '0', undefined, true),
        annualInsurance: moneyInput,
        annualTax: moneyInput,
        annualMaintenance: moneyInput,
        categoryId: uuid.optional(),
      }),
    ),
    sites: z.array(
      z.object({
        ...entity,
        name: nonBlank,
        address: z.string().min(1).optional(),
        client: ficClientRefSchema.optional(),
        location: resolvedLocationSchema.optional(),
      }),
    ),
    catalog: z.object({
      subItems: z.array(reusableSubItemSchema),
      templates: z.array(templateSchema),
    }),
    quotes: z.array(
      z.object({
        ...entity,
        number: z.number().int().positive(),
        customTitle: nonBlank.transform((title) => title.trim()).optional(),
        date: z.string().date(),
        profileId: uuid.optional(),
        profileSnapshot: profileSnapshotSchema.optional(),
        client: clientSnapshotSchema.optional(),
        mainSite: siteSnapshotSchema.optional(),
        items: z.array(quoteItemSchema),
        layout: z
          .array(
            z.discriminatedUnion('kind', [
              z.object({ kind: z.literal('item'), itemId: uuid }).strict(),
              z
                .object({
                  kind: z.literal('container'),
                  id: uuid,
                  name: nonBlank,
                  itemIds: z.array(uuid),
                })
                .strict(),
            ]),
          )
          .optional(),
        commission: moneyInput.optional(),
        snapshotRevision: z.number().int().nonnegative(),
        snapshotUpdatedAt: iso.optional(),
        exportAttempts: z.array(exportAttemptSchema),
      }),
    ),
    nextQuoteNumber: z.number().int().positive(),
  })
  .superRefine((document, ctx) => {
    const entityIds = new Set<string>();
    const register = (entity: { id: string }, path: (string | number)[]) => {
      if (entityIds.has(entity.id))
        ctx.addIssue({
          code: 'custom',
          path: [...path, 'id'],
          message: 'UUID locale duplicato',
        });
      entityIds.add(entity.id);
    };
    for (const key of [
      'profiles',
      'businessCosts',
      'vehicles',
      'sites',
      'bankAccounts',
      'bankExpenses',
      'bankExpenseCategories',
      'bankExpenseRules',
    ] as const)
      document[key].forEach((entity, index) => register(entity, [key, index]));
    document.catalog.subItems.forEach((entity, index) =>
      register(entity, ['catalog', 'subItems', index]),
    );
    document.catalog.templates.forEach((template, index) => {
      const path = ['catalog', 'templates', index];
      register(template, path);
      [...template.parameters, ...template.references].forEach((entry) =>
        register(entry, path),
      );
      template.items.forEach((item, itemIndex) => {
        const itemPath = [...path, 'items', itemIndex];
        register(item, itemPath);
        for (const step of flattenSteps(item.steps)) {
          register(step, itemPath);
          if (step.kind === 'choice')
            step.options.forEach((option) => register(option, itemPath));
        }
      });
    });
    const quoteNumbers = new Set<number>();
    document.quotes.forEach((quote, index) => {
      const path = ['quotes', index];
      if (quoteNumbers.has(quote.number))
        ctx.addIssue({
          code: 'custom',
          path: [...path, 'number'],
          message: 'Numero preventivo duplicato',
        });
      quoteNumbers.add(quote.number);
      if (quote.number >= document.nextQuoteNumber)
        ctx.addIssue({
          code: 'custom',
          path: ['nextQuoteNumber'],
          message: 'Il prossimo numero deve superare tutti i numeri assegnati',
        });
      register(quote, path);
      if (quote.layout) {
        const itemIds = new Set(quote.items.map((item) => item.id));
        const seen = new Set<string>();
        quote.layout.forEach((entry, layoutIndex) => {
          const entryPath = [...path, 'layout', layoutIndex];
          if (entry.kind === 'container') register(entry, entryPath);
          const ids = entry.kind === 'item' ? [entry.itemId] : entry.itemIds;
          for (const id of ids) {
            if (!itemIds.has(id) || seen.has(id))
              ctx.addIssue({
                code: 'custom',
                path: entryPath,
                message:
                  'Voce inesistente o ripetuta nella disposizione del preventivo.',
              });
            seen.add(id);
          }
        });
        if (quote.items.some((item) => !seen.has(item.id)))
          ctx.addIssue({
            code: 'custom',
            path: [...path, 'layout'],
            message:
              'Ogni voce deve avere una posizione nella disposizione del preventivo.',
          });
      }
      quote.items.forEach((item, itemIndex) => {
        const itemPath = [...path, 'items', itemIndex];
        register(item, itemPath);
        item.subItems.forEach((subItem, subIndex) =>
          register(subItem, [...itemPath, 'subItems', subIndex]),
        );
      });
      quote.exportAttempts.forEach((attempt, attemptIndex) =>
        register(attempt, [...path, 'exportAttempts', attemptIndex]),
      );
    });
    if (
      document.bankExpenseCategories.filter(
        (category) => category.systemRole === 'vat_taxes',
      ).length !== 1
    )
      ctx.addIssue({
        code: 'custom',
        path: ['bankExpenseCategories'],
        message:
          'È richiesta esattamente una categoria di sistema Imposte P.IVA.',
      });
    const categories = new Map(
      document.bankExpenseCategories.map((category) => [category.id, category]),
    );
    const names = new Set<string>();
    document.bankExpenseCategories.forEach((category, index) => {
      const path = ['bankExpenseCategories', index];
      // A migrated user category may share the system category's display name.
      const key = JSON.stringify([
        category.systemRole ?? '',
        category.parentId ?? '',
        category.name.trim().toLocaleLowerCase('it'),
      ]);
      if (names.has(key))
        ctx.addIssue({
          code: 'custom',
          path,
          message: 'Nome categoria già presente nello stesso livello',
        });
      names.add(key);
      if (category.systemRole === 'vat_taxes' && category.parentId)
        ctx.addIssue({
          code: 'custom',
          path: [...path, 'parentId'],
          message:
            'La categoria di sistema Imposte P.IVA deve restare una categoria principale',
        });
      if (
        category.parentId &&
        (category.parentId === category.id ||
          !categories.has(category.parentId) ||
          categories.get(category.parentId)?.parentId ||
          categories.get(category.parentId)?.systemRole === 'vat_taxes')
      )
        ctx.addIssue({
          code: 'custom',
          path,
          message:
            'Il padre deve essere una categoria principale utente esistente',
        });
    });
    const vehicleCategories = new Set<string>();
    document.vehicles.forEach((vehicle, index) => {
      if (!vehicle.categoryId) return;
      const category = categories.get(vehicle.categoryId);
      if (
        !category ||
        category.parentId ||
        category.systemRole ||
        vehicleCategories.has(vehicle.categoryId)
      )
        ctx.addIssue({
          code: 'custom',
          path: ['vehicles', index, 'categoryId'],
          message:
            'La categoria del veicolo deve essere una categoria principale utente esistente, di un solo veicolo',
        });
      vehicleCategories.add(vehicle.categoryId);
    });
    const accounts = new Set<string>();
    const accountNames = new Set<string>();
    document.bankAccounts.forEach((account, index) => {
      accounts.add(account.id);
      const name = account.name.trim().toLocaleLowerCase('it');
      if (accountNames.has(name))
        ctx.addIssue({
          code: 'custom',
          path: ['bankAccounts', index, 'name'],
          message: 'Nome conto duplicato',
        });
      accountNames.add(name);
    });
    document.bankExpenses.forEach((expense, index) => {
      const path = ['bankExpenses', index];
      if (expense.accountId && !accounts.has(expense.accountId))
        ctx.addIssue({
          code: 'custom',
          path: [...path, 'accountId'],
          message: 'Conto del movimento inesistente',
        });
      if (expense.categoryIds.some((id) => !categories.has(id)))
        ctx.addIssue({
          code: 'custom',
          path: [...path, 'categoryIds'],
          message: 'Categoria del movimento inesistente',
        });
      if (new Set(expense.categoryIds).size !== expense.categoryIds.length)
        ctx.addIssue({
          code: 'custom',
          path: [...path, 'categoryIds'],
          message: 'Categorie manuali duplicate',
        });
      // Identical movements are legitimate; only an import has a source.
      if (expense.source && !expense.accountId)
        ctx.addIssue({
          code: 'custom',
          path: [...path, 'source'],
          message: 'Movimento importato senza conto',
        });
    });
    document.bankExpenseRules.forEach((rule, index) => {
      const path = ['bankExpenseRules', index];
      if (!categories.has(rule.categoryId))
        ctx.addIssue({
          code: 'custom',
          path: [...path, 'categoryId'],
          message: 'Categoria della regola inesistente',
        });
    });
    const years = new Set<number>();
    for (const [index, profile] of document.profiles.entries()) {
      if (years.has(profile.year))
        ctx.addIssue({
          code: 'custom',
          path: ['profiles', index, 'year'],
          message: 'esiste già un profilo per questo anno',
        });
      years.add(profile.year);
    }
    if (
      document.settings.fic.enabled &&
      (!document.settings.fic.company || !document.settings.fic.product)
    )
      ctx.addIssue({
        code: 'custom',
        path: ['settings', 'fic'],
        message:
          'azienda e prodotto Consulenza sono obbligatori quando Fatture in Cloud è attivo',
      });
    if (
      document.settings.defaultDepartureSiteId &&
      !document.sites.some(
        (site) => site.id === document.settings.defaultDepartureSiteId,
      )
    )
      ctx.addIssue({
        code: 'custom',
        path: ['settings', 'defaultDepartureSiteId'],
        message: 'Sede di partenza predefinita inesistente',
      });
    if (
      document.settings.defaultVehicleId &&
      !document.vehicles.some(
        (vehicle) => vehicle.id === document.settings.defaultVehicleId,
      )
    )
      ctx.addIssue({
        code: 'custom',
        path: ['settings', 'defaultVehicleId'],
        message: 'Veicolo predefinito inesistente',
      });
  });

export const documentHeaderSchema = z.object({
  schemaVersion: z.number().int().positive(),
  documentId: uuid,
  revision: z.number().int().positive(),
  createdAt: iso,
  updatedAt: iso,
});
export function parseDocument(input: unknown): CashDocument {
  return cashDocumentSchema.parse(input);
}
