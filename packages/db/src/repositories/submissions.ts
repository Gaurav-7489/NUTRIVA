import type {
  AllergenCode,
  AllergenDeclaration,
  ClaimKind,
  Nutrient,
  NutritionBasis,
  RevisionSource,
  RevisionStatus,
  StorageClass,
} from '@nutriva/domain';
import { NUTRIENT_UNIT } from '@nutriva/domain';
import { sql } from 'kysely';
import type { Db } from '../store.ts';
import { json } from '../store.ts';

const selectSubmissions = (db: Db) =>
  db
    .selectFrom('catalogue.productRevisions as r')
    .innerJoin('catalogue.productVariants as v', 'v.id', 'r.variantId')
    .innerJoin('catalogue.products as p', 'p.id', 'v.productId')
    .innerJoin('catalogue.brands as b', 'b.id', 'p.brandId')
    .innerJoin('catalogue.categories as c', 'c.id', 'p.categoryId')
    .innerJoin('supply.suppliers as s', 's.id', 'r.supplierId')
    .select([
      'r.id',
      'r.variantId',
      'r.revisionNo',
      'r.status',
      'r.source',
      'r.version',
      'r.nameEn',
      'r.submittedAt',
      'r.updatedAt',
      'v.productId',
      'v.optionEn',
      'v.optionAr',
      'v.packQuantity',
      'v.packUnit',
      'v.gtin',
      'v.slug',
      'v.status as variantStatus',
      'v.version as variantVersion',
      'v.publishedRevisionId',
      'p.brandId',
      'b.nameEn as brandName',
      'c.id as categoryId',
      'c.code as categoryCode',
      's.id as supplierId',
      's.tradingName as supplierName',
      's.status as supplierStatus',
      's.lanes as supplierLanes',
      's.organisationId',
      's.isSimulated',
    ]);
export type SubmissionRecord = Awaited<ReturnType<ReturnType<typeof selectSubmissions>['execute']>>[number];

export function findSubmission(db: Db, revisionId: string) {
  return selectSubmissions(db).where('r.id', '=', revisionId).executeTakeFirst();
}

export function listSupplierSubmissions(db: Db, supplierId: string) {
  return selectSubmissions(db)
    .where('r.supplierId', '=', supplierId)
    .orderBy('r.updatedAt', 'desc')
    .orderBy('r.id')
    .execute();
}

export function listSubmissionsByStatus(db: Db, statuses: readonly RevisionStatus[]) {
  return selectSubmissions(db)
    .where('r.status', 'in', statuses)
    .orderBy(sql`r.submitted_at nulls last`)
    .orderBy('r.id')
    .limit(200)
    .execute();
}

/** Brand names match without regard to case. An unknown one becomes a new, unpublished brand. */
export async function findOrCreateBrand(
  db: Db,
  brand: { id: string; slug: string; nameEn: string; isSimulated: boolean },
): Promise<string> {
  const existing = await db
    .selectFrom('catalogue.brands')
    .select('id')
    .where(sql`lower(name_en)`, '=', brand.nameEn.toLowerCase())
    .executeTakeFirst();
  if (existing) return existing.id;
  await db
    .insertInto('catalogue.brands')
    .values({ ...brand, nameAr: brand.nameEn })
    .execute();
  return brand.id;
}

/**
 * Joins a family that shoppers can already see, or one this supplier started. A family another
 * supplier has only proposed is never revealed, so this supplier gets one of its own.
 */
export async function findOrCreateProduct(
  db: Db,
  product: {
    id: string;
    brandId: string;
    categoryId: string;
    nameEn: string;
    createdBySupplierId: string;
    createdAt: Date;
  },
): Promise<string> {
  const existing = await db
    .selectFrom('catalogue.products as p')
    .select('p.id')
    .where('p.brandId', '=', product.brandId)
    .where('p.categoryId', '=', product.categoryId)
    .where('p.nameEn', '=', product.nameEn)
    .where((eb) =>
      eb.or([
        eb('p.createdBySupplierId', '=', product.createdBySupplierId),
        eb.exists(
          eb
            .selectFrom('catalogue.productVariants as v')
            .select('v.id')
            .whereRef('v.productId', '=', 'p.id')
            .where('v.status', '<>', 'unpublished'),
        ),
      ]),
    )
    .orderBy('p.createdAt')
    .executeTakeFirst();
  if (existing) return existing.id;
  await db.insertInto('catalogue.products').values(product).execute();
  return product.id;
}

export function findCategoryByCode(db: Db, code: string) {
  return db
    .selectFrom('catalogue.categories')
    .select(['id', 'code'])
    .where('code', '=', code as never)
    .executeTakeFirst();
}

export interface VariantIdentity {
  readonly id: string;
  readonly productId: string;
  readonly slug: string;
  readonly gtin: string | null;
  readonly optionEn: string;
  readonly optionAr: string;
  readonly packQuantity: number;
  readonly packUnit: 'g' | 'ml';
}

/** A variant of this size that the supplier may see: one that is or was live, or its own proposal. */
export function findSameVariant(
  db: Db,
  identity: Pick<VariantIdentity, 'productId' | 'optionEn' | 'packQuantity' | 'packUnit'>,
  supplierId: string,
) {
  return db
    .selectFrom('catalogue.productVariants as v')
    .select(['v.id', 'v.slug', 'v.status'])
    .where('v.productId', '=', identity.productId)
    .where('v.optionEn', '=', identity.optionEn)
    .where('v.packQuantity', '=', identity.packQuantity)
    .where('v.packUnit', '=', identity.packUnit)
    .where((eb) =>
      eb.or([
        eb('v.status', '<>', 'unpublished'),
        eb.exists(
          eb
            .selectFrom('catalogue.productRevisions as r')
            .select('r.id')
            .whereRef('r.variantId', '=', 'v.id')
            .where('r.supplierId', '=', supplierId),
        ),
      ]),
    )
    .orderBy('v.createdAt')
    .executeTakeFirst();
}

export async function isSlugTaken(db: Db, slug: string): Promise<boolean> {
  const row = await db
    .selectFrom('catalogue.productVariants')
    .select('id')
    .where('slug', '=', slug)
    .executeTakeFirst();
  return row !== undefined;
}

export async function createVariant(db: Db, identity: VariantIdentity, now: Date): Promise<void> {
  await db
    .insertInto('catalogue.productVariants')
    .values({ ...identity, createdAt: now, updatedAt: now })
    .execute();
}

/** Only for a variant that has never been live. A live identity never changes underneath shoppers. */
export async function updateUnpublishedVariant(
  db: Db,
  identity: Omit<VariantIdentity, 'slug'>,
  now: Date,
): Promise<void> {
  const { id, ...fields } = identity;
  await db
    .updateTable('catalogue.productVariants')
    .set((eb) => ({ ...fields, version: eb('version', '+', 1), updatedAt: now }))
    .where('id', '=', id)
    .where('status', '=', 'unpublished')
    .execute();
}

export async function setVariantStatus(
  db: Db,
  change: { variantId: string; status: 'published' | 'suspended'; publishedRevisionId: string; now: Date },
): Promise<void> {
  const { variantId, now, ...fields } = change;
  await db
    .updateTable('catalogue.productVariants')
    .set((eb) => ({ ...fields, version: eb('version', '+', 1), updatedAt: now }))
    .where('id', '=', variantId)
    .execute();
}

export async function nextRevisionNo(db: Db, variantId: string): Promise<number> {
  const row = await db
    .selectFrom('catalogue.productRevisions')
    .select((eb) => eb.fn.max('revisionNo').as('latest'))
    .where('variantId', '=', variantId)
    .executeTakeFirst();
  return (row?.latest ?? 0) + 1;
}

/** An open proposal by this supplier for this variant, if there is one. */
export function findOpenRevision(db: Db, variantId: string, supplierId: string) {
  return db
    .selectFrom('catalogue.productRevisions')
    .select('id')
    .where('variantId', '=', variantId)
    .where('supplierId', '=', supplierId)
    .where('status', 'in', [
      'draft',
      'submitted',
      'in_review',
      'correction_required',
      'resubmitted',
      'approved',
    ])
    .executeTakeFirst();
}

/** The label facts of a revision, in the form they are written to the database. */
export interface RevisionFacts {
  readonly nameEn: string;
  readonly nameAr: string | null;
  readonly summaryEn: string | null;
  readonly summaryAr?: string | null;
  readonly storageClass: StorageClass;
  readonly servingSize: number | null;
  readonly servingUnit: 'g' | 'ml' | null;
  readonly servingsPerPack: number | null;
  readonly nutrition: ReadonlyArray<{
    readonly nutrient: Nutrient;
    readonly value: number | null;
    readonly basis: NutritionBasis;
    readonly confidence: number | null;
  }>;
  readonly ingredients: ReadonlyArray<{ readonly labelText: string; readonly ingredientId: string | null }>;
  readonly allergens: ReadonlyArray<{
    readonly allergen: AllergenCode;
    readonly declaration: AllergenDeclaration;
  }>;
  readonly claims: ReadonlyArray<{ readonly kind: ClaimKind; readonly code: string }>;
}

export interface NewRevision {
  readonly id: string;
  readonly variantId: string;
  readonly revisionNo: number;
  readonly supplierId: string;
  readonly source: RevisionSource;
  readonly extractionJobId: string | null;
  readonly evidenceIds: readonly string[];
  readonly facts: RevisionFacts;
  readonly now: Date;
}

export async function createRevision(db: Db, revision: NewRevision): Promise<void> {
  const { evidenceIds, facts, now, ...row } = revision;
  const { nutrition, ingredients, allergens, claims, ...columns } = facts;
  await db
    .insertInto('catalogue.productRevisions')
    .values({ ...row, ...columns, status: 'draft', createdAt: now, updatedAt: now })
    .execute();
  if (evidenceIds.length > 0) {
    await db
      .insertInto('catalogue.revisionEvidence')
      .values(evidenceIds.map((evidenceId) => ({ revisionId: revision.id, evidenceId })))
      .execute();
  }
  await writeFacts(db, revision.id, facts);
}

/** Replaces the content of an editable revision. Earlier verification never carries over. */
export async function replaceRevisionFacts(
  db: Db,
  change: { revisionId: string; expectedVersion: number; facts: RevisionFacts; now: Date },
): Promise<boolean> {
  const { nutrition, ingredients, allergens, claims, ...columns } = change.facts;
  const updated = await db
    .updateTable('catalogue.productRevisions')
    .set((eb) => ({
      ...columns,
      ingredientStatus: 'unverified',
      allergenStatus: 'unverified',
      version: eb('version', '+', 1),
      updatedAt: change.now,
    }))
    .where('id', '=', change.revisionId)
    .where('version', '=', change.expectedVersion)
    .returning('id')
    .executeTakeFirst();
  if (!updated) return false;
  for (const table of [
    'catalogue.nutritionFacts',
    'catalogue.revisionIngredients',
    'catalogue.revisionAllergens',
    'catalogue.productClaims',
  ] as const) {
    await db.deleteFrom(table).where('revisionId', '=', change.revisionId).execute();
  }
  await writeFacts(db, change.revisionId, change.facts);
  return true;
}

/** A new label takes the place of the old one, so reviewers never compare with the wrong picture. */
export async function replaceEvidence(db: Db, revisionId: string, evidenceId: string): Promise<void> {
  const { kind } = await db
    .selectFrom('catalogue.productEvidence')
    .select('kind')
    .where('id', '=', evidenceId)
    .executeTakeFirstOrThrow();
  await db
    .deleteFrom('catalogue.revisionEvidence')
    .where('revisionId', '=', revisionId)
    .where('evidenceId', 'in', (eb) =>
      eb.selectFrom('catalogue.productEvidence').select('id').where('kind', '=', kind),
    )
    .execute();
  await db.insertInto('catalogue.revisionEvidence').values({ revisionId, evidenceId }).execute();
}

async function writeFacts(db: Db, revisionId: string, facts: RevisionFacts): Promise<void> {
  if (facts.nutrition.length > 0) {
    await db
      .insertInto('catalogue.nutritionFacts')
      .values(facts.nutrition.map((fact) => ({ revisionId, unit: NUTRIENT_UNIT[fact.nutrient], ...fact })))
      .execute();
  }
  if (facts.ingredients.length > 0) {
    await db
      .insertInto('catalogue.revisionIngredients')
      .values(facts.ingredients.map((entry, index) => ({ revisionId, position: index + 1, ...entry })))
      .execute();
  }
  if (facts.allergens.length > 0) {
    await db
      .insertInto('catalogue.revisionAllergens')
      .values(facts.allergens.map((entry) => ({ revisionId, ...entry })))
      .execute();
  }
  if (facts.claims.length > 0) {
    await db
      .insertInto('catalogue.productClaims')
      .values(facts.claims.map((claim) => ({ revisionId, ...claim })))
      .execute();
  }
}

/** Returns false when the revision moved on since the caller read it. */
export async function setRevisionStatus(
  db: Db,
  change: {
    revisionId: string;
    expectedVersion?: number;
    status: RevisionStatus;
    reviewerId?: string;
    submittedAt?: Date;
    publishedAt?: Date;
    now: Date;
  },
): Promise<boolean> {
  const { revisionId, expectedVersion, now, ...fields } = change;
  let query = db
    .updateTable('catalogue.productRevisions')
    .set((eb) => ({ ...fields, version: eb('version', '+', 1), updatedAt: now }))
    .where('id', '=', revisionId);
  if (expectedVersion !== undefined) query = query.where('version', '=', expectedVersion);
  return (await query.returning('id').executeTakeFirst()) !== undefined;
}

export interface Verification {
  readonly revisionId: string;
  readonly nutrients: readonly Nutrient[];
  readonly ingredients: boolean;
  readonly allergens: boolean;
  readonly claims: ReadonlyArray<{ kind: ClaimKind; code: string; status: 'verified' | 'rejected' }>;
  readonly evidenceId: string;
  readonly reviewerId: string;
  readonly now: Date;
}

/** Marks exactly what the reviewer ticked. A nutrient the label does not state cannot be verified. */
export async function recordVerification(db: Db, check: Verification): Promise<void> {
  const { revisionId, reviewerId, now } = check;
  await db
    .updateTable('catalogue.nutritionFacts')
    .set({ status: 'unverified', evidenceId: null, verifiedBy: null, verifiedAt: null })
    .where('revisionId', '=', revisionId)
    .execute();
  if (check.nutrients.length > 0) {
    await db
      .updateTable('catalogue.nutritionFacts')
      .set({ status: 'verified', evidenceId: check.evidenceId, verifiedBy: reviewerId, verifiedAt: now })
      .where('revisionId', '=', revisionId)
      .where('nutrient', 'in', check.nutrients)
      .where('value', 'is not', null)
      .execute();
  }
  for (const claim of check.claims) {
    await db
      .updateTable('catalogue.productClaims')
      .set({ status: claim.status, decidedBy: reviewerId, decidedAt: now })
      .where('revisionId', '=', revisionId)
      .where('kind', '=', claim.kind)
      .where('code', '=', claim.code)
      .execute();
  }
  await db
    .updateTable('catalogue.productRevisions')
    .set({
      ingredientStatus: check.ingredients ? 'verified' : 'unverified',
      allergenStatus: check.allergens ? 'verified' : 'unverified',
      updatedAt: now,
    })
    .where('id', '=', revisionId)
    .execute();
}

export interface NewDecision {
  readonly id: string;
  readonly revisionId: string;
  readonly outcome:
    | 'in_review'
    | 'correction_required'
    | 'rejected'
    | 'approved'
    | 'published'
    | 'suspended'
    | 'archived';
  readonly note: string | null;
  readonly fieldNotes: Readonly<Record<string, string>>;
  readonly decidedBy: string | null;
  readonly decidedAt: Date;
}

export async function recordDecision(db: Db, decision: NewDecision): Promise<void> {
  await db
    .insertInto('catalogue.reviewDecisions')
    .values({ ...decision, fieldNotes: json(decision.fieldNotes) })
    .execute();
}

export function listDecisions(db: Db, revisionId: string) {
  return db
    .selectFrom('catalogue.reviewDecisions')
    .selectAll()
    .where('revisionId', '=', revisionId)
    .orderBy('decidedAt', 'desc')
    .orderBy('id', 'desc')
    .execute();
}

/** Same barcode, or same brand, name and size. Shown to reviewers only. */
export function findPossibleDuplicates(db: Db, submission: SubmissionRecord) {
  return db
    .selectFrom('catalogue.productVariants as v')
    .innerJoin('catalogue.products as p', 'p.id', 'v.productId')
    .leftJoin('supply.suppliers as s', 's.id', 'p.createdBySupplierId')
    .select(['v.id', 'p.nameEn', 'v.optionEn', 'v.status', 's.tradingName'])
    .where('v.id', '<>', submission.variantId)
    .where('v.status', '<>', 'archived')
    .where((eb) =>
      eb.or([
        ...(submission.gtin ? [eb('v.gtin', '=', submission.gtin)] : []),
        eb.and([
          eb('p.brandId', '=', submission.brandId),
          eb(sql<string>`lower(p.name_en)`, '=', submission.nameEn.toLowerCase()),
          eb('v.packQuantity', '=', submission.packQuantity),
          eb('v.packUnit', '=', submission.packUnit),
        ]),
      ]),
    )
    .orderBy('v.id')
    .limit(10)
    .execute();
}

export interface ProductIdentity {
  readonly brandName: string;
  readonly nameEn: string;
  readonly optionEn: string;
  readonly packQuantity: number;
  readonly packUnit: 'g' | 'ml';
  readonly gtin: string | null;
}

/** A live product that is the same thing. Publishing a second copy is never allowed. */
export function findPublishedTwin(db: Db, identity: ProductIdentity, exceptVariantId: string | null) {
  let query = db
    .selectFrom('catalogue.productVariants as v')
    .innerJoin('catalogue.products as p', 'p.id', 'v.productId')
    .innerJoin('catalogue.brands as b', 'b.id', 'p.brandId')
    .select(['v.id', 'v.slug'])
    .where('v.status', '=', 'published')
    .where((eb) =>
      eb.or([
        ...(identity.gtin ? [eb('v.gtin', '=', identity.gtin)] : []),
        eb.and([
          eb(sql<string>`lower(b.name_en)`, '=', identity.brandName.toLowerCase()),
          eb(sql<string>`lower(p.name_en)`, '=', identity.nameEn.toLowerCase()),
          eb(sql<string>`lower(v.option_en)`, '=', identity.optionEn.toLowerCase()),
          eb('v.packQuantity', '=', identity.packQuantity),
          eb('v.packUnit', '=', identity.packUnit),
        ]),
      ]),
    );
  if (exceptVariantId) query = query.where('v.id', '<>', exceptVariantId);
  return query.executeTakeFirst();
}

/** The newest revision this supplier wrote for a variant. */
export function findLatestRevision(db: Db, variantId: string, supplierId: string) {
  return db
    .selectFrom('catalogue.productRevisions')
    .select(['id', 'status'])
    .where('variantId', '=', variantId)
    .where('supplierId', '=', supplierId)
    .orderBy('revisionNo', 'desc')
    .executeTakeFirst();
}

// Evidence and label reading ---------------------------------------------------------------------

export interface NewEvidence {
  readonly id: string;
  readonly supplierId: string;
  readonly kind: 'nutrition_label' | 'pack_photo' | 'specification_sheet' | 'registration' | 'certificate';
  readonly fileName: string;
  readonly mediaType: string;
  readonly byteSize: number;
  readonly checksum: string;
  readonly storageKey: string;
  readonly isSimulated: boolean;
  readonly createdAt: Date;
}

export async function createEvidence(db: Db, evidence: NewEvidence): Promise<void> {
  await db.insertInto('catalogue.productEvidence').values(evidence).execute();
}

export function findEvidence(db: Db, evidenceId: string) {
  return db
    .selectFrom('catalogue.productEvidence')
    .selectAll()
    .where('id', '=', evidenceId)
    .executeTakeFirst();
}

export async function createExtractionJob(
  db: Db,
  job: { id: string; supplierId: string; evidenceId: string; createdAt: Date },
): Promise<void> {
  await db
    .insertInto('catalogue.extractionJobs')
    .values({ ...job, status: 'queued' })
    .execute();
}

export function findExtractionJob(db: Db, jobId: string) {
  return db
    .selectFrom('catalogue.extractionJobs as j')
    .innerJoin('catalogue.productEvidence as e', 'e.id', 'j.evidenceId')
    .innerJoin('supply.suppliers as s', 's.id', 'j.supplierId')
    .selectAll('j')
    .select(['e.storageKey', 's.organisationId'])
    .where('j.id', '=', jobId)
    .executeTakeFirst();
}

export async function finishExtractionJob(
  db: Db,
  outcome: { id: string; reader: string; result: unknown; errorCode: string | null; finishedAt: Date },
): Promise<void> {
  const { id, result, errorCode, ...fields } = outcome;
  await db
    .updateTable('catalogue.extractionJobs')
    .set({
      ...fields,
      errorCode,
      status: errorCode ? 'failed' : 'succeeded',
      result: errorCode ? null : json(result),
    })
    .where('id', '=', id)
    .execute();
}

/** Open supplier orders that contain a variant. */
export async function countOpenOrdersWith(db: Db, variantId: string): Promise<number> {
  const row = await db
    .selectFrom('commerce.orderItems as i')
    .innerJoin('commerce.supplierOrders as s', 's.id', 'i.supplierOrderId')
    .select((eb) => eb.fn.count<number>('s.id').distinct().as('count'))
    .where('i.variantId', '=', variantId)
    .where('s.status', 'not in', ['completed', 'rejected', 'cancelled'])
    .executeTakeFirstOrThrow();
  return row.count;
}
