import type { NotificationCategory, NotificationChannel } from '@nutriva/domain';
import { newId } from '../ids.ts';
import { type PageRequest, pageByTime } from '../paging.ts';
import type { Db } from '../store.ts';
import { json } from '../store.ts';

// Environment ------------------------------------------------------------------------------------

export function readEnvironment(db: Db) {
  return db.selectFrom('operations.environment').selectAll().executeTakeFirst();
}

/**
 * Changes with every recorded change, every processed event and every reset. Both tables only
 * grow, so a count notices a change even when two transactions finish out of order.
 */
export async function readRevision(db: Db): Promise<string> {
  const environment = await readEnvironment(db);
  const { changes } = await db
    .selectFrom('operations.auditLogs')
    .select((eb) => eb.fn.countAll<number>().as('changes'))
    .executeTakeFirstOrThrow();
  const { processed } = await db
    .selectFrom('operations.outboxEvents')
    .select((eb) => eb.fn.countAll<number>().as('processed'))
    .where('status', '<>', 'pending')
    .executeTakeFirstOrThrow();
  return [environment?.seededAt?.getTime() ?? 0, changes, processed].join('.');
}

// Idempotency ------------------------------------------------------------------------------------

/**
 * Claims a key for this transaction. A second request with the same key waits here until the
 * first one commits, then finds its stored response.
 */
export async function claimIdempotencyKey(
  db: Db,
  claim: { scope: string; key: string; requestHash: string; now: Date },
): Promise<{ requestHash: string; response: unknown } | null> {
  const { scope, key, requestHash, now } = claim;
  const inserted = await db
    .insertInto('operations.idempotencyKeys')
    .values({ scope, key, requestHash, createdAt: now })
    .onConflict((conflict) => conflict.columns(['scope', 'key']).doNothing())
    .returning('key')
    .executeTakeFirst();
  if (inserted) return null;
  return db
    .selectFrom('operations.idempotencyKeys')
    .select(['requestHash', 'response'])
    .where('scope', '=', scope)
    .where('key', '=', key)
    .executeTakeFirstOrThrow();
}

export async function storeIdempotentResponse(
  db: Db,
  scope: string,
  key: string,
  response: unknown,
): Promise<void> {
  await db
    .updateTable('operations.idempotencyKeys')
    .set({ response: json(response) })
    .where('scope', '=', scope)
    .where('key', '=', key)
    .execute();
}

export async function releaseIdempotencyKey(db: Db, scope: string, key: string): Promise<void> {
  await db
    .deleteFrom('operations.idempotencyKeys')
    .where('scope', '=', scope)
    .where('key', '=', key)
    .execute();
}

// Events -----------------------------------------------------------------------------------------

export interface NewEvent {
  readonly id: string;
  readonly eventType: string;
  readonly aggregateId: string;
  readonly aggregateVersion: number;
  readonly tenantId: string | null;
  readonly requestId: string;
  readonly payload: unknown;
  readonly occurredAt: Date;
}

export async function appendEvent(db: Db, event: NewEvent): Promise<void> {
  await db
    .insertInto('operations.outboxEvents')
    .values({ ...event, payload: json(event.payload), nextAttemptAt: event.occurredAt })
    .execute();
}

/** Takes the oldest due event and locks it. Other workers skip it instead of waiting. */
export function claimNextEvent(db: Db, now: Date) {
  return db
    .selectFrom('operations.outboxEvents')
    .selectAll()
    .where('status', '=', 'pending')
    .where('nextAttemptAt', '<=', now)
    .orderBy('sequence')
    .limit(1)
    .forUpdate()
    .skipLocked()
    .executeTakeFirst();
}

export async function markEventProcessed(db: Db, eventId: string): Promise<void> {
  await db
    .updateTable('operations.outboxEvents')
    .set({ status: 'processed', lastError: null })
    .where('id', '=', eventId)
    .execute();
}

export async function markEventFailed(
  db: Db,
  failure: { eventId: string; error: string; retryAt: Date | null },
): Promise<void> {
  const { eventId, error, retryAt } = failure;
  await db
    .updateTable('operations.outboxEvents')
    .set((eb) => ({
      attempts: eb('attempts', '+', 1),
      lastError: error,
      ...(retryAt ? { nextAttemptAt: retryAt } : { status: 'dead' as const }),
    }))
    .where('id', '=', eventId)
    .execute();
}

// Jobs -------------------------------------------------------------------------------------------

export type JobKind = 'extract_label' | 'sync_supplier_stock' | 'deliver_message';

/** Returns false when the same work is already queued or done. */
export async function enqueueJob(
  db: Db,
  job: { kind: JobKind; dedupeKey: string; payload: unknown; runAt: Date },
): Promise<boolean> {
  const row = await db
    .insertInto('operations.jobs')
    .values({ id: newId(job.runAt), ...job, payload: json(job.payload), createdAt: job.runAt })
    .onConflict((conflict) => conflict.column('dedupeKey').doNothing())
    .returning('id')
    .executeTakeFirst();
  return row !== undefined;
}

/**
 * Leases the next due job. A worker that dies leaves its lease to expire, and the job then runs
 * again somewhere else. `attempts` grows with every lease and so identifies the holder.
 */
export function leaseNextJob(db: Db, now: Date, leaseUntil: Date) {
  return db
    .updateTable('operations.jobs')
    .set((eb) => ({ status: 'running', leaseUntil, attempts: eb('attempts', '+', 1) }))
    .where('id', '=', (eb) =>
      eb
        .selectFrom('operations.jobs')
        .select('id')
        .where((or) =>
          or.or([
            or.and([or('status', '=', 'queued'), or('runAt', '<=', now)]),
            or.and([or('status', '=', 'running'), or('leaseUntil', '<=', now)]),
          ]),
        )
        .orderBy('runAt')
        .limit(1)
        .forUpdate()
        .skipLocked(),
    )
    .returningAll()
    .executeTakeFirst();
}
export type JobRecord = NonNullable<Awaited<ReturnType<typeof leaseNextJob>>>;

type Lease = Pick<JobRecord, 'id' | 'attempts'>;

/** Returns false when the lease ran out and somebody else has the job now. */
export async function finishJob(db: Db, lease: Lease, now: Date): Promise<boolean> {
  return endLease(db, lease, { status: 'succeeded', lastError: null, finishedAt: now });
}

/** Queues the job again, or buries it when there is no time to retry at. */
export function failJob(
  db: Db,
  lease: Lease,
  failure: { error: string; retryAt: Date | null; now: Date },
): Promise<boolean> {
  const { error: lastError, retryAt, now } = failure;
  return endLease(
    db,
    lease,
    retryAt
      ? { status: 'queued', runAt: retryAt, lastError }
      : { status: 'dead', lastError, finishedAt: now },
  );
}

async function endLease(
  db: Db,
  { id, attempts }: Lease,
  outcome: {
    status: 'succeeded' | 'queued' | 'dead';
    lastError: string | null;
    runAt?: Date;
    finishedAt?: Date;
  },
): Promise<boolean> {
  const row = await db
    .updateTable('operations.jobs')
    .set({ ...outcome, leaseUntil: null })
    .where('id', '=', id)
    .where('attempts', '=', attempts)
    .where('status', '=', 'running')
    .returning('id')
    .executeTakeFirst();
  return row !== undefined;
}

// Notifications ----------------------------------------------------------------------------------

export type Recipient =
  { readonly userId: string } | { readonly organisationId: string } | { readonly staffPermission: string };

export interface NewNotification {
  readonly eventId: string;
  readonly template: string;
  readonly parameters: Readonly<Record<string, string | number>>;
  readonly category: NotificationCategory;
  readonly recipient: Recipient;
  readonly createdAt: Date;
}

/** Returns null when this event already notified this recipient. */
export async function createNotification(db: Db, notification: NewNotification): Promise<string | null> {
  const { recipient, parameters, ...row } = notification;
  const inserted = await db
    .insertInto('operations.notifications')
    .values({ id: newId(row.createdAt), ...row, ...recipient, parameters: json(parameters) })
    .onConflict((conflict) => conflict.doNothing())
    .returning('id')
    .executeTakeFirst();
  return inserted?.id ?? null;
}

/** A message for a person, together with the language they read. */
export function findPersonalNotification(db: Db, notificationId: string) {
  return db
    .selectFrom('operations.notifications as n')
    .innerJoin('identity.users as u', 'u.id', 'n.userId')
    .select(['n.id', 'n.template', 'n.category', 'u.id as userId', 'u.locale'])
    .where('n.id', '=', notificationId)
    .executeTakeFirst();
}

export async function recordDelivery(
  db: Db,
  attempt: {
    notificationId: string;
    channel: NotificationChannel;
    outcome: 'simulated' | 'sent' | 'failed' | 'no_permission';
    now: Date;
  },
): Promise<void> {
  const { now, ...row } = attempt;
  await db
    .insertInto('operations.notificationAttempts')
    .values({ id: newId(now), ...row, attemptedAt: now })
    .onConflict((conflict) => conflict.columns(['notificationId', 'channel']).doNothing())
    .execute();
}

/** Staff read notifications addressed to any permission they hold. */
export interface Inbox {
  readonly userId?: string;
  readonly organisationId?: string;
  readonly staffPermissions?: readonly string[];
}

export async function listInbox(db: Db, inbox: Inbox, page: PageRequest) {
  const query = db
    .selectFrom('operations.notifications as n')
    .selectAll('n')
    .where((eb) =>
      eb.or([
        ...(inbox.userId ? [eb('n.userId', '=', inbox.userId)] : []),
        ...(inbox.organisationId ? [eb('n.organisationId', '=', inbox.organisationId)] : []),
        ...(inbox.staffPermissions?.length ? [eb('n.staffPermission', 'in', inbox.staffPermissions)] : []),
      ]),
    );
  const result = await pageByTime(query, 'n.createdAt', 'n.id', page, (row) => row.createdAt);
  const ids = result.items.map((item) => item.id);
  const attempts = ids.length
    ? await db
        .selectFrom('operations.notificationAttempts')
        .select(['notificationId', 'channel', 'outcome'])
        .where('notificationId', 'in', ids)
        .orderBy('channel')
        .execute()
    : [];
  const byNotification = Map.groupBy(attempts, (attempt) => attempt.notificationId);
  return {
    ...result,
    items: result.items.map((item) => ({ ...item, channels: byNotification.get(item.id) ?? [] })),
  };
}

export function listPreferences(db: Db, userId: string) {
  return db
    .selectFrom('operations.notificationPreferences')
    .select(['channel', 'category', 'isEnabled'])
    .where('userId', '=', userId)
    .execute();
}

export async function savePreference(
  db: Db,
  preference: {
    userId: string;
    channel: NotificationChannel;
    category: NotificationCategory;
    isEnabled: boolean;
    changedAt: Date;
  },
): Promise<void> {
  const { isEnabled, changedAt } = preference;
  await db
    .insertInto('operations.notificationPreferences')
    .values(preference)
    .onConflict((conflict) =>
      conflict.columns(['userId', 'channel', 'category']).doUpdateSet({ isEnabled, changedAt }),
    )
    .execute();
}

// Audit ------------------------------------------------------------------------------------------

export interface NewAuditEntry {
  readonly requestId: string;
  readonly actorKind: 'guest' | 'customer' | 'supplier' | 'staff' | 'system';
  readonly actorId: string | null;
  readonly organisationId: string | null;
  readonly action: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly reason?: string | null;
  readonly before?: unknown;
  readonly after?: unknown;
  readonly occurredAt: Date;
}

export async function recordAudit(db: Db, entry: NewAuditEntry): Promise<void> {
  const { before, after, ...row } = entry;
  await db
    .insertInto('operations.auditLogs')
    .values({
      id: newId(entry.occurredAt),
      ...row,
      before: before === undefined ? null : json(before),
      after: after === undefined ? null : json(after),
    })
    .execute();
}

export function listAudit(db: Db, page: PageRequest) {
  const query = db
    .selectFrom('operations.auditLogs as a')
    .leftJoin('identity.users as u', 'u.id', 'a.actorId')
    .select([
      'a.id',
      'a.occurredAt',
      'a.actorKind',
      'a.action',
      'a.entityType',
      'a.entityId',
      'a.reason',
      'a.requestId',
      'u.displayName',
    ]);
  return pageByTime(query, 'a.occurredAt', 'a.id', page, (row) => row.occurredAt);
}

// Demand -----------------------------------------------------------------------------------------

export async function saveSearchContext(
  db: Db,
  context: { id: string; intent: unknown; createdAt: Date; expiresAt: Date },
): Promise<void> {
  const { intent, expiresAt } = context;
  await db
    .insertInto('operations.searchContexts')
    .values({ ...context, intent: json(intent) })
    .onConflict((conflict) => conflict.column('id').doUpdateSet({ intent: json(intent), expiresAt }))
    .execute();
}

export function findSearchContext(db: Db, contextId: string, now: Date) {
  return db
    .selectFrom('operations.searchContexts')
    .select('intent')
    .where('id', '=', contextId)
    .where('expiresAt', '>', now)
    .executeTakeFirst();
}

export async function deleteExpiredSearchContexts(db: Db, now: Date): Promise<void> {
  await db.deleteFrom('operations.searchContexts').where('expiresAt', '<=', now).execute();
}

export async function recordSearch(
  db: Db,
  event: {
    occurredAt: Date;
    locale: 'en' | 'ar';
    terms: string[];
    categories: string[];
    zoneId: string | null;
    resultCount: number;
  },
): Promise<void> {
  await db
    .insertInto('operations.searchEvents')
    .values({ id: newId(event.occurredAt), ...event })
    .execute();
}

export async function createProductRequest(
  db: Db,
  request: {
    id: string;
    reference: string;
    wanted: string;
    categoryCode: string | null;
    zoneId: string | null;
    locale: 'en' | 'ar';
    createdAt: Date;
  },
): Promise<void> {
  await db.insertInto('operations.productRequests').values(request).execute();
}

const selectProductRequests = (db: Db) =>
  db
    .selectFrom('operations.productRequests as r')
    .leftJoin('supply.deliveryZones as z', 'z.id', 'r.zoneId')
    .selectAll('r')
    .select('z.nameEn as zoneName');

export function listProductRequests(db: Db, page: PageRequest) {
  return pageByTime(selectProductRequests(db), 'r.createdAt', 'r.id', page, (row) => row.createdAt);
}

export function findProductRequest(db: Db, id: string) {
  return selectProductRequests(db).where('r.id', '=', id).executeTakeFirst();
}

export async function triageDemand(
  db: Db,
  table: 'operations.productRequests' | 'operations.businessEnquiries',
  id: string,
  status: 'reviewed' | 'resolved',
): Promise<boolean> {
  const row = await db
    .updateTable(table)
    .set({ status })
    .where('id', '=', id)
    .returning('id')
    .executeTakeFirst();
  return row !== undefined;
}

export async function createBusinessEnquiry(
  db: Db,
  enquiry: {
    id: string;
    reference: string;
    organisationName: string;
    contactEmail: string;
    interest: string;
    monthlyQuantity: number | null;
    zoneId: string | null;
    consentedAt: Date;
    createdAt: Date;
  },
): Promise<void> {
  await db.insertInto('operations.businessEnquiries').values(enquiry).execute();
}

const selectBusinessEnquiries = (db: Db) =>
  db
    .selectFrom('operations.businessEnquiries as e')
    .leftJoin('supply.deliveryZones as z', 'z.id', 'e.zoneId')
    .selectAll('e')
    .select('z.nameEn as zoneName');

export function listBusinessEnquiries(db: Db, page: PageRequest) {
  return pageByTime(selectBusinessEnquiries(db), 'e.createdAt', 'e.id', page, (row) => row.createdAt);
}

export function findBusinessEnquiry(db: Db, id: string) {
  return selectBusinessEnquiries(db).where('e.id', '=', id).executeTakeFirst();
}
