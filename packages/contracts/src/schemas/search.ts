import { SEARCH_NOTICES, SEARCH_SORTS, type SearchIntent } from '@nutriva/domain';
import { z } from 'zod';
import { allergenSchema, productSummarySchema } from './catalogue.ts';
import { categoryCodeSchema, cursorSchema, dietCodeSchema, idSchema, storageClassSchema } from './common.ts';

const word = z.string().min(1).max(60);

/** The closed set of filters a search may use, whether a person, a parser or a model proposes them. */
export const searchIntentSchema = z.strictObject({
  terms: z.array(word).max(6),
  categories: z.array(categoryCodeSchema).max(11),
  diets: z.array(dietCodeSchema).max(3),
  excludeAllergens: z.array(allergenSchema).max(14),
  excludeIngredients: z.array(word).max(20),
  storage: z.array(storageClassSchema).max(3),
  minProteinPerServing: z.number().min(0).max(200).nullable(),
  minPriceMinor: z.int().min(0).nullable(),
  maxPriceMinor: z.int().min(0).nullable(),
  availableOnly: z.boolean(),
  sort: z.enum(SEARCH_SORTS).nullable(),
}) satisfies z.ZodType<SearchIntent>;

const queryText = z.string().trim().max(200);
const searchOptions = {
  zoneId: idSchema.optional(),
  cursor: cursorSchema.optional(),
  limit: z.int().min(1).max(48).default(24),
};
export const searchRequestSchema = z.strictObject({ query: queryText, ...searchOptions });
/** Send a follow-up message, an edited set of filters, or only a cursor for the next page. */
export const refineRequestSchema = z.strictObject({
  contextId: idSchema,
  message: queryText.optional(),
  filters: searchIntentSchema.optional(),
  ...searchOptions,
});

export const MATCH_REASONS = [
  'NAME',
  'CATEGORY',
  'PROTEIN_PER_SERVING',
  'PRICE',
  'DIET_VERIFIED',
  'ALLERGEN_NOT_DECLARED',
  'INGREDIENT_NOT_LISTED',
  'STORAGE',
] as const;

export const searchResponseSchema = z.object({
  contextId: idSchema,
  intent: searchIntentSchema,
  chips: z.array(z.object({ field: z.string(), value: z.union([z.string(), z.number(), z.literal(true)]) })),
  notices: z.array(z.enum(SEARCH_NOTICES)),
  wantsComparison: z.boolean(),
  /** Words to avoid that match no known ingredient. Nothing can be confirmed, so nothing is shown. */
  unknownExclusions: z.array(z.string()),
  items: z.array(
    z.object({
      product: productSummarySchema,
      reasons: z.array(
        z.object({ code: z.enum(MATCH_REASONS), value: z.union([z.string(), z.number()]).nullable() }),
      ),
    }),
  ),
  total: z.int().min(0),
  nextCursor: cursorSchema.nullable(),
});
export type SearchResponse = z.infer<typeof searchResponseSchema>;
