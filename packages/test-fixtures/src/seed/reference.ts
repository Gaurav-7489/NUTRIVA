import { type Db, identity, sha256, stableId, suppliers } from '@nutriva/db';
import * as seeding from '@nutriva/db/seeding';
import { addDays, marketDate, type StorageClass } from '@nutriva/domain';
import { INGREDIENTS, type IngredientKey } from '../catalogue/ingredients.ts';
import { BRANDS, type BrandKey, CATEGORIES, REQUIRED_NUTRIENTS } from '../catalogue/reference.ts';
import { idOf } from '../ids.ts';
import { PEOPLE, type PersonKey } from '../people.ts';
import { type LaneSeed, SUPPLIERS, type SupplierSeed, ZONES, type ZoneKey } from '../suppliers.ts';
import type { Words } from '../words.ts';
import { hoursBefore } from './play.ts';

const fils = (aed: number): number => Math.round(aed * 100);
const entriesOf = <Key extends string, Value>(record: Partial<Record<Key, Value>>) =>
  Object.entries(record) as [Key, Value][];

/** Zones, categories with their rules, brands and the controlled list of ingredients. */
export async function seedVocabulary(db: Db): Promise<void> {
  await seeding.insertRows(
    db,
    'supply.deliveryZones',
    entriesOf<ZoneKey, Words>(ZONES).map(([key, [nameEn, nameAr]], position) => ({
      id: idOf.zone(key),
      code: key,
      nameEn,
      nameAr,
      position,
      isSimulated: true,
    })),
  );
  await seeding.insertRows(
    db,
    'catalogue.categories',
    CATEGORIES.map(({ code, name: [nameEn, nameAr], isPurchasable }, position) => ({
      id: idOf.category(code),
      code,
      nameEn,
      nameAr,
      position,
      isVisible: true,
      isPurchasable,
    })),
  );
  await seeding.insertRows(
    db,
    'catalogue.categoryRuleVersions',
    CATEGORIES.map(({ code, minProteinPerHundred, storage, registrationRequired }) => ({
      id: stableId('category-rule', code, '1'),
      categoryId: idOf.category(code),
      version: 1,
      status: 'approved' as const,
      requiredNutrients: [...REQUIRED_NUTRIENTS],
      minProteinPerHundred,
      permittedStorage: [...storage],
      registrationRequired,
      note: 'Illustrative rule for the demo. Not approved by anybody.',
    })),
  );
  await seeding.insertRows(
    db,
    'catalogue.brands',
    entriesOf<BrandKey, Words>(BRANDS).map(([key, [nameEn, nameAr]]) => ({
      id: idOf.brand(key),
      slug: key,
      nameEn,
      nameAr,
      isSimulated: true,
    })),
  );
  await seeding.insertRows(
    db,
    'catalogue.ingredients',
    entriesOf<IngredientKey, Words>(INGREDIENTS).map(([code, [nameEn, nameAr]]) => ({
      id: idOf.ingredient(code),
      code,
      nameEn,
      nameAr,
    })),
  );
}

export async function seedPeople(db: Db, now: Date): Promise<void> {
  for (const { key, name, email, phone, locale = 'en' } of PEOPLE) {
    await identity.createUser(db, {
      id: idOf.user(key as PersonKey),
      displayName: name,
      email,
      phone: phone ?? null,
      locale,
      isSimulated: true,
    });
  }
  await seeding.insertRows(
    db,
    'identity.staffRoles',
    PEOPLE.flatMap(({ key, staffRole }) =>
      staffRole ? [{ userId: idOf.user(key as PersonKey), role: staffRole, grantedAt: now }] : [],
    ),
  );
}

/** Needs the people first: documents carry the name of whoever approved them. */
export async function seedSuppliers(db: Db, now: Date): Promise<void> {
  for (const supplier of SUPPLIERS) {
    const member = PEOPLE.find((person) => person.supplier === supplier.key);
    if (!member) throw new Error(`Nobody works for ${supplier.key}`);
    const createdAt = hoursBefore(now, supplier.record.fulfilled > 0 ? 24 * 200 : 24 * 6);
    await suppliers.createSupplier(db, {
      id: idOf.supplier(supplier.key),
      organisationId: idOf.organisation(supplier.key),
      slug: supplier.key,
      legalName: supplier.legalName,
      tradingName: supplier.name,
      contactEmail: member.email,
      summary: supplier.summary,
      origin: supplier.origin,
      status: supplier.status,
      // An applicant without any lanes yet still says what they would like to send.
      lanes: lanesOf(supplier).length > 0 ? lanesOf(supplier) : ['ambient'],
      requestedCategories: [...supplier.categories],
      isSimulated: true,
      createdAt,
      updatedAt: createdAt,
    });
    if (supplier.statusReason) {
      await suppliers.setSupplierStatus(db, {
        id: idOf.supplier(supplier.key),
        expectedVersion: 1,
        status: supplier.status,
        reason: supplier.statusReason,
        now: hoursBefore(now, 24 * 9),
      });
    }
    await seeding.insertRows(db, 'identity.memberships', [
      {
        userId: idOf.user(member.key as PersonKey),
        organisationId: idOf.organisation(supplier.key),
        role: 'owner',
      },
    ]);
  }
  await seedDocuments(db, now);
  await seedDelivery(db);
  await seedConnections(db, now);
}

const lanesOf = (supplier: SupplierSeed) => Object.keys(supplier.lanes) as StorageClass[];

async function seedDocuments(db: Db, now: Date): Promise<void> {
  const reviewedAt = hoursBefore(now, 24 * 5);
  await seeding.insertRows(
    db,
    'supply.supplierDocuments',
    SUPPLIERS.flatMap((supplier) =>
      supplier.documents.map(({ kind, status, expiresInDays, reason = null }) => ({
        id: stableId('supplier-document', supplier.key, kind),
        supplierId: idOf.supplier(supplier.key),
        kind,
        status,
        reference: `FICTIONAL-${sha256(`${supplier.key}:${kind}`).slice(0, 8).toUpperCase()}`,
        expiresOn: expiresInDays === undefined ? null : addDays(marketDate(now), expiresInDays),
        reason,
        ...(status === 'approved' ? { reviewedBy: idOf.user('jordan'), reviewedAt } : {}),
      })),
    ),
  );
}

async function seedDelivery(db: Db): Promise<void> {
  const profiles = SUPPLIERS.flatMap((supplier) =>
    entriesOf<StorageClass, LaneSeed>(supplier.lanes).map(([lane, terms]) => ({
      id: stableId('fulfilment-profile', supplier.key, lane),
      supplier,
      lane,
      terms,
    })),
  );
  await seeding.insertRows(
    db,
    'supply.fulfilmentProfiles',
    profiles.map(({ id, supplier, lane, terms }) => ({
      id,
      supplierId: idOf.supplier(supplier.key),
      lane,
      cutoffHour: terms.cutoffHour,
      closedWeekdays: [...terms.closedWeekdays],
      leadDaysMin: terms.leadDays[0],
      leadDaysMax: terms.leadDays[1],
      isApproved: supplier.status === 'active' || supplier.status === 'suspended',
    })),
  );
  await seeding.insertRows(
    db,
    'supply.deliveryCoverage',
    profiles.flatMap(({ id, terms }) =>
      entriesOf(terms.zones).map(([zone, { fee, freeOver, minimum = 0 }]) => ({
        profileId: id,
        zoneId: idOf.zone(zone),
        feeMinor: fils(fee),
        freeOverMinor: freeOver === undefined ? null : fils(freeOver),
        minimumOrderMinor: fils(minimum),
      })),
    ),
  );
}

async function seedConnections(db: Db, now: Date): Promise<void> {
  await seeding.insertRows(
    db,
    'supply.supplierConnections',
    SUPPLIERS.flatMap(({ key, stock }) => {
      if (!stock.connection) return [];
      const isFailing = stock.connection === 'failing';
      return {
        supplierId: idOf.supplier(key),
        kind: 'simulated_feed' as const,
        status: stock.connection,
        failureCount: isFailing ? 18 : 0,
        lastError: isFailing ? 'SIMULATED_TIMEOUT' : null,
        lastSuccessAt: confirmedAt(key, now),
        nextSyncAt: hoursBefore(now, isFailing ? -0.3 : -0.25),
      };
    }),
  );
  await seeding.insertRows(
    db,
    'supply.supplierPerformanceBaselines',
    SUPPLIERS.map(({ key, record }) => ({ supplierId: idOf.supplier(key), ...record, isSimulated: true })),
  );
}

/** When a supplier's quantities were last confirmed, unless a single offer says otherwise. */
export function confirmedAt(key: SupplierSeed['key'], now: Date): Date {
  const { stock } = SUPPLIERS.find((supplier) => supplier.key === key) as SupplierSeed;
  if (stock.connection === 'healthy') return hoursBefore(now, 0.2);
  return hoursBefore(now, stock.connection === 'failing' ? 9 : 5);
}
