import { type CategoryCode, type CategoryRule, NUTRIENTS, type StorageClass } from '@nutriva/domain';
import { sql } from 'kysely';
import type { Db } from '../store.ts';

const byRevision = <Row extends { revisionId: string }>(rows: readonly Row[]) =>
  Map.groupBy(rows, (row) => row.revisionId);

export type RevisionRecord = Awaited<ReturnType<typeof loadRevisions>>[number];

/** Revisions with everything a label says. Submissions, reviews and the storefront all use this. */
export async function loadRevisions(db: Db, revisionIds: readonly string[]) {
  if (revisionIds.length === 0) return [];
  const ids = [...new Set(revisionIds)];
  // One connection serves the embedded database, so these run one after another anyway.
  const revisions = await db
    .selectFrom('catalogue.productRevisions')
    .selectAll()
    .where('id', 'in', ids)
    .execute();
  const nutrition = byRevision(
    await db.selectFrom('catalogue.nutritionFacts').selectAll().where('revisionId', 'in', ids).execute(),
  );
  const ingredients = byRevision(
    await db
      .selectFrom('catalogue.revisionIngredients as r')
      .leftJoin('catalogue.ingredients as i', 'i.id', 'r.ingredientId')
      .select(['r.revisionId', 'r.labelText', 'i.code', 'i.nameEn', 'i.nameAr'])
      .where('r.revisionId', 'in', ids)
      .orderBy('r.position')
      .execute(),
  );
  const allergens = byRevision(
    await db.selectFrom('catalogue.revisionAllergens').selectAll().where('revisionId', 'in', ids).execute(),
  );
  const claims = byRevision(
    await db
      .selectFrom('catalogue.productClaims')
      .selectAll()
      .where('revisionId', 'in', ids)
      .orderBy('code')
      .execute(),
  );
  const evidence = byRevision(
    await db
      .selectFrom('catalogue.revisionEvidence as r')
      .innerJoin('catalogue.productEvidence as e', 'e.id', 'r.evidenceId')
      .select(['r.revisionId', 'e.id', 'e.kind', 'e.fileName', 'e.mediaType', 'e.checksum', 'e.isSimulated'])
      .where('r.revisionId', 'in', ids)
      .execute(),
  );
  const order = new Map(NUTRIENTS.map((nutrient, index) => [nutrient, index]));
  return revisions.map((revision) => ({
    ...revision,
    nutrition: (nutrition.get(revision.id) ?? []).sort(
      (a, b) => (order.get(a.nutrient) ?? 0) - (order.get(b.nutrient) ?? 0),
    ),
    ingredients: ingredients.get(revision.id) ?? [],
    allergens: allergens.get(revision.id) ?? [],
    claims: claims.get(revision.id) ?? [],
    evidence: evidence.get(revision.id) ?? [],
  }));
}

/** A variant with its family, brand and category, whether or not it is published. */
export function selectVariants(db: Db) {
  return db
    .selectFrom('catalogue.productVariants as v')
    .innerJoin('catalogue.products as p', 'p.id', 'v.productId')
    .innerJoin('catalogue.brands as b', 'b.id', 'p.brandId')
    .innerJoin('catalogue.categories as c', 'c.id', 'p.categoryId')
    .select([
      'v.id',
      'v.productId',
      'v.slug',
      'v.gtin',
      'v.optionEn',
      'v.optionAr',
      'v.packQuantity',
      'v.packUnit',
      'v.status',
      'v.version',
      'v.publishedRevisionId',
      'b.slug as brandSlug',
      'b.nameEn as brandNameEn',
      'b.nameAr as brandNameAr',
      'b.isSimulated',
      'c.id as categoryId',
      'c.code as categoryCode',
      'c.nameEn as categoryNameEn',
      'c.nameAr as categoryNameAr',
      'c.isPurchasable',
      'c.isVisible',
    ]);
}
export type VariantRecord = Awaited<ReturnType<ReturnType<typeof selectVariants>['execute']>>[number];
export type ProductRecord = VariantRecord & { readonly revision: RevisionRecord };

export interface PublishedFilter {
  readonly variantIds?: readonly string[];
  readonly ref?: string;
  readonly categories?: readonly CategoryCode[];
  readonly brands?: readonly string[];
  readonly storage?: readonly StorageClass[];
}

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/** The only way public screens read products. Anything not published and visible is absent. */
export async function findPublishedProducts(db: Db, filter: PublishedFilter = {}): Promise<ProductRecord[]> {
  let query = selectVariants(db).where('v.status', '=', 'published').where('c.isVisible', '=', true);
  if (filter.variantIds) {
    if (filter.variantIds.length === 0) return [];
    query = query.where('v.id', 'in', filter.variantIds);
  }
  if (filter.ref) query = query.where(UUID.test(filter.ref) ? 'v.id' : 'v.slug', '=', filter.ref);
  if (filter.categories?.length) query = query.where('c.code', 'in', filter.categories);
  if (filter.brands?.length) query = query.where('b.slug', 'in', filter.brands);
  if (filter.storage?.length) {
    query = query
      .innerJoin('catalogue.productRevisions as r', 'r.id', 'v.publishedRevisionId')
      .where('r.storageClass', 'in', filter.storage);
  }
  const variants = await query.orderBy('v.slug').execute();
  const revisions = await loadRevisions(
    db,
    variants.flatMap((variant) => variant.publishedRevisionId ?? []),
  );
  const byId = new Map(revisions.map((revision) => [revision.id, revision]));
  return variants.flatMap((variant) => {
    const revision = byId.get(variant.publishedRevisionId ?? '');
    return revision ? [{ ...variant, revision }] : [];
  });
}

/** Other published sizes and flavours of the same product. */
export function findPublishedSiblings(db: Db, productId: string) {
  return selectVariants(db)
    .where('v.productId', '=', productId)
    .where('v.status', '=', 'published')
    .orderBy('v.optionEn')
    .orderBy('v.packQuantity')
    .execute();
}

const publishedCount = (reference: 'c.id' | 'b.id') =>
  sql<number>`(select count(*) from catalogue.products p join catalogue.product_variants v on v.product_id = p.id
    where v.status = 'published' and ${sql.ref(reference === 'c.id' ? 'p.category_id' : 'p.brand_id')} = ${sql.ref(reference)})`;

export function listVisibleCategories(db: Db) {
  return db
    .selectFrom('catalogue.categories as c')
    .select([
      'c.id',
      'c.code',
      'c.nameEn',
      'c.nameAr',
      'c.isPurchasable',
      publishedCount('c.id').as('productCount'),
    ])
    .where('c.isVisible', '=', true)
    .orderBy('c.position')
    .execute();
}

export async function listPublishedBrands(db: Db) {
  const brands = await db
    .selectFrom('catalogue.brands as b')
    .select(['b.id', 'b.slug', 'b.nameEn', 'b.nameAr', publishedCount('b.id').as('productCount')])
    .orderBy('b.nameEn')
    .execute();
  return brands.filter((brand) => brand.productCount > 0);
}

export async function findCategoryRule(db: Db, categoryId: string): Promise<CategoryRule | null> {
  const row = await db
    .selectFrom('catalogue.categoryRuleVersions')
    .selectAll()
    .where('categoryId', '=', categoryId)
    .where('status', '=', 'approved')
    .executeTakeFirst();
  return row
    ? {
        version: row.version,
        approved: true,
        requiredNutrients: row.requiredNutrients,
        minProteinPerHundred: row.minProteinPerHundred,
        permittedStorage: row.permittedStorage,
        registrationRequired: row.registrationRequired,
      }
    : null;
}

// Text search ------------------------------------------------------------------------------------

/**
 * Variants containing every word, best match first. Words are already folded to letters and
 * digits, and each matches as a prefix so "choc" finds "chocolate".
 */
export async function matchWords(db: Db, words: readonly string[]): Promise<string[]> {
  const query = words.map((word) => `'${word.replaceAll("'", '')}':*`).join(' & ');
  const rows = await db
    .selectFrom('catalogue.searchDocuments')
    .select(['variantId', sql<number>`ts_rank(document, to_tsquery('simple', ${query}))`.as('rank')])
    .where(sql<boolean>`document @@ to_tsquery('simple', ${query})`)
    .orderBy('rank', 'desc')
    .orderBy('variantId')
    .execute();
  return rows.map((row) => row.variantId);
}

export async function saveSearchDocument(db: Db, variantId: string, content: string): Promise<void> {
  await db
    .insertInto('catalogue.searchDocuments')
    .values({ variantId, content })
    .onConflict((conflict) => conflict.column('variantId').doUpdateSet({ content }))
    .execute();
}

export function listIngredients(db: Db) {
  return db.selectFrom('catalogue.ingredients').selectAll().execute();
}
