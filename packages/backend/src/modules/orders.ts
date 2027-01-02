import { type Actor, requireActor, staffPermissions } from '@nutriva/auth';
import type {
  coreEndpoints,
  OrderDetail,
  OrderSummary,
  SupplierOrder,
  TransitionRequest,
} from '@nutriva/contracts';
import { offers, orders } from '@nutriva/db';
import {
  availableTransitions,
  checkTransition,
  isClosedWithoutDelivery,
  money,
  type OrderActor,
  type OrderEvidence,
  type OrderExceptionKind,
  projectOrderStatus,
  refundDueMinor,
  type SupplierOrderStatus,
  supplierOrderRules,
} from '@nutriva/domain';
import type { Context, HandlersOf } from '../context.ts';
import { localised } from '../present.ts';
import { found, notFound, Problem, staleVersion } from '../problem.ts';
import { audit, emit } from '../record.ts';

/** The part a signed-in person plays in fulfilment. Most staff roles may only look. */
function orderRole(actor: Actor): OrderActor | null {
  if (actor.kind === 'supplier' || actor.kind === 'customer' || actor.kind === 'system') return actor.kind;
  if (actor.kind === 'staff' && staffPermissions(actor.roles).includes('order.intervene'))
    return 'operations';
  return null;
}

// Presenting -------------------------------------------------------------------------------------

function presentSupplierOrder(context: Context, record: orders.SupplierOrderRecord): SupplierOrder {
  const { locale } = context;
  const role = orderRole(context.actor);
  return {
    id: record.id,
    orderId: record.orderId,
    orderNumber: record.orderNumber,
    version: record.version,
    supplier: { id: record.supplierId, name: record.supplierName },
    lane: record.lane,
    status: record.status,
    statusReason: record.statusReason,
    promised: { earliest: record.promisedFrom, latest: record.promisedTo },
    acceptBy: record.acceptBy.toISOString(),
    placedAt: record.placedAt.toISOString(),
    zone: localised(locale, record.zoneNameEn, record.zoneNameAr),
    lines: record.items.map(({ snapshot, ...item }) => ({
      id: item.id,
      product: {
        variantId: item.variantId,
        slug: snapshot.slug,
        name: localised(locale, snapshot.nameEn, snapshot.nameAr),
        option: localised(locale, snapshot.optionEn, snapshot.optionAr),
        pack: snapshot.pack,
      },
      sku: snapshot.sku,
      quantity: item.quantity,
      unitPrice: money(item.unitPriceMinor),
      lineTotal: money(item.lineTotalMinor),
      revisionId: item.revisionId,
    })),
    items: money(record.itemsMinor),
    delivery: money(record.deliveryMinor),
    total: money(record.totalMinor),
    tracking: record.shipment && {
      reference: record.shipment.trackingReference,
      attempt: record.shipment.attempt,
      dispatchedAt: record.shipment.dispatchedAt.toISOString(),
      dispatchTemperatureCelsius: record.shipment.dispatchTemperatureCelsius,
    },
    timeline: record.events.map((event) => ({
      status: event.toStatus as SupplierOrderStatus,
      at: event.occurredAt.toISOString(),
      by: event.actorKind,
      reason: event.reason,
    })),
    actions: role
      ? availableTransitions(supplierOrderRules(record.lane), record.status, role).map(
          ({ to, requires }) => ({
            to,
            requires: [...requires],
          }),
        )
      : [],
    isSimulated: record.isSimulated,
  };
}

export const presentOrderSummary = (order: orders.OrderRecord): OrderSummary => ({
  id: order.id,
  number: order.orderNumber,
  status: order.status,
  paymentStatus: order.paymentStatus,
  placedAt: order.placedAt.toISOString(),
  total: money(order.totalMinor),
  quantity: order.supplierOrders
    .flatMap((child) => child.items)
    .reduce((sum, item) => sum + item.quantity, 0),
  shipments: order.supplierOrders.map((child) => ({ supplier: child.supplierName, status: child.status })),
  isSimulated: order.isSimulated,
});

export async function presentOrder(context: Context, orderId: string): Promise<OrderDetail> {
  const order = found(await orders.findOrder(context.db, orderId), 'Order');
  const exceptions = await orders.listExceptions(context.db, orderId);
  return {
    ...presentOrderSummary(order),
    version: order.version,
    zone: localised(context.locale, order.zoneNameEn, order.zoneNameAr),
    totals: {
      items: money(order.itemsMinor),
      delivery: money(order.deliveryMinor),
      total: money(order.totalMinor),
      includedTax: money(order.includedTaxMinor),
      taxRateBasisPoints: order.taxRateBasisPoints,
    },
    refundDue: money(refundDueMinor(order.supplierOrders)),
    supplierOrders: order.supplierOrders.map((child) => presentSupplierOrder(context, child)),
    exceptions: exceptions.map((exception) => ({
      id: exception.id,
      kind: exception.kind,
      supplierOrderId: exception.supplierOrderId,
      detail: exception.detail,
      createdAt: exception.createdAt.toISOString(),
      isResolved: exception.resolvedAt !== null,
    })),
  };
}

// Moving a supplier order ------------------------------------------------------------------------

const EXCEPTIONS: Partial<Record<SupplierOrderStatus, OrderExceptionKind>> = {
  rejected: 'supplier_rejected',
  cancelled: 'cancelled',
  delivery_failed: 'delivery_failed',
};

/** The single way any supplier order changes state, whoever or whatever asks for it. */
export async function moveSupplierOrder(
  context: Context,
  current: orders.SupplierOrderRecord,
  request: TransitionRequest,
): Promise<void> {
  const { db, now, actor } = context;
  const { id, orderId, lane } = current;
  const { nextStatus: to } = request;
  const from = current.status;
  if (request.expectedStatus !== from) throw staleVersion('The order');

  const role = orderRole(actor);
  if (!role) throw new Problem('FORBIDDEN', 'This account may not change orders');
  const evidence: OrderEvidence[] = [
    ...(request.reason ? (['reason'] as const) : []),
    ...(request.trackingReference ? (['tracking_reference'] as const) : []),
    ...(request.dispatchTemperatureCelsius === undefined ? [] : (['dispatch_temperature'] as const)),
  ];
  const check = checkTransition(supplierOrderRules(lane), { from, to, actor: role, evidence });
  if (!check.allowed) {
    if (check.code === 'ACTOR_NOT_PERMITTED')
      throw new Problem('FORBIDDEN', `A ${role} may not do this step`);
    if (check.code === 'INVALID_TRANSITION') {
      throw new Problem('INVALID_TRANSITION', `An order cannot go from ${from} to ${to}`);
    }
    const { missing } = check;
    throw new Problem('EVIDENCE_REQUIRED', `Also needed: ${missing.join(', ')}`, { details: { missing } });
  }

  await orders.lockOrder(db, orderId);
  const reason = request.reason ?? null;
  if (!(await orders.moveSupplierOrder(db, { id, from, to, reason, now }))) throw staleVersion('The order');

  if (to === 'dispatched') {
    await offers.settleReservations(db, id, 'consumed', now);
    await orders.startShipment(db, {
      supplierOrderId: id,
      trackingReference: request.trackingReference ?? '',
      temperatureCelsius: request.dispatchTemperatureCelsius ?? null,
      now,
    });
  }
  if (to === 'delivered') await orders.finishShipment(db, id, 'deliveredAt', now);
  if (to === 'delivery_failed') await orders.finishShipment(db, id, 'failedAt', now);
  // Whatever was wrong before is over once the goods are moving again, delivered or cancelled.
  if (to === 'dispatched' || to === 'delivered' || to === 'cancelled') {
    await orders.resolveExceptions(db, id, now);
  }
  const kind = EXCEPTIONS[to];
  if (kind) await orders.openException(db, { orderId, supplierOrderId: id, kind, detail: reason, now });
  if (isClosedWithoutDelivery(to)) {
    await offers.settleReservations(db, id, 'released', now);
    await orders.recordRefundDue(db, { orderId, supplierOrderId: id, amountMinor: current.totalMinor, now });
  }
  await orders.recordOrderEvent(db, {
    orderId,
    supplierOrderId: id,
    fromStatus: from,
    toStatus: to,
    actorKind: actor.kind === 'guest' ? 'system' : actor.kind,
    actorId: 'userId' in actor ? actor.userId : null,
    reason,
    occurredAt: now,
  });

  const siblings = await orders.loadSupplierOrdersOf(db, [orderId]);
  await orders.projectOrder(db, {
    orderId,
    status: projectOrderStatus(siblings.map((sibling) => sibling.status)),
    paymentStatus: refundDueMinor(siblings) > 0 ? 'refund_due_demo' : 'paid_demo',
    now,
  });
  await audit(context, {
    action: 'supplier_order.moved',
    entityType: 'supplier_order',
    entityId: id,
    reason,
    before: { status: from },
    after: { status: to },
  });
  const { orderNumber, customerId, organisationId, supplierName } = current;
  await emit(
    context,
    'SupplierOrderStatusChanged',
    { id, version: current.version + 1, tenantId: organisationId },
    { supplierOrderId: id, orderId, orderNumber, customerId, organisationId, supplierName, from, to },
  );
}

async function loadOwnSupplierOrder(context: Context, id: string): Promise<orders.SupplierOrderRecord> {
  const { supplierId } = requireActor(context.actor, 'supplier');
  const record = found(await orders.findSupplierOrder(context.db, id), 'Order');
  if (record.supplierId !== supplierId) throw notFound('Order');
  return record;
}

async function requireOwnOrder(context: Context, id: string): Promise<orders.OrderRecord> {
  const { userId } = requireActor(context.actor, 'customer');
  const order = found(await orders.findOrder(context.db, id), 'Order');
  if (order.customerId !== userId) throw notFound('Order');
  return order;
}

type OrderEndpoints = Pick<
  typeof coreEndpoints,
  | 'listOrders'
  | 'getOrder'
  | 'confirmReceipt'
  | 'listSupplierOrders'
  | 'getSupplierOrder'
  | 'transitionSupplierOrder'
  | 'listAllOrders'
  | 'getAnyOrder'
  | 'interveneInOrder'
  | 'resolveException'
>;

export const orderHandlers: HandlersOf<OrderEndpoints> = {
  listOrders: async (context, { query }) => {
    const { userId: customerId } = requireActor(context.actor, 'customer');
    const page = await orders.listOrders(context.db, { customerId }, query);
    return { ...page, items: page.items.map(presentOrderSummary) };
  },
  getOrder: async (context, { params }) => {
    const order = await requireOwnOrder(context, params.id);
    return presentOrder(context, order.id);
  },
  confirmReceipt: async (context, { params }) => {
    const order = await requireOwnOrder(context, params.id);
    const delivery = found(
      order.supplierOrders.find((child) => child.id === params.supplierOrderId),
      'Delivery',
    );
    await moveSupplierOrder(context, delivery, { expectedStatus: delivery.status, nextStatus: 'completed' });
    return presentOrder(context, order.id);
  },

  listSupplierOrders: async (context, { query }) => {
    const { supplierId } = requireActor(context.actor, 'supplier');
    const page = await orders.listSupplierOrders(context.db, supplierId, query);
    return { ...page, items: page.items.map((record) => presentSupplierOrder(context, record)) };
  },
  getSupplierOrder: async (context, { params }) =>
    presentSupplierOrder(context, await loadOwnSupplierOrder(context, params.id)),
  transitionSupplierOrder: async (context, { params, body }) => {
    await moveSupplierOrder(context, await loadOwnSupplierOrder(context, params.id), body);
    return presentSupplierOrder(context, await loadOwnSupplierOrder(context, params.id));
  },

  listAllOrders: async (context, { query }) => {
    const page = await orders.listOrders(context.db, 'everyone', query);
    return { ...page, items: page.items.map(presentOrderSummary) };
  },
  getAnyOrder: (context, { params }) => presentOrder(context, params.id),
  interveneInOrder: async (context, { params, body }) => {
    const record = found(await orders.findSupplierOrder(context.db, params.id), 'Order');
    await moveSupplierOrder(context, record, body);
    return presentOrder(context, record.orderId);
  },
  resolveException: async (context, { params, body: { resolution } }) => {
    const { db, now } = context;
    const { userId } = requireActor(context.actor, 'staff');
    const exception = found(await orders.findException(db, params.id), 'Exception');
    const settlement = { id: exception.id, resolution, resolvedBy: userId, resolvedAt: now };
    if (!(await orders.settleException(db, settlement))) {
      throw new Problem('INVALID_TRANSITION', 'This problem was already settled');
    }
    await audit(context, {
      action: 'order_exception.resolved',
      entityType: 'order_exception',
      entityId: exception.id,
      reason: resolution,
    });
    return presentOrder(context, exception.orderId);
  },
};
