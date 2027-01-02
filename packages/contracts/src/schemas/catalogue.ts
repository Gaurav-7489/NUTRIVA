import {
  ALLERGEN_CODES,
  CLAIM_KINDS,
  EVIDENCE_KINDS,
  INELIGIBILITY_CODES,
  NUTRIENTS,
  RANKING_STRENGTHS,
  SEARCH_SORTS,
  STOCK_LEVELS,
  UNAVAILABLE_REASONS,
} from '@nutriva/domain';
import { z } from 'zod';
import {
  calendarDateSchema,
  categoryCodeSchema,
  deliveryWindowSchema,
  dietCodeSchema,
  flagQuery,
  idSchema,
  listQuery,
  measureUnitSchema,
  moneySchema,
  namedReferenceSchema,
  packSchema,
  pageQuery,
  storageClassSchema,
  timestampSchema,
  zoneSchema,
} from './common.ts';

export const allergenSchema = z.enum(ALLERGEN_CODES);
export const nutrientSchema = z.enum(NUTRIENTS);

/** Either a verified number or the reason there is none. Never a zero that means "unknown". */
export const measuredSchema = z.object({
  value: z.number().nullable(),
  reason: z.enum(UNAVAILABLE_REASONS).nullable(),
});

export const categorySchema = z.object({
  id: idSchema,
  code: categoryCodeSchema,
  name: z.string(),
  isPurchasable: z.boolean(),
  productCount: z.int().min(0),
});
export type Category = z.infer<typeof categorySchema>;

export const brandSchema = z.object({
  id: idSchema,
  slug: z.string(),
  name: z.string(),
  productCount: z.int().min(0),
});
export type Brand = z.infer<typeof brandSchema>;

export const AVAILABILITY = ['available', 'unavailable', 'not_sold_yet'] as const;

export const productSummarySchema = z.object({
  variantId: idSchema,
  slug: z.string(),
  name: z.string(),
  /** Flavour or cut. Empty when the product has only one. */
  option: z.string(),
  brand: z.object({ slug: z.string(), name: z.string() }),
  category: z.object({ code: categoryCodeSchema, name: z.string() }),
  pack: packSchema,
  storage: storageClassSchema,
  proteinPerServing: measuredSchema,
  /** Fils for every 10 g of verified protein, before delivery. */
  pricePerTenGramsProtein: measuredSchema,
  diets: z.array(dietCodeSchema),
  availability: z.enum(AVAILABILITY),
  /** False until a delivery area is chosen. Availability is then provisional. */
  deliveryChecked: z.boolean(),
  offerCount: z.int().min(0),
  recommended: z
    .object({
      offerId: idSchema,
      supplier: z.string(),
      price: moneySchema,
      minQuantity: z.int().min(1),
      window: deliveryWindowSchema.nullable(),
    })
    .nullable(),
  isSimulated: z.boolean(),
});
export type ProductSummary = z.infer<typeof productSummarySchema>;

export const nutritionRowSchema = z.object({
  nutrient: nutrientSchema,
  unit: z.enum(['g', 'kcal']),
  perServing: measuredSchema,
  perHundred: measuredSchema,
});
export const declarationSchema = z.object({
  /** True only after a reviewer checked the whole statement against the evidence. */
  isVerified: z.boolean(),
  contains: z.array(allergenSchema),
  mayContain: z.array(allergenSchema),
  unclear: z.array(allergenSchema),
});

export const productFactsSchema = z.object({
  serving: z.object({ size: z.number(), unit: measureUnitSchema }).nullable(),
  servingsPerPack: z.number().nullable(),
  /** What "per 100" means for this product. Grams and millilitres are never mixed. */
  perHundredUnit: measureUnitSchema,
  nutrition: z.array(nutritionRowSchema),
  ingredients: z.object({ isVerified: z.boolean(), items: z.array(z.string()) }),
  allergens: declarationSchema,
});

export const productDetailSchema = productSummarySchema.extend({
  summary: z.string().nullable(),
  facts: productFactsSchema,
  claims: z.array(z.object({ kind: z.enum(CLAIM_KINDS), code: z.string() })),
  evidence: z.object({
    revisionNo: z.int().min(1),
    verifiedOn: calendarDateSchema.nullable(),
    kinds: z.array(z.enum(EVIDENCE_KINDS)),
  }),
  options: z.array(
    z.object({
      variantId: idSchema,
      slug: z.string(),
      option: z.string(),
      pack: packSchema,
      isCurrent: z.boolean(),
    }),
  ),
});
export type ProductDetail = z.infer<typeof productDetailSchema>;

export const productFilterSchema = z.object({
  category: listQuery(categoryCodeSchema),
  brand: listQuery(z.string().max(100)),
  storage: listQuery(storageClassSchema),
  diet: listQuery(dietCodeSchema),
  excludeAllergen: listQuery(allergenSchema),
  minProtein: z.coerce.number().min(0).max(200).optional(),
  maxPriceMinor: z.coerce.number().int().min(1).optional(),
  available: flagQuery,
  zoneId: idSchema.optional(),
  sort: z.enum(SEARCH_SORTS).default('relevance'),
  ...pageQuery,
});
export type ProductFilter = z.infer<typeof productFilterSchema>;

export const offerQuerySchema = z.object({
  zoneId: idSchema.optional(),
  quantity: z.coerce.number().int().min(1).max(999).default(1),
});

export const offerSchema = z.object({
  offerId: idSchema,
  supplier: namedReferenceSchema,
  price: moneySchema,
  minQuantity: z.int(),
  maxQuantity: z.int().nullable(),
  /** Exact stock stays private to the supplier. */
  stock: z.enum(STOCK_LEVELS),
  stockConfirmedAt: timestampSchema,
  isEligible: z.boolean(),
  reasons: z.array(z.enum(INELIGIBILITY_CODES)),
  delivery: z
    .object({
      fee: moneySchema,
      freeOver: moneySchema.nullable(),
      minimumOrder: moneySchema.nullable(),
      window: deliveryWindowSchema,
    })
    .nullable(),
  /** Items plus delivery for the requested quantity. Null until an area is chosen. */
  deliveredCost: moneySchema.nullable(),
  ranking: z
    .object({
      rank: z.int().min(1),
      score: z.number(),
      components: z.object({ cost: z.number(), speed: z.number(), reliability: z.number() }),
      strengths: z.array(z.enum(RANKING_STRENGTHS)),
    })
    .nullable(),
});
export type Offer = z.infer<typeof offerSchema>;

export const offerListSchema = z.object({
  variantId: idSchema,
  quantity: z.int(),
  zone: zoneSchema.nullable(),
  isProvisional: z.boolean(),
  rankingVersion: z.string(),
  recommendedOfferId: idSchema.nullable(),
  offers: z.array(offerSchema),
});
export type OfferList = z.infer<typeof offerListSchema>;

export const compareRequestSchema = z.strictObject({
  variantIds: z.array(idSchema).min(2).max(4),
  zoneId: idSchema.optional(),
});
export const comparisonSchema = z.object({
  items: z.array(z.object({ product: productSummarySchema, facts: productFactsSchema })),
  /** Null when grams and millilitres are both present, so "per 100" cannot be compared. */
  perHundredUnit: measureUnitSchema.nullable(),
  unavailableIds: z.array(idSchema),
});
export type Comparison = z.infer<typeof comparisonSchema>;
