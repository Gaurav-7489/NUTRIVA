import type { DocumentKind, SupplierStatus } from '@nutriva/domain';
import { sql } from 'kysely';
import type { Db } from '../store.ts';

const selectSuppliers = (db: Db) =>
  db
    .selectFrom('supply.suppliers as s')
    .leftJoin('supply.supplierConnections as c', 'c.supplierId', 's.id')
    .selectAll('s')
    .select([
      'c.kind as connectionKind',
      'c.status as connectionStatus',
      'c.lastSuccessAt',
      'c.lastError',
      sql<number>`(select count(*) from supply.supplier_offers o where o.supplier_id = s.id and o.status = 'active')`.as(
        'activeOffers',
      ),
    ]);
export type SupplierRecord = Awaited<ReturnType<ReturnType<typeof selectSuppliers>['execute']>>[number];

export function listSuppliers(db: Db, status?: SupplierStatus) {
  const query = selectSuppliers(db).orderBy('s.updatedAt', 'desc').orderBy('s.id');
  return (status ? query.where('s.status', '=', status) : query).execute();
}

export function findSupplier(db: Db, supplierId: string) {
  return selectSuppliers(db).where('s.id', '=', supplierId).executeTakeFirst();
}

export function findOpenSupplierByEmail(db: Db, email: string) {
  return db
    .selectFrom('supply.suppliers')
    .select('id')
    .where('contactEmail', '=', email)
    .where('status', '<>', 'rejected')
    .executeTakeFirst();
}

export async function loadDocuments(db: Db, supplierIds: readonly string[]) {
  if (supplierIds.length === 0) return new Map<string, never[]>();
  const rows = await db
    .selectFrom('supply.supplierDocuments')
    .selectAll()
    .where('supplierId', 'in', [...new Set(supplierIds)])
    .orderBy('kind')
    .execute();
  return Map.groupBy(rows, (row) => row.supplierId);
}

export interface NewSupplier {
  readonly id: string;
  readonly organisationId: string;
  readonly slug: string;
  readonly legalName: string;
  readonly tradingName: string;
  readonly contactEmail: string;
  readonly summary: string | null;
  readonly origin: 'application' | 'invitation';
  readonly status: SupplierStatus;
  readonly lanes: ('ambient' | 'chilled' | 'frozen')[];
  readonly requestedCategories: string[];
  readonly isSimulated: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export async function createSupplier(db: Db, supplier: NewSupplier): Promise<void> {
  const { organisationId: id, legalName: name, createdAt } = supplier;
  await db.insertInto('identity.organisations').values({ id, name, createdAt }).execute();
  await db.insertInto('supply.suppliers').values(supplier).execute();
}

/** Returns false when somebody else changed the supplier first. */
export async function setSupplierStatus(
  db: Db,
  change: { id: string; expectedVersion: number; status: SupplierStatus; reason: string | null; now: Date },
): Promise<boolean> {
  const row = await db
    .updateTable('supply.suppliers')
    .set((eb) => ({
      status: change.status,
      statusReason: change.reason,
      version: eb('version', '+', 1),
      updatedAt: change.now,
    }))
    .where('id', '=', change.id)
    .where('version', '=', change.expectedVersion)
    .returning('id')
    .executeTakeFirst();
  return row !== undefined;
}

export interface DocumentDecision {
  readonly id: string;
  readonly supplierId: string;
  readonly kind: DocumentKind;
  readonly status: 'approved' | 'rejected';
  readonly expiresOn: string | null;
  readonly reason: string | null;
  readonly reviewedBy: string;
  readonly reviewedAt: Date;
}

export async function decideDocument(db: Db, decision: DocumentDecision): Promise<void> {
  const { id, supplierId, kind, reviewedAt, ...outcome } = decision;
  const values = { ...outcome, reviewedAt, updatedAt: reviewedAt };
  await db
    .insertInto('supply.supplierDocuments')
    .values({ id, supplierId, kind, ...values })
    .onConflict((conflict) =>
      conflict
        .columns(['supplierId', 'kind'])
        .doUpdateSet((eb) => ({ ...values, version: eb('supply.supplierDocuments.version', '+', 1) })),
    )
    .execute();
}

export function listZones(db: Db) {
  return db.selectFrom('supply.deliveryZones').selectAll().orderBy('position').execute();
}

export function findZone(db: Db, zoneId: string) {
  return db.selectFrom('supply.deliveryZones').selectAll().where('id', '=', zoneId).executeTakeFirst();
}

// Stock connections ------------------------------------------------------------------------------

export function findConnection(db: Db, supplierId: string) {
  return db
    .selectFrom('supply.supplierConnections')
    .selectAll()
    .where('supplierId', '=', supplierId)
    .executeTakeFirst();
}

/** Connected suppliers whose next check is due. */
export function findDueConnections(db: Db, now: Date) {
  return db
    .selectFrom('supply.supplierConnections as c')
    .innerJoin('supply.suppliers as s', 's.id', 'c.supplierId')
    .select(['c.supplierId', 'c.nextSyncAt'])
    .where('c.kind', '=', 'simulated_feed')
    .where('c.status', '<>', 'paused')
    .where('s.status', '=', 'active')
    .where((eb) => eb.or([eb('c.nextSyncAt', 'is', null), eb('c.nextSyncAt', '<=', now)]))
    .execute();
}

export async function recordSync(
  db: Db,
  result: { supplierId: string; error: string | null; nextSyncAt: Date; now: Date },
): Promise<void> {
  const { supplierId, error, nextSyncAt, now } = result;
  await db
    .updateTable('supply.supplierConnections')
    .set((eb) =>
      error
        ? {
            status: 'failing',
            lastError: error,
            failureCount: eb('failureCount', '+', 1),
            nextSyncAt,
            updatedAt: now,
          }
        : {
            status: 'healthy',
            lastError: null,
            failureCount: 0,
            lastSuccessAt: now,
            nextSyncAt,
            updatedAt: now,
          },
    )
    .where('supplierId', '=', supplierId)
    .execute();
}
