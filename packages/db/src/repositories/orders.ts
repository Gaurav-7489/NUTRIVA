import type {
  OrderExceptionKind,
  OrderStatus,
  PaymentStatus,
  StorageClass,
  SupplierOrderStatus,
} from '@nutriva/domain';
import { sql } from 'kysely';
import { newId } from '../ids.ts';
import { type Page, type PageRequest, pageByTime } from '../paging.ts';
import type { Db } from '../store.ts';
import { json } from '../store.ts';

/** What was sold, in the words shown at the time. Kept even if the product later disappears. */
export interface ItemSnapshot {
  readonly slug: string;
  readonly nameEn: string;
  readonly nameAr: string | null;
  readonly optionEn: string;
  readonly optionAr: string;
  readonly pack: { readonly quantity: number; readonly unit: 'g' | 'ml' };
  readonly sku: string;
  readonly supplierName: string;
}

export interface NewOrder {
  readonly id: string;
  readonly orderNumber: string;
  readonly customerId: string;
  readonly quoteId: string | null;
  readonly zoneId: string;
  readonly status: OrderStatus;
  readonly paymentStatus: PaymentStatus;
  readonly itemsMinor: number;
  readonly deliveryMinor: number;
  readonly totalMinor: number;
  readonly includedTaxMinor: number;
  readonly taxRateBasisPoints: number;
  readonly termsVersion: string;
  readonly policyVersion: string;
  readonly isSimulated: boolean;
  readonly placedAt: Date;
}

export async function createOrder(db: Db, order: NewOrder): Promise<void> {
  await db
    .insertInto('commerce.orders')
    .values({ ...order, updatedAt: order.placedAt })
    .execute();
}

export interface NewSupplierOrder {
  readonly id: string;
  readonly orderId: string;
  readonly supplierId: string;
  readonly lane: StorageClass;
  readonly status: SupplierOrderStatus;
  readonly itemsMinor: number;
  readonly deliveryMinor: number;
  readonly totalMinor: number;
  readonly promisedFrom: string;
  readonly promisedTo: string;
  readonly acceptBy: Date;
  readonly placedAt: Date;
  readonly items: ReadonlyArray<{
    readonly id: string;
    readonly offerId: string;
    readonly variantId: string;
    readonly revisionId: string;
    readonly quantity: number;
    readonly unitPriceMinor: number;
    readonly lineTotalMinor: number;
    readonly snapshot: ItemSnapshot;
  }>;
}

export async function createSupplierOrder(db: Db, supplierOrder: NewSupplierOrder): Promise<void> {
  const { items, ...row } = supplierOrder;
  await db
    .insertInto('commerce.supplierOrders')
    .values({ ...row, updatedAt: row.placedAt })
    .execute();
  await db
    .insertInto('commerce.orderItems')
    .values(items.map((item) => ({ ...item, supplierOrderId: row.id, snapshot: json(item.snapshot) })))
    .execute();
}

export async function holdStock(
  db: Db,
  hold: { id: string; offerId: string; supplierOrderId: string; quantity: number; createdAt: Date },
): Promise<void> {
  await db
    .insertInto('commerce.inventoryReservations')
    .values({ ...hold, status: 'held', updatedAt: hold.createdAt })
    .onConflict((conflict) =>
      conflict.columns(['supplierOrderId', 'offerId']).doUpdateSet((eb) => ({
        quantity: eb('commerce.inventoryReservations.quantity', '+', hold.quantity),
      })),
    )
    .execute();
}

export interface NewOrderEvent {
  readonly orderId: string;
  readonly supplierOrderId: string;
  readonly fromStatus: SupplierOrderStatus | null;
  readonly toStatus: SupplierOrderStatus;
  readonly actorKind: 'customer' | 'supplier' | 'staff' | 'system';
  readonly actorId: string | null;
  readonly reason: string | null;
  readonly occurredAt: Date;
}

export async function recordOrderEvent(db: Db, event: NewOrderEvent): Promise<void> {
  await db
    .insertInto('commerce.orderEvents')
    .values({ id: newId(event.occurredAt), ...event })
    .execute();
}

export async function recordPayment(
  db: Db,
  payment: {
    orderId: string;
    amountMinor: number;
    providerReference: string;
    externalEventId: string;
    now: Date;
  },
): Promise<void> {
  const { orderId, amountMinor, providerReference, externalEventId, now } = payment;
  await db
    .insertInto('commerce.paymentAttempts')
    .values({
      id: newId(now),
      orderId,
      provider: 'simulated',
      providerReference,
      amountMinor,
      createdAt: now,
    })
    .execute();
  await db
    .insertInto('commerce.paymentEvents')
    .values({
      id: newId(now),
      orderId,
      kind: 'simulated_payment',
      amountMinor,
      externalEventId,
      occurredAt: now,
    })
    .execute();
}

/** The event ID contains the supplier order, so the same refund can never be owed twice. */
export async function recordRefundDue(
  db: Db,
  refund: { orderId: string; supplierOrderId: string; amountMinor: number; now: Date },
): Promise<void> {
  const { now, ...row } = refund;
  await db
    .insertInto('commerce.paymentEvents')
    .values({
      id: newId(now),
      ...row,
      kind: 'simulated_refund_due',
      externalEventId: `sim-refund-${refund.supplierOrderId}`,
      occurredAt: now,
    })
    .execute();
}

const selectSupplierOrders = (db: Db) =>
  db
    .selectFrom('commerce.supplierOrders as x')
    .innerJoin('commerce.orders as o', 'o.id', 'x.orderId')
    .innerJoin('supply.suppliers as s', 's.id', 'x.supplierId')
    .innerJoin('supply.deliveryZones as z', 'z.id', 'o.zoneId')
    .selectAll('x')
    .select([
      'o.orderNumber',
      'o.customerId',
      'o.isSimulated',
      's.tradingName as supplierName',
      's.organisationId',
      'z.nameEn as zoneNameEn',
      'z.nameAr as zoneNameAr',
    ]);

type BaseSupplierOrder = Awaited<ReturnType<ReturnType<typeof selectSupplierOrders>['execute']>>[number];

async function withDetails(db: Db, rows: readonly BaseSupplierOrder[]) {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const items = Map.groupBy(
    await db
      .selectFrom('commerce.orderItems')
      .selectAll()
      .where('supplierOrderId', 'in', ids)
      .orderBy('id')
      .execute(),
    (item) => item.supplierOrderId,
  );
  const events = Map.groupBy(
    await db
      .selectFrom('commerce.orderEvents')
      .selectAll()
      .where('supplierOrderId', 'in', ids)
      .orderBy('occurredAt')
      .orderBy('id')
      .execute(),
    (event) => event.supplierOrderId,
  );
  const shipments = Map.groupBy(
    await db
      .selectFrom('commerce.shipments')
      .selectAll()
      .where('supplierOrderId', 'in', ids)
      .orderBy('attempt')
      .execute(),
    (shipment) => shipment.supplierOrderId,
  );
  return rows.map((row) => ({
    ...row,
    items: (items.get(row.id) ?? []).map((item) => ({ ...item, snapshot: item.snapshot as ItemSnapshot })),
    events: events.get(row.id) ?? [],
    shipment: shipments.get(row.id)?.at(-1) ?? null,
  }));
}
export type SupplierOrderRecord = Awaited<ReturnType<typeof withDetails>>[number];

export async function findSupplierOrder(
  db: Db,
  supplierOrderId: string,
): Promise<SupplierOrderRecord | undefined> {
  return (
    await withDetails(db, await selectSupplierOrders(db).where('x.id', '=', supplierOrderId).execute())
  )[0];
}

export async function loadSupplierOrdersOf(
  db: Db,
  orderIds: readonly string[],
): Promise<SupplierOrderRecord[]> {
  if (orderIds.length === 0) return [];
  const rows = await selectSupplierOrders(db)
    .where('x.orderId', 'in', orderIds)
    .orderBy('x.promisedTo')
    .orderBy('x.id')
    .execute();
  return withDetails(db, rows);
}

export async function listSupplierOrders(
  db: Db,
  supplierId: string,
  page: PageRequest,
): Promise<Page<SupplierOrderRecord>> {
  const result = await pageByTime(
    selectSupplierOrders(db).where('x.supplierId', '=', supplierId),
    'x.placedAt',
    'x.id',
    page,
    (row) => row.placedAt,
  );
  return { ...result, items: await withDetails(db, result.items) };
}

const selectOrders = (db: Db) =>
  db
    .selectFrom('commerce.orders as o')
    .innerJoin('supply.deliveryZones as z', 'z.id', 'o.zoneId')
    .selectAll('o')
    .select(['z.nameEn as zoneNameEn', 'z.nameAr as zoneNameAr']);
type BaseOrder = Awaited<ReturnType<ReturnType<typeof selectOrders>['execute']>>[number];
export type OrderRecord = BaseOrder & { readonly supplierOrders: readonly SupplierOrderRecord[] };

async function withSupplierOrders(db: Db, orders: readonly BaseOrder[]): Promise<OrderRecord[]> {
  const children = Map.groupBy(
    await loadSupplierOrdersOf(
      db,
      orders.map((order) => order.id),
    ),
    (child) => child.orderId,
  );
  return orders.map((order) => ({ ...order, supplierOrders: children.get(order.id) ?? [] }));
}

export async function findOrder(db: Db, orderId: string): Promise<OrderRecord | undefined> {
  return (await withSupplierOrders(db, await selectOrders(db).where('o.id', '=', orderId).execute()))[0];
}

export async function listOrders(
  db: Db,
  owner: { customerId: string } | 'everyone',
  page: PageRequest,
): Promise<Page<OrderRecord>> {
  const base =
    owner === 'everyone' ? selectOrders(db) : selectOrders(db).where('o.customerId', '=', owner.customerId);
  const result = await pageByTime(base, 'o.placedAt', 'o.id', page, (row) => row.placedAt);
  return { ...result, items: await withSupplierOrders(db, result.items) };
}

/**
 * Moves a supplier order only if it is still in the state the caller saw. Two people pressing a
 * button at the same moment cannot both succeed.
 */
export async function moveSupplierOrder(
  db: Db,
  move: { id: string; from: SupplierOrderStatus; to: SupplierOrderStatus; reason: string | null; now: Date },
): Promise<boolean> {
  const row = await db
    .updateTable('commerce.supplierOrders')
    .set((eb) => ({
      status: move.to,
      statusReason: move.reason,
      version: eb('version', '+', 1),
      updatedAt: move.now,
    }))
    .where('id', '=', move.id)
    .where('status', '=', move.from)
    .returning('id')
    .executeTakeFirst();
  return row !== undefined;
}

/** Locks the parent first, so siblings changing together project onto it one at a time. */
export async function lockOrder(db: Db, orderId: string): Promise<void> {
  await db.selectFrom('commerce.orders').select('id').where('id', '=', orderId).forUpdate().execute();
}

export async function projectOrder(
  db: Db,
  projection: { orderId: string; status: OrderStatus; paymentStatus: PaymentStatus; now: Date },
): Promise<void> {
  const { orderId, now, ...fields } = projection;
  await db
    .updateTable('commerce.orders')
    .set((eb) => ({ ...fields, version: eb('version', '+', 1), updatedAt: now }))
    .where('id', '=', orderId)
    .execute();
}

export async function startShipment(
  db: Db,
  shipment: {
    supplierOrderId: string;
    trackingReference: string;
    temperatureCelsius: number | null;
    now: Date;
  },
): Promise<void> {
  const { supplierOrderId, trackingReference, temperatureCelsius, now } = shipment;
  await db
    .insertInto('commerce.shipments')
    .values({
      id: newId(now),
      supplierOrderId,
      attempt: sql<number>`(select count(*) + 1 from commerce.shipments where supplier_order_id = ${supplierOrderId})`,
      trackingReference,
      dispatchTemperatureCelsius: temperatureCelsius,
      dispatchedAt: now,
    })
    .execute();
}

export async function finishShipment(
  db: Db,
  supplierOrderId: string,
  outcome: 'deliveredAt' | 'failedAt',
  now: Date,
): Promise<void> {
  await db
    .updateTable('commerce.shipments')
    .set({ [outcome]: now })
    .where('supplierOrderId', '=', supplierOrderId)
    .where('deliveredAt', 'is', null)
    .where('failedAt', 'is', null)
    .execute();
}

export async function openException(
  db: Db,
  exception: {
    orderId: string;
    supplierOrderId: string;
    kind: OrderExceptionKind;
    detail: string | null;
    now: Date;
  },
): Promise<void> {
  const { now, ...row } = exception;
  await db
    .insertInto('commerce.orderExceptions')
    .values({ id: newId(now), ...row, createdAt: now })
    .onConflict((conflict) =>
      conflict.columns(['supplierOrderId', 'kind']).where('resolvedAt', 'is', null).doNothing(),
    )
    .execute();
}

/** A delivery that later succeeds, or an order that is closed, no longer needs attention. */
export async function resolveExceptions(db: Db, supplierOrderId: string, now: Date): Promise<void> {
  await db
    .updateTable('commerce.orderExceptions')
    .set({ resolvedAt: now })
    .where('supplierOrderId', '=', supplierOrderId)
    .where('resolvedAt', 'is', null)
    .execute();
}

export function findException(db: Db, exceptionId: string) {
  return db
    .selectFrom('commerce.orderExceptions')
    .selectAll()
    .where('id', '=', exceptionId)
    .executeTakeFirst();
}

export async function settleException(
  db: Db,
  settlement: { id: string; resolution: string; resolvedBy: string; resolvedAt: Date },
): Promise<boolean> {
  const { id, ...fields } = settlement;
  const row = await db
    .updateTable('commerce.orderExceptions')
    .set(fields)
    .where('id', '=', id)
    .where('resolvedAt', 'is', null)
    .returning('id')
    .executeTakeFirst();
  return row !== undefined;
}

export function listExceptions(db: Db, orderId: string) {
  return db
    .selectFrom('commerce.orderExceptions')
    .selectAll()
    .where('orderId', '=', orderId)
    .orderBy('createdAt')
    .execute();
}

/** Supplier orders nobody accepted in time, and deliveries old enough to close by themselves. */
export async function findOverdueOrders(db: Db, now: Date, deliveredBefore: Date) {
  const unaccepted = await db
    .selectFrom('commerce.supplierOrders')
    .select('id')
    .where('status', '=', 'awaiting_acceptance')
    .where('acceptBy', '<=', now)
    .execute();
  const delivered = await db
    .selectFrom('commerce.supplierOrders')
    .select('id')
    .where('status', '=', 'delivered')
    .where('updatedAt', '<=', deliveredBefore)
    .execute();
  return { unaccepted: unaccepted.map((row) => row.id), delivered: delivered.map((row) => row.id) };
}
