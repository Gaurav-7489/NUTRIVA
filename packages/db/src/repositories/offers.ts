import type { StockSource, StorageClass } from '@nutriva/domain';
import { sql } from 'kysely';
import { newId } from '../ids.ts';
import type { Db } from '../store.ts';

export interface OfferSelection {
  readonly variantIds?: readonly string[];
  readonly offerIds?: readonly string[];
  readonly supplierId?: string;
}

export type OfferRecord = Awaited<ReturnType<typeof loadOffers>>[number];

/**
 * Offers with every fact the eligibility rules look at, for one delivery zone or for none.
 * A variant that is not live yet shows its newest revision, so its supplier can still see it.
 */
export async function loadOffers(db: Db, selection: OfferSelection, zoneId: string | null) {
  if (selection.variantIds?.length === 0 || selection.offerIds?.length === 0) return [];
  let query = db
    .selectFrom('supply.supplierOffers as o')
    .innerJoin('supply.suppliers as s', 's.id', 'o.supplierId')
    .innerJoin('supply.stockRecords as k', 'k.offerId', 'o.id')
    .innerJoin('catalogue.productVariants as v', 'v.id', 'o.variantId')
    .innerJoin('catalogue.products as p', 'p.id', 'v.productId')
    .innerJoin('catalogue.categories as c', 'c.id', 'p.categoryId')
    .innerJoin('catalogue.productRevisions as r', (join) =>
      join.on(
        'r.id',
        '=',
        sql<string>`coalesce(v.published_revision_id, (select n.id from catalogue.product_revisions n
          where n.variant_id = v.id order by n.revision_no desc limit 1))`,
      ),
    )
    .leftJoin('supply.fulfilmentProfiles as f', (join) =>
      join
        .onRef('f.supplierId', '=', 'o.supplierId')
        .onRef('f.lane', '=', 'r.storageClass')
        .on('f.isApproved', '=', true),
    )
    .leftJoin('supply.deliveryCoverage as d', (join) =>
      join.onRef('d.profileId', '=', 'f.id').on('d.zoneId', '=', zoneId),
    )
    .select([
      'o.id as offerId',
      'o.version',
      'o.supplierId',
      'o.variantId',
      'o.sku',
      'o.unitPriceMinor',
      'o.minQuantity',
      'o.maxQuantity',
      'o.status as offerStatus',
      'o.priceValidFrom',
      'o.priceValidUntil',
      's.organisationId',
      's.tradingName as supplierName',
      's.status as supplierStatus',
      's.lanes as supplierLanes',
      's.isSimulated',
      'k.onHand',
      'k.reserved',
      'k.source as stockSource',
      'k.sourceEventAt',
      'k.externalEventId',
      'v.status as variantStatus',
      'v.slug as variantSlug',
      'v.optionEn',
      'v.optionAr',
      'v.packQuantity',
      'v.packUnit',
      'c.isPurchasable as categoryPurchasable',
      'r.id as revisionId',
      'r.nameEn',
      'r.nameAr',
      'r.storageClass',
      'f.cutoffHour',
      'f.closedWeekdays',
      'f.leadDaysMin',
      'f.leadDaysMax',
      'd.feeMinor',
      'd.freeOverMinor',
      'd.minimumOrderMinor',
      sql<StorageClass[]>`(select coalesce(array_agg(l.lane), '{}') from supply.fulfilment_profiles l
        join supply.delivery_coverage z on z.profile_id = l.id and z.zone_id = ${zoneId}
        where l.supplier_id = o.supplier_id and l.is_approved and l.lane = any(s.lanes))`.as('zoneLanes'),
    ]);
  if (selection.variantIds) query = query.where('o.variantId', 'in', selection.variantIds);
  if (selection.offerIds) query = query.where('o.id', 'in', selection.offerIds);
  if (selection.supplierId) query = query.where('o.supplierId', '=', selection.supplierId);
  return query.orderBy('r.nameEn').orderBy('o.id').execute();
}

/** Concluded supplier orders, added to any history from before this database existed. */
export async function loadPerformance(db: Db, supplierIds: readonly string[]) {
  if (supplierIds.length === 0) return new Map<string, { fulfilled: number; failed: number }>();
  const rows = await db
    .selectFrom('supply.suppliers as s')
    .leftJoin('supply.supplierPerformanceBaselines as b', 'b.supplierId', 's.id')
    .select([
      's.id',
      sql<number>`coalesce(b.fulfilled, 0) + (select count(*) from commerce.supplier_orders o
        where o.supplier_id = s.id and o.status in ('delivered', 'completed'))`.as('fulfilled'),
      sql<number>`coalesce(b.failed, 0) + (select count(*) from commerce.supplier_orders o
        where o.supplier_id = s.id and o.status in ('rejected', 'delivery_failed'))`.as('failed'),
    ])
    .where('s.id', 'in', [...new Set(supplierIds)])
    .execute();
  return new Map(rows.map(({ id, fulfilled, failed }) => [id, { fulfilled, failed }]));
}

export interface NewOffer {
  readonly id: string;
  readonly supplierId: string;
  readonly variantId: string;
  readonly sku: string;
  readonly unitPriceMinor: number;
  readonly minQuantity: number;
  readonly maxQuantity?: number | null;
  readonly status: 'active' | 'paused';
  readonly onHand: number;
  readonly stockSource: StockSource;
  readonly stockConfirmedAt: Date;
  readonly createdBy: string | null;
  readonly now: Date;
}

export async function createOffer(db: Db, offer: NewOffer): Promise<void> {
  const { id, onHand, stockSource, stockConfirmedAt, createdBy, now, ...terms } = offer;
  await db
    .insertInto('supply.supplierOffers')
    .values({ id, ...terms, priceValidFrom: now })
    .execute();
  await db
    .insertInto('supply.stockRecords')
    .values({ offerId: id, onHand, source: stockSource, sourceEventAt: stockConfirmedAt, updatedAt: now })
    .execute();
  await recordPrice(db, id, offer.unitPriceMinor, createdBy, now);
}

async function recordPrice(
  db: Db,
  offerId: string,
  unitPriceMinor: number,
  changedBy: string | null,
  now: Date,
) {
  await db
    .insertInto('supply.priceHistory')
    .values({ id: newId(now), offerId, unitPriceMinor, changedBy, changedAt: now })
    .execute();
}

export interface OfferChange {
  readonly offerId: string;
  readonly supplierId: string;
  readonly expectedVersion: number;
  readonly unitPriceMinor?: number | undefined;
  readonly minQuantity?: number | undefined;
  readonly status?: 'active' | 'paused' | undefined;
  readonly changedBy: string;
  readonly now: Date;
}

/** Returns false when the offer changed since the supplier last saw it. */
export async function updateOffer(db: Db, change: OfferChange): Promise<boolean> {
  const { offerId, supplierId, expectedVersion, changedBy, now, ...terms } = change;
  const updated = await db
    .updateTable('supply.supplierOffers')
    .set((eb) => ({ ...terms, version: eb('version', '+', 1), updatedAt: now }))
    .where('id', '=', offerId)
    .where('supplierId', '=', supplierId)
    .where('version', '=', expectedVersion)
    .returning('id')
    .executeTakeFirst();
  if (updated && terms.unitPriceMinor !== undefined) {
    await recordPrice(db, offerId, terms.unitPriceMinor, changedBy, now);
  }
  return updated !== undefined;
}

export interface StockEvent {
  readonly offerId: string;
  readonly onHand: number;
  readonly source: StockSource;
  readonly sourceEventAt: Date;
  readonly externalEventId: string | null;
  readonly outcome: 'applied' | 'older_event';
  readonly now: Date;
}

/** Returns false when this supplier event was already received. */
export async function recordStockEvent(db: Db, event: StockEvent): Promise<boolean> {
  const { now, ...row } = event;
  const inserted = await db
    .insertInto('supply.stockEvents')
    .values({ id: newId(now), ...row, receivedAt: now })
    .onConflict((conflict) => conflict.columns(['offerId', 'externalEventId']).doNothing())
    .returning('id')
    .executeTakeFirst();
  if (inserted && event.outcome === 'applied') {
    await db
      .updateTable('supply.stockRecords')
      .set((eb) => ({
        onHand: event.onHand,
        source: event.source,
        sourceEventAt: event.sourceEventAt,
        externalEventId: event.externalEventId,
        version: eb('version', '+', 1),
        updatedAt: now,
      }))
      .where('offerId', '=', event.offerId)
      // Two reports can arrive together. The older one must lose even then.
      .where('sourceEventAt', '<=', event.sourceEventAt)
      .execute();
  }
  return inserted !== undefined;
}

/** Claims stock in one statement. Two buyers of the last item cannot both succeed. */
export async function reserveStock(db: Db, offerId: string, quantity: number, now: Date): Promise<boolean> {
  const row = await db
    .updateTable('supply.stockRecords')
    .set((eb) => ({ reserved: eb('reserved', '+', quantity), updatedAt: now }))
    .where('offerId', '=', offerId)
    .where(sql<boolean>`on_hand - reserved >= ${quantity}`)
    .returning('offerId')
    .executeTakeFirst();
  return row !== undefined;
}

/** Ends the holds of a supplier order: `consumed` when goods leave, `released` when they will not. */
export async function settleReservations(
  db: Db,
  supplierOrderId: string,
  outcome: 'consumed' | 'released',
  now: Date,
): Promise<void> {
  const settled = await db
    .updateTable('commerce.inventoryReservations')
    .set({ status: outcome, updatedAt: now })
    .where('supplierOrderId', '=', supplierOrderId)
    .where('status', '=', 'held')
    .returning(['offerId', 'quantity'])
    .execute();
  for (const { offerId, quantity } of settled) {
    await db
      .updateTable('supply.stockRecords')
      .set((eb) => ({
        reserved: eb('reserved', '-', quantity),
        ...(outcome === 'consumed' ? { onHand: sql<number>`greatest(0, on_hand - ${quantity})` } : {}),
        updatedAt: now,
      }))
      .where('offerId', '=', offerId)
      .execute();
  }
}
