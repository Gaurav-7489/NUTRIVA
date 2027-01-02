import {
  BASKET_STRATEGIES,
  INELIGIBILITY_CODES,
  ORDER_EVIDENCE,
  ORDER_EXCEPTION_KINDS,
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  QUOTE_CHANGE_CODES,
  SUPPLIER_ORDER_STATUSES,
} from '@nutriva/domain';
import { z } from 'zod';
import {
  deliveryWindowSchema,
  idSchema,
  moneySchema,
  namedReferenceSchema,
  noteSchema,
  packSchema,
  storageClassSchema,
  textSchema,
  timestampSchema,
  versionSchema,
  zoneSchema,
} from './common.ts';

// Cart -------------------------------------------------------------------------------------------

const quantitySchema = z.int().min(1).max(999);

export const lineProductSchema = z.object({
  variantId: idSchema,
  slug: z.string(),
  name: z.string(),
  option: z.string(),
  pack: packSchema,
});
export const cartLineSchema = z.object({
  id: idSchema,
  offerId: idSchema,
  product: lineProductSchema,
  quantity: quantitySchema,
  unitPrice: moneySchema,
  lineTotal: moneySchema,
  /** Set when the price moved since the item was added. */
  previousUnitPrice: moneySchema.nullable(),
  issues: z.array(z.enum(INELIGIBILITY_CODES)),
});
export const cartSchema = z.object({
  id: idSchema,
  version: versionSchema,
  zone: zoneSchema.nullable(),
  /** One group per delivery: a supplier and a temperature lane. */
  groups: z.array(
    z.object({
      key: z.string(),
      supplier: namedReferenceSchema,
      lane: storageClassSchema,
      lines: z.array(cartLineSchema),
      items: moneySchema,
      delivery: moneySchema.nullable(),
      window: deliveryWindowSchema.nullable(),
    }),
  ),
  quantity: z.int().min(0),
  items: moneySchema,
  canCheckOut: z.boolean(),
});
export type Cart = z.infer<typeof cartSchema>;

/** `details` of OFFER_NOT_AVAILABLE. */
export const offerProblemSchema = z.object({ reasons: z.array(z.enum(INELIGIBILITY_CODES)) });

export const createCartResponseSchema = z.object({
  cart: cartSchema,
  /** Returned once. Whoever holds it controls the cart until a customer signs in. */
  cartToken: z.string(),
});
export const zoneQuerySchema = z.object({ zoneId: idSchema.optional() });
export const addItemSchema = z.strictObject({
  offerId: idSchema,
  quantity: quantitySchema,
  expectedVersion: versionSchema,
});
export const updateItemSchema = z
  .strictObject({
    quantity: quantitySchema.optional(),
    /** Another seller of the same product. */
    offerId: idSchema.optional(),
    expectedVersion: versionSchema,
  })
  .refine((body) => body.quantity !== undefined || body.offerId !== undefined, 'Nothing to change');
export const removeItemQuerySchema = zoneQuerySchema.extend({
  expectedVersion: z.coerce.number().pipe(versionSchema),
});

// Quote ------------------------------------------------------------------------------------------

export const quoteRequestSchema = z.strictObject({
  cartId: idSchema,
  cartVersion: versionSchema,
  zoneId: idSchema,
  strategy: z.enum(BASKET_STRATEGIES).default('as_selected'),
});
export const quoteLineSchema = z.object({
  lineId: idSchema,
  offerId: idSchema,
  product: lineProductSchema,
  quantity: quantitySchema,
  unitPrice: moneySchema,
  lineTotal: moneySchema,
  /** True when this strategy buys the line from a different seller than the one in the cart. */
  isSellerChanged: z.boolean(),
});
export const totalsSchema = z.object({
  items: moneySchema,
  delivery: moneySchema,
  total: moneySchema,
  includedTax: moneySchema,
  taxRateBasisPoints: z.int(),
});
export const quoteSchema = z.object({
  id: idSchema,
  cartId: idSchema,
  strategy: z.enum(BASKET_STRATEGIES),
  zone: zoneSchema,
  shipments: z.array(
    z.object({
      key: z.string(),
      supplier: namedReferenceSchema,
      lane: storageClassSchema,
      lines: z.array(quoteLineSchema),
      items: moneySchema,
      delivery: moneySchema,
      total: moneySchema,
      window: deliveryWindowSchema,
    }),
  ),
  totals: totalsSchema,
  completeBy: z.iso.date(),
  /** False when the basket was too large to try every combination. */
  isOptimal: z.boolean(),
  termsVersion: z.string(),
  policyVersion: z.string(),
  expiresAt: timestampSchema,
});
export type Quote = z.infer<typeof quoteSchema>;

/** `details` of BASKET_NOT_DELIVERABLE: every reason this basket cannot be delivered as asked. */
export const basketProblemsSchema = z.object({
  problems: z.array(
    z.discriminatedUnion('code', [
      z.object({ code: z.literal('LINE_UNAVAILABLE'), lineId: idSchema }),
      z.object({ code: z.literal('INSUFFICIENT_STOCK'), offerId: idSchema }),
      z.object({
        code: z.literal('BELOW_MINIMUM_ORDER'),
        supplier: z.string(),
        lane: storageClassSchema,
        minimum: moneySchema,
        shortfall: moneySchema,
      }),
    ]),
  ),
});
export type BasketProblems = z.infer<typeof basketProblemsSchema>;

export const confirmRequestSchema = z.strictObject({
  quoteId: idSchema,
  acceptedTermsVersion: z.string().max(60),
});
/** `details` of QUOTE_EXPIRED and QUOTE_CHANGED. The customer must confirm the new quote. */
export const quoteConflictSchema = z.object({
  quote: quoteSchema.nullable(),
  changes: z.array(
    z.object({
      code: z.enum(QUOTE_CHANGE_CODES),
      subject: z.string().nullable(),
      before: z.union([z.string(), z.number()]).nullable(),
      after: z.union([z.string(), z.number()]).nullable(),
    }),
  ),
});
export type QuoteConflict = z.infer<typeof quoteConflictSchema>;

// Orders -----------------------------------------------------------------------------------------

export const orderLineSchema = z.object({
  id: idSchema,
  product: lineProductSchema,
  sku: z.string(),
  quantity: quantitySchema,
  unitPrice: moneySchema,
  lineTotal: moneySchema,
  /** The exact label revision that was on sale. */
  revisionId: idSchema,
});
export const supplierOrderSchema = z.object({
  id: idSchema,
  orderId: idSchema,
  orderNumber: z.string(),
  version: versionSchema,
  supplier: namedReferenceSchema,
  lane: storageClassSchema,
  status: z.enum(SUPPLIER_ORDER_STATUSES),
  statusReason: z.string().nullable(),
  promised: deliveryWindowSchema,
  acceptBy: timestampSchema,
  placedAt: timestampSchema,
  zone: z.string(),
  lines: z.array(orderLineSchema),
  items: moneySchema,
  delivery: moneySchema,
  total: moneySchema,
  tracking: z
    .object({
      reference: z.string(),
      attempt: z.int(),
      dispatchedAt: timestampSchema,
      dispatchTemperatureCelsius: z.number().nullable(),
    })
    .nullable(),
  timeline: z.array(
    z.object({
      status: z.enum(SUPPLIER_ORDER_STATUSES),
      at: timestampSchema,
      by: z.enum(['customer', 'supplier', 'staff', 'system']),
      reason: z.string().nullable(),
    }),
  ),
  /** What the person reading this may do next, and what each step needs. */
  actions: z.array(
    z.object({ to: z.enum(SUPPLIER_ORDER_STATUSES), requires: z.array(z.enum(ORDER_EVIDENCE)) }),
  ),
  isSimulated: z.boolean(),
});
export type SupplierOrder = z.infer<typeof supplierOrderSchema>;

export const orderSummarySchema = z.object({
  id: idSchema,
  number: z.string(),
  status: z.enum(ORDER_STATUSES),
  paymentStatus: z.enum(PAYMENT_STATUSES),
  placedAt: timestampSchema,
  total: moneySchema,
  quantity: z.int(),
  shipments: z.array(z.object({ supplier: z.string(), status: z.enum(SUPPLIER_ORDER_STATUSES) })),
  isSimulated: z.boolean(),
});
export type OrderSummary = z.infer<typeof orderSummarySchema>;

export const orderDetailSchema = orderSummarySchema.extend({
  version: versionSchema,
  zone: z.string(),
  totals: totalsSchema,
  refundDue: moneySchema,
  supplierOrders: z.array(supplierOrderSchema),
  exceptions: z.array(
    z.object({
      id: idSchema,
      kind: z.enum(ORDER_EXCEPTION_KINDS),
      supplierOrderId: idSchema,
      detail: z.string().nullable(),
      createdAt: timestampSchema,
      isResolved: z.boolean(),
    }),
  ),
});
export type OrderDetail = z.infer<typeof orderDetailSchema>;

export const resolveExceptionSchema = z.strictObject({ resolution: noteSchema });
export const transitionRequestSchema = z.strictObject({
  expectedStatus: z.enum(SUPPLIER_ORDER_STATUSES),
  nextStatus: z.enum(SUPPLIER_ORDER_STATUSES),
  reason: noteSchema.optional(),
  trackingReference: textSchema(60, 3).optional(),
  dispatchTemperatureCelsius: z.number().min(-40).max(40).optional(),
});
export type TransitionRequest = z.infer<typeof transitionRequestSchema>;
