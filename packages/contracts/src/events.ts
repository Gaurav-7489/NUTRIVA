import { REVISION_STATUSES, SUPPLIER_ORDER_STATUSES, SUPPLIER_STATUSES } from '@nutriva/domain';
import { z } from 'zod';
import { idSchema, timestampSchema, versionSchema } from './schemas/common.ts';

const product = { revisionId: idSchema, variantId: idSchema, name: z.string(), organisationId: idSchema };

/**
 * Facts other parts of the system react to. Payloads carry IDs and the few words a notification
 * needs. They never carry contact details, prices paid or anything private to one party.
 */
export const eventPayloads = {
  SupplierSubmitted: z.object({ supplierId: idSchema, name: z.string() }),
  SupplierStatusChanged: z.object({
    supplierId: idSchema,
    organisationId: idSchema,
    name: z.string(),
    status: z.enum(SUPPLIER_STATUSES),
  }),
  SupplierFeedFailed: z.object({ supplierId: idSchema, organisationId: idSchema, name: z.string() }),
  LabelRead: z.object({ jobId: idSchema, organisationId: idSchema, succeeded: z.boolean() }),
  ProductSubmitted: z.object({ ...product, isResubmission: z.boolean() }),
  ProductReviewed: z.object({ ...product, outcome: z.enum(REVISION_STATUSES) }),
  ProductPublished: z.object(product),
  ProductSuspended: z.object(product),
  OfferChanged: z.object({ offerId: idSchema, variantId: idSchema }),
  OfferStockUpdated: z.object({ offerId: idSchema, variantId: idSchema }),
  OrderPlaced: z.object({
    orderId: idSchema,
    orderNumber: z.string(),
    customerId: idSchema,
    supplierOrders: z.array(z.object({ supplierOrderId: idSchema, organisationId: idSchema })),
  }),
  SupplierOrderStatusChanged: z.object({
    supplierOrderId: idSchema,
    orderId: idSchema,
    orderNumber: z.string(),
    customerId: idSchema,
    organisationId: idSchema,
    supplierName: z.string(),
    from: z.enum(SUPPLIER_ORDER_STATUSES),
    to: z.enum(SUPPLIER_ORDER_STATUSES),
  }),
  ProductRequested: z.object({ requestId: idSchema, reference: z.string() }),
  BusinessEnquiryReceived: z.object({ enquiryId: idSchema, reference: z.string() }),
} as const;

export type EventType = keyof typeof eventPayloads;
export const EVENT_TYPES = Object.keys(eventPayloads) as EventType[];
export type EventPayload<Type extends EventType> = z.infer<(typeof eventPayloads)[Type]>;

export const eventEnvelopeSchema = z.object({
  eventId: idSchema,
  eventType: z.enum(EVENT_TYPES as [EventType, ...EventType[]]),
  occurredAt: timestampSchema,
  aggregateId: idSchema,
  aggregateVersion: versionSchema,
  /** The supplier organisation the event belongs to, when there is exactly one. */
  tenantId: idSchema.nullable(),
  requestId: z.string(),
  payload: z.unknown(),
});
export type DomainEvent = {
  [Type in EventType]: Omit<z.infer<typeof eventEnvelopeSchema>, 'eventType' | 'payload'> & {
    eventType: Type;
    payload: EventPayload<Type>;
  };
}[EventType];

/** Checks a stored event before anything reacts to it. */
export function parseEvent(input: unknown): DomainEvent {
  const envelope = eventEnvelopeSchema.parse(input);
  return { ...envelope, payload: eventPayloads[envelope.eventType].parse(envelope.payload) } as DomainEvent;
}
