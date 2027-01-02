import {
  ALLERGEN_DECLARATIONS,
  CLAIM_KINDS,
  CLAIM_STATUSES,
  DOCUMENT_HEALTH,
  DOCUMENT_KINDS,
  EVIDENCE_KINDS,
  FACT_STATUSES,
  LABEL_FLAG_CODES,
  NUTRITION_BASES,
  OFFER_STATUSES,
  PUBLICATION_BLOCKER_CODES,
  REVISION_SOURCES,
  REVISION_STATUSES,
  STOCK_SOURCES,
  SUPPLIER_ORIGINS,
  SUPPLIER_STATUSES,
} from '@nutriva/domain';
import { z } from 'zod';
import { allergenSchema, nutrientSchema } from './catalogue.ts';
import {
  calendarDateSchema,
  categoryCodeSchema,
  dietCodeSchema,
  idSchema,
  measureUnitSchema,
  moneySchema,
  namedReferenceSchema,
  noteSchema,
  packSchema,
  priceSchema,
  storageClassSchema,
  textSchema,
  timestampSchema,
  versionSchema,
} from './common.ts';

// Suppliers --------------------------------------------------------------------------------------

export const supplierStatusSchema = z.enum(SUPPLIER_STATUSES);
export const documentSchema = z.object({
  kind: z.enum(DOCUMENT_KINDS),
  health: z.enum(DOCUMENT_HEALTH),
  isRequired: z.boolean(),
  expiresOn: calendarDateSchema.nullable(),
  reason: z.string().nullable(),
});
export const connectionSchema = z.object({
  kind: z.enum(['manual', 'simulated_feed']),
  status: z.enum(['healthy', 'failing', 'paused']),
  lastSuccessAt: timestampSchema.nullable(),
  lastError: z.string().nullable(),
});
export const supplierSummarySchema = z.object({
  id: idSchema,
  name: z.string(),
  status: supplierStatusSchema,
  origin: z.enum(SUPPLIER_ORIGINS),
  lanes: z.array(storageClassSchema),
  documentsOutstanding: z.int().min(0),
  activeOffers: z.int().min(0),
  updatedAt: timestampSchema,
  isSimulated: z.boolean(),
});
export const supplierDetailSchema = supplierSummarySchema.extend({
  version: versionSchema,
  legalName: z.string(),
  contactEmail: z.string(),
  summary: z.string().nullable(),
  statusReason: z.string().nullable(),
  requestedCategories: z.array(categoryCodeSchema),
  documents: z.array(documentSchema),
  connection: connectionSchema.nullable(),
  actions: z.array(z.object({ to: supplierStatusSchema, requiresReason: z.boolean() })),
});
export type SupplierDetail = z.infer<typeof supplierDetailSchema>;

const emailSchema = z
  .email()
  .max(200)
  .transform((email) => email.toLowerCase());
export const supplierApplicationSchema = z.strictObject({
  legalName: textSchema(160, 2),
  tradingName: textSchema(120, 2),
  contactEmail: emailSchema,
  categories: z.array(categoryCodeSchema).min(1).max(11),
  lanes: z.array(storageClassSchema).min(1).max(3),
  summary: z.string().trim().max(600).optional(),
});
export const supplierInvitationSchema = supplierApplicationSchema.omit({ summary: true });
export const applicationReceiptSchema = z.object({ supplierId: idSchema, status: supplierStatusSchema });
export const supplierDecisionSchema = z.strictObject({
  expectedVersion: versionSchema,
  nextStatus: supplierStatusSchema,
  reason: noteSchema.optional(),
  /** Decisions on individual documents, recorded together with the status change. */
  documents: z
    .array(
      z.strictObject({
        kind: z.enum(DOCUMENT_KINDS),
        status: z.enum(['approved', 'rejected']),
        expiresOn: calendarDateSchema.optional(),
        reason: noteSchema.optional(),
      }),
    )
    .max(DOCUMENT_KINDS.length)
    .default([]),
});

// Submissions ------------------------------------------------------------------------------------

const amountSchema = z.number().min(0).max(100_000);

/** Candidate facts from a label. `null` means the label does not state the value. */
export const submissionContentSchema = z.strictObject({
  brandName: textSchema(80, 2),
  productName: textSchema(120, 2),
  productNameAr: textSchema(120, 2).nullable(),
  option: z.string().trim().max(60),
  optionAr: z.string().trim().max(60),
  categoryCode: categoryCodeSchema,
  gtin: z
    .string()
    .regex(/^(\d{8}|\d{12,14})$/, 'A barcode has 8, 12, 13 or 14 digits')
    .nullable(),
  pack: z.strictObject({ quantity: z.number().positive().max(100_000), unit: measureUnitSchema }),
  storage: storageClassSchema,
  summary: z.string().trim().max(600).nullable(),
  serving: z.strictObject({ size: z.number().positive().max(10_000), unit: measureUnitSchema }).nullable(),
  servingsPerPack: z.number().positive().max(1_000).nullable(),
  basis: z.enum(NUTRITION_BASES),
  nutrition: z.partialRecord(nutrientSchema, amountSchema.nullable()),
  ingredients: z.array(textSchema(160)).max(80),
  allergens: z
    .array(z.strictObject({ allergen: allergenSchema, declaration: z.enum(ALLERGEN_DECLARATIONS) }))
    .max(14),
  diets: z.array(dietCodeSchema).max(3),
});
export type SubmissionContent = z.infer<typeof submissionContentSchema>;

export const labelFlagSchema = z.object({
  code: z.enum(LABEL_FLAG_CODES),
  field: z.string(),
  expected: z.string().nullable(),
  found: z.string().nullable(),
});
export const decisionSchema = z.object({
  outcome: z.enum(REVISION_STATUSES),
  note: z.string().nullable(),
  fieldNotes: z.record(z.string(), z.string()),
  decidedAt: timestampSchema,
});
export const submissionSummarySchema = z.object({
  id: idSchema,
  variantId: idSchema,
  name: z.string(),
  option: z.string(),
  brand: z.string(),
  categoryCode: categoryCodeSchema,
  pack: packSchema,
  revisionNo: z.int(),
  status: z.enum(REVISION_STATUSES),
  source: z.enum(REVISION_SOURCES),
  supplier: namedReferenceSchema,
  submittedAt: timestampSchema.nullable(),
  updatedAt: timestampSchema,
  isSimulated: z.boolean(),
});
export const evidenceSchema = z.object({
  id: idSchema,
  kind: z.enum(EVIDENCE_KINDS),
  fileName: z.string(),
  mediaType: z.string(),
  checksum: z.string(),
  isSimulated: z.boolean(),
});
export const submissionDetailSchema = submissionSummarySchema.extend({
  version: versionSchema,
  content: submissionContentSchema,
  /** How sure the label reader was, 0 to 1. This is not proof. */
  confidence: z.partialRecord(nutrientSchema, z.number()),
  evidence: z.array(evidenceSchema),
  flags: z.array(labelFlagSchema),
  decisions: z.array(decisionSchema),
  canEdit: z.boolean(),
  canSubmit: z.boolean(),
});
export type SubmissionDetail = z.infer<typeof submissionDetailSchema>;

export const createSubmissionSchema = z.union([
  /** Start from a finished label reading. */
  z.strictObject({ extractionJobId: idSchema }),
  /** Propose a correction to a product this supplier already submitted, with a newer label if any. */
  z.strictObject({ variantId: idSchema, evidenceId: idSchema.optional() }),
  /** Type everything in by hand. */
  z.strictObject({ content: submissionContentSchema, evidenceId: idSchema.optional() }),
]);
export const updateSubmissionSchema = z.strictObject({
  expectedVersion: versionSchema,
  content: submissionContentSchema,
  /** Replaces the label that reviewers compare the content with. */
  evidenceId: idSchema.optional(),
});
export const submitSubmissionSchema = z.strictObject({ expectedVersion: versionSchema });

export const extractionRequestSchema = z.strictObject({ evidenceId: idSchema });
export const extractionJobSchema = z.object({
  id: idSchema,
  evidenceId: idSchema,
  status: z.enum(['queued', 'running', 'succeeded', 'failed']),
  errorCode: z.string().nullable(),
  result: z
    .object({
      reader: z.string(),
      isSimulated: z.boolean(),
      content: submissionContentSchema,
      confidence: z.partialRecord(nutrientSchema, z.number()),
      flags: z.array(labelFlagSchema),
    })
    .nullable(),
});
export type ExtractionJob = z.infer<typeof extractionJobSchema>;

// Review -----------------------------------------------------------------------------------------

export const reviewDetailSchema = submissionDetailSchema.extend({
  factStatus: z.object({
    nutrition: z.partialRecord(nutrientSchema, z.enum(FACT_STATUSES)),
    ingredients: z.enum(FACT_STATUSES),
    allergens: z.enum(FACT_STATUSES),
  }),
  claims: z.array(z.object({ kind: z.enum(CLAIM_KINDS), code: z.string(), status: z.enum(CLAIM_STATUSES) })),
  supplierStatus: supplierStatusSchema,
  /** What is live today, for a side-by-side check of a correction. */
  published: submissionContentSchema.nullable(),
  blockers: z.array(z.object({ code: z.enum(PUBLICATION_BLOCKER_CODES), subject: z.string().nullable() })),
  /** Same barcode or same brand, name and size. A person decides; nothing merges by itself. */
  possibleDuplicates: z.array(
    z.object({
      variantId: idSchema,
      name: z.string(),
      supplier: z.string().nullable(),
      isPublished: z.boolean(),
    }),
  ),
  actions: z.array(z.enum(REVISION_STATUSES)),
});
export type ReviewDetail = z.infer<typeof reviewDetailSchema>;

export const reviewDecisionSchema = z.strictObject({
  expectedVersion: versionSchema,
  outcome: z.enum(['in_review', 'correction_required', 'rejected', 'approved']),
  note: noteSchema.optional(),
  /** Messages for single fields, such as `{ "sugars": "The label says 4.2 g" }`. */
  fieldNotes: z.record(z.string().max(40), textSchema(300)).optional(),
  /** What the reviewer checked against the evidence. Required for an approval. */
  verified: z
    .strictObject({
      nutrients: z.array(nutrientSchema),
      ingredients: z.boolean(),
      allergens: z.boolean(),
      claims: z.array(
        z.strictObject({
          kind: z.enum(CLAIM_KINDS),
          code: z.string().max(60),
          status: z.enum(['verified', 'rejected']),
        }),
      ),
    })
    .optional(),
});
export const publishSchema = z.strictObject({ revisionId: idSchema, expectedVersion: versionSchema });
export const suspendSchema = z.strictObject({ reason: noteSchema });
export const publicationSchema = z.object({
  variantId: idSchema,
  slug: z.string(),
  status: z.enum(['unpublished', 'published', 'suspended', 'archived']),
  revisionId: idSchema,
  /** Open supplier orders containing this product. Staff must look at each after a suspension. */
  affectedSupplierOrders: z.int().min(0),
});

// Offers and stock -------------------------------------------------------------------------------

export const supplierOfferSchema = z.object({
  id: idSchema,
  version: versionSchema,
  sku: z.string(),
  product: z.object({
    variantId: idSchema,
    name: z.string(),
    option: z.string(),
    pack: packSchema,
    storage: storageClassSchema,
    isPublished: z.boolean(),
  }),
  price: moneySchema,
  minQuantity: z.int(),
  maxQuantity: z.int().nullable(),
  status: z.enum(OFFER_STATUSES),
  stock: z.object({
    onHand: z.int(),
    reserved: z.int(),
    available: z.int(),
    source: z.enum(STOCK_SOURCES),
    freshness: z.enum(['fresh', 'ageing', 'stale']),
    confirmedAt: timestampSchema,
  }),
  isSimulated: z.boolean(),
});
export type SupplierOffer = z.infer<typeof supplierOfferSchema>;

export const createOfferSchema = z.strictObject({
  variantId: idSchema,
  sku: textSchema(60),
  price: priceSchema,
  minQuantity: z.int().min(1).max(999).default(1),
  onHand: z.int().min(0).max(1_000_000),
});
export const updateOfferSchema = z
  .strictObject({
    expectedVersion: versionSchema,
    price: priceSchema.optional(),
    minQuantity: z.int().min(1).max(999).optional(),
    status: z.enum(['active', 'paused']).optional(),
  })
  .refine((body) => Object.keys(body).length > 1, 'Nothing to change');
export const stockUpdateSchema = z.strictObject({
  onHand: z.int().min(0).max(1_000_000),
  /** When the quantity was counted. Defaults to now and cannot be in the future. */
  sourceEventAt: timestampSchema.optional(),
  /** The supplier system's own event ID. A repeated ID changes nothing. */
  externalEventId: textSchema(120).optional(),
});
export const stockUpdateResultSchema = z.object({
  outcome: z.enum(['applied', 'duplicate_event', 'older_event']),
  offer: supplierOfferSchema,
});
