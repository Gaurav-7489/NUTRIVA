import {
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_CHANNELS,
  ORDER_STATUSES,
  ORGANISATION_ROLES,
  REVISION_STATUSES,
  RUNTIME_MODES,
  STAFF_ROLES,
  SUPPLIER_ORDER_STATUSES,
} from '@nutriva/domain';
import { z } from 'zod';
import {
  categoryCodeSchema,
  idSchema,
  localeSchema,
  moneySchema,
  namedReferenceSchema,
  noteSchema,
  textSchema,
  timestampSchema,
} from './common.ts';
import { connectionSchema, documentSchema, supplierStatusSchema } from './supply.ts';

// Identity ---------------------------------------------------------------------------------------

export const identitySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('guest') }),
  z.object({ kind: z.literal('customer'), userId: idSchema, name: z.string() }),
  z.object({
    kind: z.literal('supplier'),
    userId: idSchema,
    name: z.string(),
    role: z.enum(ORGANISATION_ROLES),
    supplier: z.object({ id: idSchema, name: z.string(), status: supplierStatusSchema }),
  }),
  z.object({
    kind: z.literal('staff'),
    userId: idSchema,
    name: z.string(),
    roles: z.array(z.enum(STAFF_ROLES)),
    permissions: z.array(z.string()),
  }),
]);
export type Identity = z.infer<typeof identitySchema>;
export const sessionSchema = z.object({
  token: z.string(),
  expiresAt: timestampSchema,
  identity: identitySchema,
});
export type Session = z.infer<typeof sessionSchema>;

// Notifications ----------------------------------------------------------------------------------

/** Message keys. The screen supplies the words in the reader's language. */
export const NOTIFICATION_TEMPLATES = [
  'supplier_application_received',
  'supplier_status_changed',
  'supplier_feed_failed',
  'label_read',
  'label_unreadable',
  'product_submitted',
  'product_reviewed',
  'product_published',
  'product_suspended',
  'order_placed',
  'order_received',
  'delivery_status_changed',
  'supplier_order_status_changed',
  'order_needs_attention',
  'product_requested',
  'business_enquiry_received',
] as const;
export type NotificationTemplate = (typeof NOTIFICATION_TEMPLATES)[number];

export const notificationSchema = z.object({
  id: idSchema,
  template: z.enum(NOTIFICATION_TEMPLATES),
  parameters: z.record(z.string(), z.union([z.string(), z.number()])),
  category: z.enum(NOTIFICATION_CATEGORIES),
  createdAt: timestampSchema,
  /** What outside channels did with it. `simulated` means nothing was sent. */
  channels: z.array(
    z.object({
      channel: z.enum(NOTIFICATION_CHANNELS),
      outcome: z.enum(['simulated', 'sent', 'failed', 'no_permission']),
    }),
  ),
});
export type Notification = z.infer<typeof notificationSchema>;
export const notificationPreferenceSchema = z.strictObject({
  channel: z.enum(NOTIFICATION_CHANNELS),
  category: z.enum(NOTIFICATION_CATEGORIES),
  isEnabled: z.boolean(),
});

// Demand -----------------------------------------------------------------------------------------

export const DEMAND_STATUSES = ['new', 'reviewed', 'resolved'] as const;
export const productRequestInputSchema = z.strictObject({
  wanted: textSchema(200, 2),
  categoryCode: categoryCodeSchema.optional(),
  zoneId: idSchema.optional(),
});
export const businessEnquiryInputSchema = z.strictObject({
  organisationName: textSchema(160, 2),
  contactEmail: z
    .email()
    .max(200)
    .transform((email) => email.toLowerCase()),
  interest: noteSchema,
  monthlyQuantity: z.int().min(1).max(1_000_000).optional(),
  zoneId: idSchema.optional(),
  /** Permission to be contacted about this enquiry. There is no enquiry without it. */
  consent: z.literal(true),
});
export const receiptSchema = z.object({ reference: z.string() });
export const triageSchema = z.strictObject({ status: z.enum(['reviewed', 'resolved']) });
export const productRequestSchema = z.object({
  id: idSchema,
  reference: z.string(),
  wanted: z.string(),
  categoryCode: categoryCodeSchema.nullable(),
  zone: z.string().nullable(),
  locale: localeSchema,
  status: z.enum(DEMAND_STATUSES),
  createdAt: timestampSchema,
});
export const businessEnquirySchema = z.object({
  id: idSchema,
  reference: z.string(),
  organisationName: z.string(),
  contactEmail: z.string(),
  interest: z.string(),
  monthlyQuantity: z.int().nullable(),
  zone: z.string().nullable(),
  status: z.enum(DEMAND_STATUSES),
  createdAt: timestampSchema,
});

// Dashboards -------------------------------------------------------------------------------------

/** Work waiting for a person. Each row links to the screen where it can be done. */
export const SUPPLIER_TASKS = [
  'accept_orders',
  'dispatch_orders',
  'correct_submissions',
  'confirm_stock',
  'renew_documents',
] as const;
export const ADMIN_TASKS = [
  'review_products',
  'publish_products',
  'review_suppliers',
  'resolve_exceptions',
  'late_acceptance',
  'failing_connections',
  'product_requests',
  'business_enquiries',
] as const;
const taskOf = <const Kinds extends readonly [string, ...string[]]>(kinds: Kinds) =>
  z.object({ kind: z.enum(kinds), count: z.int().min(0) });

export const supplierOverviewSchema = z.object({
  supplier: namedReferenceSchema.extend({
    status: supplierStatusSchema,
    statusReason: z.string().nullable(),
  }),
  tasks: z.array(taskOf(SUPPLIER_TASKS)),
  documents: z.array(documentSchema),
  connection: connectionSchema.nullable(),
});
export type SupplierOverview = z.infer<typeof supplierOverviewSchema>;
/** Only tasks the signed-in role may act on. */
export const adminOverviewSchema = z.object({ tasks: z.array(taskOf(ADMIN_TASKS)) });
export type AdminOverview = z.infer<typeof adminOverviewSchema>;

export const rangeQuerySchema = z.object({ days: z.coerce.number().int().min(1).max(90).default(30) });
const countBy = <Key extends z.ZodType>(key: Key) => z.array(z.object({ key, count: z.int().min(0) }));
export const supplierAnalyticsSchema = z.object({
  days: z.int(),
  ordersByStatus: countBy(z.enum(SUPPLIER_ORDER_STATUSES)),
  /** Items and delivery for orders that were not rejected or cancelled. Simulated in demo mode. */
  orderValue: moneySchema,
  topProducts: z.array(z.object({ variantId: idSchema, name: z.string(), quantity: z.int() })),
});
export const adminAnalyticsSchema = z.object({
  days: z.int(),
  ordersByStatus: countBy(z.enum(ORDER_STATUSES)),
  revisionsByStatus: countBy(z.enum(REVISION_STATUSES)),
  searches: z.int(),
  searchesWithoutResults: z.int(),
  /** Search words that found nothing, most frequent first. */
  unmetTerms: countBy(z.string()),
});

export const auditEntrySchema = z.object({
  id: idSchema,
  occurredAt: timestampSchema,
  actor: z.string(),
  action: z.string(),
  entityType: z.string(),
  entityId: idSchema,
  reason: z.string().nullable(),
  requestId: z.string(),
});

// System and demo --------------------------------------------------------------------------------

export const systemStatusSchema = z.object({
  mode: z.enum(RUNTIME_MODES),
  /** Changes whenever shared data changes. Screens refresh when it does. */
  revision: z.string(),
  now: timestampSchema,
});
export type SystemStatus = z.infer<typeof systemStatusSchema>;

export const personaSchema = z.object({
  id: z.string(),
  app: z.enum(['storefront', 'supplier', 'admin']),
  name: z.string(),
  description: z.string(),
});
export type Persona = z.infer<typeof personaSchema>;
export const personaSessionSchema = z.strictObject({ personaId: z.string().max(60) });

export const otpRequestSchema = z.strictObject({ contact: z.string().trim().min(5).max(200) });
export const otpChallengeSchema = z.object({
  challengeId: idSchema,
  expiresAt: timestampSchema,
  /** Shown on screen because no message is sent. This endpoint exists only in demo mode. */
  demoCode: z.string(),
});
export const otpConfirmSchema = z.strictObject({
  challengeId: idSchema,
  code: z.string().regex(/^\d{6}$/),
});

export const resetResultSchema = z.object({ fixtureVersion: z.string(), seededAt: timestampSchema });
export const scenarioSchema = z.object({
  id: z.string(),
  title: z.string(),
  /** What to do and what should happen, in order. */
  steps: z.array(z.string()),
});
export const sampleLabelSchema = z.object({ id: z.string(), title: z.string(), description: z.string() });
export const sampleEvidenceSchema = z.strictObject({ sampleLabelId: z.string().max(60) });
export const evidenceReceiptSchema = z.object({ evidenceId: idSchema });
