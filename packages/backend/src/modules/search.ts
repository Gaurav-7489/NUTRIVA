import type { coreEndpoints, MATCH_REASONS, ProductSummary, SearchResponse } from '@nutriva/contracts';
import { catalogue, operations, pageOfList } from '@nutriva/db';
import {
  intentChips,
  parseSearchQuery,
  refineIntent,
  type SearchIntent,
  type SearchNotice,
  searchTokens,
} from '@nutriva/domain';
import type { Context, HandlersOf } from '../context.ts';
import { findOptionalZone } from '../present.ts';
import { found, Problem } from '../problem.ts';
import { findProducts } from './catalogue.ts';

const CONTEXT_LIFETIME_MS = 2 * 60 * 60 * 1000;

interface SearchPage {
  readonly zoneId?: string | undefined;
  readonly cursor?: string | undefined;
  readonly limit: number;
}

/** Words to avoid become ingredient codes. A word nobody knows cannot be ruled out of anything. */
async function resolveIngredients(context: Context, words: readonly string[]) {
  const codes: string[] = [];
  const unknown: string[] = [];
  if (words.length === 0) return { codes, unknown };
  const known = (await catalogue.listIngredients(context.db)).map((ingredient) => ({
    code: ingredient.code,
    words: searchTokens(`${ingredient.nameEn} ${ingredient.nameAr}`),
  }));
  for (const word of words) {
    const matches = known.filter((ingredient) => ingredient.words.includes(word));
    if (matches.length === 0) unknown.push(word);
    codes.push(...matches.map((ingredient) => ingredient.code));
  }
  return { codes, unknown };
}

type Reason = { code: (typeof MATCH_REASONS)[number]; value: string | number | null };

/** Why a product is in the results, taken from its record and never from the search itself. */
function explain(intent: SearchIntent, product: ProductSummary): Reason[] {
  const reasons: Reason[] = [];
  const add = (code: Reason['code'], value: Reason['value']) => reasons.push({ code, value });
  for (const term of intent.terms) add('NAME', term);
  if (intent.categories.length > 0) add('CATEGORY', product.category.name);
  if (intent.minProteinPerServing !== null) add('PROTEIN_PER_SERVING', product.proteinPerServing.value);
  if (intent.maxPriceMinor !== null || intent.minPriceMinor !== null) {
    add('PRICE', product.recommended?.price.amountMinor ?? null);
  }
  for (const diet of intent.diets) add('DIET_VERIFIED', diet);
  for (const allergen of intent.excludeAllergens) add('ALLERGEN_NOT_DECLARED', allergen);
  for (const word of intent.excludeIngredients) add('INGREDIENT_NOT_LISTED', word);
  if (intent.storage.length > 0) add('STORAGE', product.storage);
  return reasons;
}

/**
 * Demand is counted from plain words only. Anything that could be a name, a number or a health
 * condition is dropped, because a search box receives whatever a person types.
 */
const countableTerms = (intent: SearchIntent, notices: readonly SearchNotice[]): string[] =>
  notices.includes('NO_MEDICAL_ADVICE') ? [] : intent.terms.filter((term) => /^\p{L}{2,30}$/u.test(term));

async function run(
  context: Context,
  search: {
    contextId: string;
    intent: SearchIntent;
    notices: readonly SearchNotice[];
    wantsComparison: boolean;
    page: SearchPage;
  },
): Promise<SearchResponse> {
  const { contextId, intent, notices, wantsComparison, page } = search;
  const { db, now, locale } = context;
  const zone = await findOptionalZone(context, page.zoneId);
  const ingredients = await resolveIngredients(context, intent.excludeIngredients);
  const results =
    ingredients.unknown.length > 0
      ? []
      : await findProducts(context, {
          ...intent,
          matches: intent.terms.length > 0 ? await catalogue.matchWords(db, intent.terms) : null,
          brands: [],
          excludeIngredients: ingredients.codes,
          sort: intent.sort ?? 'relevance',
          zoneId: zone?.id ?? null,
        });
  const { items, total, nextCursor } = pageOfList(results, page);

  const expiresAt = new Date(now.getTime() + CONTEXT_LIFETIME_MS);
  await operations.saveSearchContext(db, { id: contextId, intent, createdAt: now, expiresAt });
  if (!page.cursor) {
    await operations.recordSearch(db, {
      occurredAt: now,
      locale,
      terms: countableTerms(intent, notices),
      categories: [...intent.categories],
      zoneId: zone?.id ?? null,
      resultCount: total,
    });
  }
  return {
    contextId,
    intent: {
      ...intent,
      terms: [...intent.terms],
      categories: [...intent.categories],
      diets: [...intent.diets],
      excludeAllergens: [...intent.excludeAllergens],
      excludeIngredients: [...intent.excludeIngredients],
      storage: [...intent.storage],
    },
    chips: intentChips(intent),
    notices: [...notices],
    wantsComparison,
    unknownExclusions: ingredients.unknown,
    items: items.map((product) => ({ product, reasons: explain(intent, product) })),
    total,
    nextCursor,
  };
}

export const searchHandlers: HandlersOf<Pick<typeof coreEndpoints, 'search' | 'refineSearch'>> = {
  search: (context, { body: { query, ...page } }) => {
    const { intent, notices, compare } = parseSearchQuery(query);
    return run(context, { contextId: context.newId(), intent, notices, wantsComparison: compare, page });
  },

  refineSearch: async (context, { body: { contextId, message, filters, ...page } }) => {
    if (message !== undefined && filters !== undefined) {
      throw new Problem('VALIDATION_FAILED', 'Send either a message or filters');
    }
    const saved = found(await operations.findSearchContext(context.db, contextId, context.now), 'Search');
    const previous = filters ?? (saved.intent as SearchIntent);
    if (message === undefined) {
      return run(context, { contextId, intent: previous, notices: [], wantsComparison: false, page });
    }
    const { intent, notices, compare } = parseSearchQuery(message);
    return run(context, {
      contextId,
      intent: refineIntent(previous, intent),
      notices,
      wantsComparison: compare,
      page,
    });
  },
};
