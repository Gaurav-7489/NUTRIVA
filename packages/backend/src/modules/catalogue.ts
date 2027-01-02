import type {
  Comparison,
  coreEndpoints,
  Offer,
  OfferList,
  ProductDetail,
  ProductFilter,
  ProductSummary,
} from '@nutriva/contracts';
import { catalogue, pageOfList, suppliers } from '@nutriva/db';
import {
  type CategoryCode,
  type IneligibilityCode,
  type MeasureUnit,
  marketDate,
  money,
  NUTRIENT_UNIT,
  NUTRIENTS,
  type Nutrient,
  type NutritionFact,
  type PackFacts,
  perHundred,
  perServing,
  pricePerTenGramsProtein,
  type Restrictions,
  restrictionConflicts,
  type SearchSort,
  type StorageClass,
  type SuitabilitySubject,
  stockLevel,
} from '@nutriva/domain';
import type { Context, HandlersOf } from '../context.ts';
import { findOptionalZone, localised, moneyOrNull, presentZone } from '../present.ts';
import { found } from '../problem.ts';
import {
  deliveredCostMinor,
  type EvaluatedOffer,
  evaluateOffers,
  type OfferRanking,
  rankVariantOffers,
} from './offer-evaluation.ts';

type Product = catalogue.ProductRecord;

// Facts ------------------------------------------------------------------------------------------

export function nutritionOf(revision: catalogue.RevisionRecord): Partial<Record<Nutrient, NutritionFact>> {
  return Object.fromEntries(revision.nutrition.map((fact) => [fact.nutrient, fact]));
}

export const packFacts = (
  variant: Pick<Product, 'packQuantity' | 'packUnit'>,
  revision: Pick<catalogue.RevisionRecord, 'servingSize' | 'servingUnit' | 'servingsPerPack'>,
): PackFacts => ({
  packQuantity: variant.packQuantity,
  packUnit: variant.packUnit,
  servingSize: revision.servingSize,
  servingUnit: revision.servingUnit,
  servingsPerPack: revision.servingsPerPack,
});

const suitabilityOf = ({ revision }: Product): SuitabilitySubject => ({
  allergens: { status: revision.allergenStatus, declared: revision.allergens },
  ingredients: {
    status: revision.ingredientStatus,
    codes: revision.ingredients.flatMap((entry) => entry.code ?? []),
    hasUnmatched: revision.ingredients.some((entry) => entry.code === null),
  },
  diets: revision.claims.flatMap((claim) =>
    claim.kind === 'diet'
      ? [{ diet: claim.code as SuitabilitySubject['diets'][number]['diet'], status: claim.status }]
      : [],
  ),
});

function presentFacts(context: Context, product: Product, unit: MeasureUnit): ProductDetail['facts'] {
  const { revision } = product;
  const nutrition = nutritionOf(revision);
  const pack = packFacts(product, revision);
  const declared = (kind: string) =>
    revision.allergens.filter((entry) => entry.declaration === kind).map((entry) => entry.allergen);
  return {
    serving:
      revision.servingSize !== null && revision.servingUnit !== null
        ? { size: revision.servingSize, unit: revision.servingUnit }
        : null,
    servingsPerPack: revision.servingsPerPack,
    perHundredUnit: unit,
    // Every nutrient is listed, so a gap is visible instead of missing from the table.
    nutrition: NUTRIENTS.map((nutrient) => ({
      nutrient,
      unit: NUTRIENT_UNIT[nutrient],
      perServing: perServing(nutrition[nutrient], pack),
      perHundred: perHundred(nutrition[nutrient], pack, unit),
    })),
    ingredients: {
      isVerified: revision.ingredientStatus === 'verified',
      items: revision.ingredients.map((entry) => localised(context.locale, entry.labelText, entry.nameAr)),
    },
    allergens: {
      isVerified: revision.allergenStatus === 'verified',
      contains: declared('contains'),
      mayContain: declared('may_contain'),
      unclear: declared('unknown'),
    },
  };
}

// Product cards ----------------------------------------------------------------------------------

function summarise(
  context: Context,
  product: Product,
  ranking: OfferRanking,
  zoneId: string | null,
): ProductSummary {
  const { locale } = context;
  const { revision } = product;
  const best = ranking.ranked[0]?.offer;
  const nutrition = nutritionOf(revision);
  const pack = packFacts(product, revision);
  return {
    variantId: product.id,
    slug: product.slug,
    name: localised(locale, revision.nameEn, revision.nameAr),
    option: localised(locale, product.optionEn, product.optionAr),
    brand: { slug: product.brandSlug, name: localised(locale, product.brandNameEn, product.brandNameAr) },
    category: {
      code: product.categoryCode,
      name: localised(locale, product.categoryNameEn, product.categoryNameAr),
    },
    pack: { quantity: product.packQuantity, unit: product.packUnit },
    storage: revision.storageClass,
    proteinPerServing: perServing(nutrition.protein, pack),
    pricePerTenGramsProtein: pricePerTenGramsProtein(
      best?.record.unitPriceMinor ?? null,
      nutrition.protein,
      pack,
    ),
    diets: suitabilityOf(product).diets.flatMap(({ diet, status }) => (status === 'verified' ? [diet] : [])),
    availability: !product.isPurchasable ? 'not_sold_yet' : best ? 'available' : 'unavailable',
    deliveryChecked: zoneId !== null,
    offerCount: ranking.ranked.length,
    recommended: best
      ? {
          offerId: best.offerId,
          supplier: best.record.supplierName,
          price: money(best.record.unitPriceMinor),
          minQuantity: best.record.minQuantity,
          window: best.terms?.window ?? null,
        }
      : null,
    isSimulated: product.isSimulated,
  };
}

/** Cards for products that are already loaded, in the same order. */
async function summariseAll(
  context: Context,
  products: readonly Product[],
  zoneId: string | null,
): Promise<ProductSummary[]> {
  const variantIds = products.map((product) => product.id);
  const byVariant = Map.groupBy(
    await evaluateOffers(context, { variantIds }, zoneId),
    (offer) => offer.record.variantId,
  );
  return products.map((product) =>
    summarise(context, product, rankVariantOffers(context, byVariant.get(product.id) ?? [], null), zoneId),
  );
}

// Finding products -------------------------------------------------------------------------------

export interface ProductQuery extends Restrictions {
  /** Variants that matched the words, best first. Null when there were no words. */
  readonly matches: readonly string[] | null;
  readonly categories: readonly CategoryCode[];
  readonly brands: readonly string[];
  readonly storage: readonly StorageClass[];
  readonly minProteinPerServing: number | null;
  readonly minPriceMinor: number | null;
  readonly maxPriceMinor: number | null;
  readonly availableOnly: boolean;
  readonly sort: SearchSort;
  readonly zoneId: string | null;
}

/** Nulls sort last in both directions: an unknown value is never the best one. */
function byNumber(read: (item: ProductSummary) => number | null, direction: 1 | -1) {
  return (a: ProductSummary, b: ProductSummary) => {
    const [x, y] = [read(a), read(b)];
    if (x === y) return 0;
    if (x === null) return 1;
    return y === null ? -1 : (x - y) * direction;
  };
}

const price = (item: ProductSummary) => item.recommended?.price.amountMinor ?? null;
const SORTS: Record<Exclude<SearchSort, 'relevance'>, ReturnType<typeof byNumber>> = {
  price_asc: byNumber(price, 1),
  price_desc: byNumber(price, -1),
  protein_desc: byNumber((item) => item.proteinPerServing.value, -1),
  value_asc: byNumber((item) => item.pricePerTenGramsProtein.value, 1),
};

/**
 * The one list query behind browsing and search. Hard exclusions run before anything is ranked,
 * and a product with missing evidence never passes one.
 */
export async function findProducts(context: Context, query: ProductQuery): Promise<ProductSummary[]> {
  const products = await catalogue.findPublishedProducts(context.db, {
    ...(query.matches ? { variantIds: query.matches } : {}),
    categories: query.categories,
    brands: query.brands,
    storage: query.storage,
  });
  const permitted = products.filter(
    (product) => restrictionConflicts(suitabilityOf(product), query).length === 0,
  );
  const summaries = (await summariseAll(context, permitted, query.zoneId)).filter((item) => {
    const protein = item.proteinPerServing.value;
    const cost = price(item);
    if (query.availableOnly && item.availability !== 'available') return false;
    if (query.minProteinPerServing !== null && (protein ?? -1) < query.minProteinPerServing) return false;
    if (query.minPriceMinor !== null && (cost === null || cost < query.minPriceMinor)) return false;
    return query.maxPriceMinor === null || (cost !== null && cost <= query.maxPriceMinor);
  });

  const position = new Map(query.matches?.map((id, index) => [id, index]));
  const isUnavailable = (item: ProductSummary) => (item.availability === 'available' ? 0 : 1);
  const byRelevance = (a: ProductSummary, b: ProductSummary) =>
    isUnavailable(a) - isUnavailable(b) ||
    (position.get(a.variantId) ?? 0) - (position.get(b.variantId) ?? 0);
  // The database already ordered by slug and sorting is stable, so ties always fall the same way.
  return summaries.sort(query.sort === 'relevance' ? byRelevance : SORTS[query.sort]);
}

async function listProducts(context: Context, filter: ProductFilter) {
  await findOptionalZone(context, filter.zoneId);
  const items = await findProducts(context, {
    matches: null,
    categories: filter.category,
    brands: filter.brand,
    storage: filter.storage,
    diets: filter.diet,
    excludeAllergens: filter.excludeAllergen,
    excludeIngredients: [],
    minProteinPerServing: filter.minProtein ?? null,
    minPriceMinor: null,
    maxPriceMinor: filter.maxPriceMinor ?? null,
    availableOnly: filter.available,
    sort: filter.sort,
    zoneId: filter.zoneId ?? null,
  });
  return pageOfList(items, filter);
}

async function loadPublished(context: Context, ref: string): Promise<Product> {
  return found((await catalogue.findPublishedProducts(context.db, { ref }))[0], 'Product');
}

async function getProduct(context: Context, ref: string, zoneId: string | null): Promise<ProductDetail> {
  const product = await loadPublished(context, ref);
  const [summary] = await summariseAll(context, [product], zoneId);
  const { revision } = product;
  const { locale } = context;
  const siblings = await catalogue.findPublishedSiblings(context.db, product.productId);
  return {
    ...found(summary, 'Product'),
    summary: revision.summaryEn ? localised(locale, revision.summaryEn, revision.summaryAr) : null,
    facts: presentFacts(context, product, product.packUnit),
    claims: revision.claims.flatMap(({ kind, code, status }) =>
      status === 'verified' ? [{ kind, code }] : [],
    ),
    evidence: {
      revisionNo: revision.revisionNo,
      verifiedOn: revision.publishedAt ? marketDate(revision.publishedAt) : null,
      kinds: [...new Set(revision.evidence.map((entry) => entry.kind))],
    },
    options: siblings.map((sibling) => ({
      variantId: sibling.id,
      slug: sibling.slug,
      option: localised(locale, sibling.optionEn, sibling.optionAr),
      pack: { quantity: sibling.packQuantity, unit: sibling.packUnit },
      isCurrent: sibling.id === product.id,
    })),
  };
}

// Offers -----------------------------------------------------------------------------------------

/** Reasons that concern only NUTRIVA and the supplier. Such an offer is left out altogether. */
const PRIVATE_REASONS: readonly IneligibilityCode[] = [
  'SUPPLIER_NOT_ACTIVE',
  'SUPPLIER_DOCUMENTS_NOT_CURRENT',
  'PRODUCT_NOT_PUBLISHED',
  'OFFER_NOT_ACTIVE',
  'PRICE_NOT_VALID',
];

function presentOffer(offer: EvaluatedOffer, quantity: number, ranking: Offer['ranking']): Offer {
  const { record, terms } = offer;
  const { eligible, reasons } = offer.check(quantity);
  return {
    offerId: offer.offerId,
    supplier: { id: record.supplierId, name: record.supplierName },
    price: money(record.unitPriceMinor),
    minQuantity: record.minQuantity,
    maxQuantity: record.maxQuantity,
    stock: stockLevel(offer.available, offer.freshness),
    stockConfirmedAt: record.sourceEventAt.toISOString(),
    isEligible: eligible,
    reasons: [...reasons],
    delivery: terms && {
      fee: money(terms.feeMinor),
      freeOver: moneyOrNull(terms.freeOverMinor),
      minimumOrder: terms.minimumOrderMinor > 0 ? money(terms.minimumOrderMinor) : null,
      window: terms.window,
    },
    deliveredCost: terms && money(deliveredCostMinor(offer, quantity)),
    ranking,
  };
}

async function listProductOffers(
  context: Context,
  ref: string,
  query: { zoneId?: string | undefined; quantity: number },
): Promise<OfferList> {
  const { quantity } = query;
  const product = await loadPublished(context, ref);
  const zone = await findOptionalZone(context, query.zoneId);
  const candidates = (await evaluateOffers(context, { variantIds: [product.id] }, zone?.id ?? null)).filter(
    (offer) => !offer.check(quantity).reasons.some((reason) => PRIVATE_REASONS.includes(reason)),
  );
  const { ranked } = rankVariantOffers(context, candidates, quantity);
  const unranked = candidates
    .filter((offer) => !offer.check(quantity).eligible)
    .sort((a, b) => a.record.unitPriceMinor - b.record.unitPriceMinor);
  return {
    variantId: product.id,
    quantity,
    zone: zone && presentZone(context, zone),
    isProvisional: zone === null,
    rankingVersion: context.policies.ranking.version,
    recommendedOfferId: ranked[0]?.offer.offerId ?? null,
    offers: [
      ...ranked.map(({ offer, rank, score, components, strengths }) =>
        presentOffer(offer, quantity, { rank, score, components, strengths: [...strengths] }),
      ),
      ...unranked.map((offer) => presentOffer(offer, quantity, null)),
    ],
  };
}

// Comparison -------------------------------------------------------------------------------------

async function compareProducts(
  context: Context,
  request: { variantIds: string[]; zoneId?: string | undefined },
): Promise<Comparison> {
  await findOptionalZone(context, request.zoneId);
  const wanted = [...new Set(request.variantIds)];
  const loaded = new Map(
    (await catalogue.findPublishedProducts(context.db, { variantIds: wanted })).map((product) => [
      product.id,
      product,
    ]),
  );
  const products = wanted.flatMap((id) => loaded.get(id) ?? []);
  const units = new Set(products.map((product) => product.packUnit));
  const [onlyUnit] = units;
  const summaries = await summariseAll(context, products, request.zoneId ?? null);
  return {
    items: products.map((product, index) => ({
      product: found(summaries[index], 'Product'),
      facts: presentFacts(context, product, product.packUnit),
    })),
    perHundredUnit: units.size === 1 && onlyUnit ? onlyUnit : null,
    unavailableIds: wanted.filter((id) => !loaded.has(id)),
  };
}

type CatalogueEndpoints = Pick<
  typeof coreEndpoints,
  | 'listCategories'
  | 'listBrands'
  | 'listZones'
  | 'listProducts'
  | 'getProduct'
  | 'listProductOffers'
  | 'compareProducts'
>;

export const catalogueHandlers: HandlersOf<CatalogueEndpoints> = {
  listCategories: async (context) => ({
    items: (await catalogue.listVisibleCategories(context.db)).map(({ nameEn, nameAr, ...category }) => ({
      ...category,
      name: localised(context.locale, nameEn, nameAr),
    })),
  }),
  listBrands: async (context) => ({
    items: (await catalogue.listPublishedBrands(context.db)).map(({ nameEn, nameAr, ...brand }) => ({
      ...brand,
      name: localised(context.locale, nameEn, nameAr),
    })),
  }),
  listZones: async (context) => ({
    items: (await suppliers.listZones(context.db)).map((zone) => presentZone(context, zone)),
  }),
  listProducts: (context, { query }) => listProducts(context, query),
  getProduct: async (context, { params, query }) => {
    const zone = await findOptionalZone(context, query.zoneId);
    return getProduct(context, params.ref, zone?.id ?? null);
  },
  listProductOffers: (context, { params, query }) => listProductOffers(context, params.ref, query),
  compareProducts: (context, { body }) => compareProducts(context, body),
};
