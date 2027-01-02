import type { StaffPermission } from '@nutriva/auth';
import { type DomainEvent, type NotificationTemplate, parseEvent } from '@nutriva/contracts';
import { operations } from '@nutriva/db';
import { NOTIFICATION_CHANNELS, type SupplierOrderStatus } from '@nutriva/domain';
import type { Context } from '../context.ts';

interface Message {
  readonly recipient: operations.Recipient;
  readonly template: NotificationTemplate;
  readonly parameters: Readonly<Record<string, string>>;
}

/** Steps a customer waits for. Packing progress is visible on the order, but is not worth a message. */
const CUSTOMER_STEPS: readonly SupplierOrderStatus[] = [
  'accepted',
  'dispatched',
  'delivered',
  'delivery_failed',
  'rejected',
  'cancelled',
];
/** Steps that somebody other than the supplier took. */
const SUPPLIER_STEPS: readonly SupplierOrderStatus[] = ['completed', 'cancelled'];
const TROUBLE: readonly SupplierOrderStatus[] = ['rejected', 'cancelled', 'delivery_failed'];

/** Who should hear about an event. Screens turn the template into words in the reader's language. */
function messagesFor(event: DomainEvent): Message[] {
  const staff = (
    staffPermission: StaffPermission,
    template: NotificationTemplate,
    parameters: Message['parameters'],
  ): Message => ({ recipient: { staffPermission }, template, parameters });
  const organisation = (
    organisationId: string,
    template: NotificationTemplate,
    parameters: Message['parameters'],
  ): Message => ({ recipient: { organisationId }, template, parameters });
  const person = (
    userId: string,
    template: NotificationTemplate,
    parameters: Message['parameters'],
  ): Message => ({ recipient: { userId }, template, parameters });

  switch (event.eventType) {
    case 'SupplierSubmitted': {
      const { name } = event.payload;
      return [staff('supplier.decide', 'supplier_application_received', { name })];
    }
    case 'SupplierStatusChanged': {
      const { organisationId, status } = event.payload;
      return [organisation(organisationId, 'supplier_status_changed', { status })];
    }
    case 'SupplierFeedFailed': {
      const { organisationId, name } = event.payload;
      return [
        staff('supplier.decide', 'supplier_feed_failed', { name }),
        organisation(organisationId, 'supplier_feed_failed', { name }),
      ];
    }
    case 'LabelRead': {
      const { organisationId, succeeded } = event.payload;
      return [organisation(organisationId, succeeded ? 'label_read' : 'label_unreadable', {})];
    }
    case 'ProductSubmitted': {
      const { name } = event.payload;
      return [staff('review.decide', 'product_submitted', { name })];
    }
    case 'ProductReviewed': {
      const { organisationId, name, outcome } = event.payload;
      // "We are looking at it" needs no message. The decision does.
      if (outcome === 'in_review') return [];
      return [organisation(organisationId, 'product_reviewed', { name, outcome })];
    }
    case 'ProductPublished': {
      const { organisationId, name } = event.payload;
      return [organisation(organisationId, 'product_published', { name })];
    }
    case 'ProductSuspended': {
      const { organisationId, name } = event.payload;
      return [organisation(organisationId, 'product_suspended', { name })];
    }
    case 'OrderPlaced': {
      const { customerId, orderNumber, supplierOrders } = event.payload;
      const organisations = new Set(supplierOrders.map((child) => child.organisationId));
      return [
        person(customerId, 'order_placed', { orderNumber }),
        ...[...organisations].map((id) => organisation(id, 'order_received', { orderNumber })),
      ];
    }
    case 'SupplierOrderStatusChanged': {
      const { customerId, organisationId, orderNumber, supplierName, to: status } = event.payload;
      const messages: Message[] = [];
      if (CUSTOMER_STEPS.includes(status)) {
        messages.push(person(customerId, 'delivery_status_changed', { orderNumber, supplierName, status }));
      }
      if (SUPPLIER_STEPS.includes(status)) {
        messages.push(organisation(organisationId, 'supplier_order_status_changed', { orderNumber, status }));
      }
      if (TROUBLE.includes(status)) {
        messages.push(
          staff('order.intervene', 'order_needs_attention', { orderNumber, supplierName, status }),
        );
      }
      return messages;
    }
    case 'ProductRequested':
      return [staff('demand.triage', 'product_requested', { reference: event.payload.reference })];
    case 'BusinessEnquiryReceived':
      return [staff('demand.triage', 'business_enquiry_received', { reference: event.payload.reference })];
    // Prices and stock are always read live, so nothing has to be refreshed or announced.
    case 'OfferChanged':
    case 'OfferStockUpdated':
      return [];
  }
}

type StoredEvent = NonNullable<Awaited<ReturnType<typeof operations.claimNextEvent>>>;

/** Reacts to a claimed event and marks it as done, in the transaction that claimed it. */
export async function handleEvent(context: Context, stored: StoredEvent): Promise<void> {
  const { id: eventId, occurredAt } = stored;
  await react(context, parseEvent({ ...stored, eventId, occurredAt: occurredAt.toISOString() }));
  await operations.markEventProcessed(context.db, eventId);
}

/** Writes the inbox entries for an event. Organisations and staff only have the in-app inbox. */
async function react(context: Context, event: DomainEvent): Promise<void> {
  const { db, now } = context;
  for (const message of messagesFor(event)) {
    const notificationId = await operations.createNotification(db, {
      eventId: event.eventId,
      category: 'transactional',
      createdAt: now,
      ...message,
    });
    if (!notificationId || !('userId' in message.recipient)) continue;
    for (const channel of NOTIFICATION_CHANNELS) {
      await operations.enqueueJob(db, {
        kind: 'deliver_message',
        dedupeKey: `deliver_message:${notificationId}:${channel}`,
        payload: { notificationId, channel },
        runAt: now,
      });
    }
  }
}
