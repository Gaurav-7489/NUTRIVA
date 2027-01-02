import { sql } from 'kysely';
import type { Db } from '../store.ts';

const count = sql<number>`count(*)`;

/** Work waiting, counted from the records themselves so a number always matches its list. */
export async function countAdminWork(db: Db, now: Date) {
  const number = (query: ReturnType<typeof sql<number>>) => query;
  return db
    .selectNoFrom([
      number(
        sql`(select count(*) from catalogue.product_revisions where status in ('submitted', 'resubmitted', 'in_review'))`,
      ).as('reviewProducts'),
      number(sql`(select count(*) from catalogue.product_revisions where status = 'approved')`).as(
        'publishProducts',
      ),
      number(
        sql`(select count(*) from supply.suppliers where status in ('submitted', 'in_review', 'approved'))`,
      ).as('reviewSuppliers'),
      number(sql`(select count(*) from commerce.order_exceptions where resolved_at is null)`).as(
        'resolveExceptions',
      ),
      number(
        sql`(select count(*) from commerce.supplier_orders where status = 'awaiting_acceptance' and accept_by <= ${now})`,
      ).as('lateAcceptance'),
      number(sql`(select count(*) from supply.supplier_connections where status = 'failing')`).as(
        'failingConnections',
      ),
      number(sql`(select count(*) from operations.product_requests where status = 'new')`).as(
        'productRequests',
      ),
      number(sql`(select count(*) from operations.business_enquiries where status = 'new')`).as(
        'businessEnquiries',
      ),
    ])
    .executeTakeFirstOrThrow();
}

export async function countSupplierWork(db: Db, supplierId: string) {
  return db
    .selectNoFrom([
      sql<number>`(select count(*) from commerce.supplier_orders
        where supplier_id = ${supplierId} and status = 'awaiting_acceptance')`.as('acceptOrders'),
      sql<number>`(select count(*) from commerce.supplier_orders
        where supplier_id = ${supplierId} and status in ('accepted', 'preparing', 'packed', 'delivery_failed'))`.as(
        'dispatchOrders',
      ),
      sql<number>`(select count(*) from catalogue.product_revisions
        where supplier_id = ${supplierId} and status = 'correction_required')`.as('correctSubmissions'),
    ])
    .executeTakeFirstOrThrow();
}

export async function supplierFigures(db: Db, supplierId: string, since: Date) {
  const ordersByStatus = await db
    .selectFrom('commerce.supplierOrders')
    .select(['status as key', count.as('count')])
    .where('supplierId', '=', supplierId)
    .where('placedAt', '>=', since)
    .groupBy('status')
    .orderBy('status')
    .execute();
  const { value } = await db
    .selectFrom('commerce.supplierOrders')
    .select(sql<number>`coalesce(sum(total_minor), 0)`.as('value'))
    .where('supplierId', '=', supplierId)
    .where('placedAt', '>=', since)
    .where('status', 'not in', ['rejected', 'cancelled'])
    .executeTakeFirstOrThrow();
  const topProducts = await db
    .selectFrom('commerce.orderItems as i')
    .innerJoin('commerce.supplierOrders as o', 'o.id', 'i.supplierOrderId')
    .select([
      'i.variantId',
      sql<string>`max(i.snapshot ->> 'nameEn')`.as('name'),
      sql<number>`sum(i.quantity)`.as('quantity'),
    ])
    .where('o.supplierId', '=', supplierId)
    .where('o.placedAt', '>=', since)
    .where('o.status', 'not in', ['rejected', 'cancelled'])
    .groupBy('i.variantId')
    .orderBy('quantity', 'desc')
    .orderBy('i.variantId')
    .limit(5)
    .execute();
  return { ordersByStatus, orderValueMinor: value, topProducts };
}

export async function adminFigures(db: Db, since: Date) {
  const ordersByStatus = await db
    .selectFrom('commerce.orders')
    .select(['status as key', count.as('count')])
    .where('placedAt', '>=', since)
    .groupBy('status')
    .orderBy('status')
    .execute();
  const revisionsByStatus = await db
    .selectFrom('catalogue.productRevisions')
    .select(['status as key', count.as('count')])
    .groupBy('status')
    .orderBy('status')
    .execute();
  const searches = await db
    .selectFrom('operations.searchEvents')
    .select([count.as('total'), sql<number>`count(*) filter (where result_count = 0)`.as('withoutResults')])
    .where('occurredAt', '>=', since)
    .executeTakeFirstOrThrow();
  const { rows: unmetTerms } = await sql<{ key: string; count: number }>`
    select term as key, count(*) as count from operations.search_events, unnest(terms) as term
    where result_count = 0 and occurred_at >= ${since}
    group by term order by count(*) desc, term limit 10`.execute(db);
  return { ordersByStatus, revisionsByStatus, searches, unmetTerms };
}
