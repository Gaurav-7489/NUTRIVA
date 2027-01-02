import { describe, expect, it } from 'vitest';
import {
  EMPTY_INTENT,
  intentChips,
  normaliseText,
  parseSearchQuery,
  refineIntent,
  type SearchIntent,
  searchTokens,
  withoutChip,
} from '../src/index.ts';

const intent = (query: string) => parseSearchQuery(query).intent;
const only = (fields: Partial<SearchIntent>): SearchIntent => ({ ...EMPTY_INTENT, ...fields });

describe('text folding', () => {
  it('treats Arabic spelling variants, marks and digits as the same text', () => {
    expect(normaliseText('أُلبانٌ')).toBe(normaliseText('البان'));
    expect(normaliseText('٣٠٫٥ درهم')).toBe('30.5 درهم');
    expect(normaliseText('۲۰')).toBe('20');
  });

  it('folds case, accents and punctuation but keeps decimals', () => {
    expect(normaliseText('  Crème—Brûlée, 12.5% ')).toBe('creme brulee 12.5');
    expect(normaliseText('1,250')).toBe('1250');
  });

  it('folds plurals and the Arabic article the same way on both sides', () => {
    expect(searchTokens('Oat Bars')).toEqual(searchTokens('oats bar'));
    expect(searchTokens('الدجاج المجمد')).toEqual(searchTokens('دجاج مجمد'));
    expect(searchTokens('hummus 20g')).toEqual(['hummus', '20', 'g']);
  });
});

describe('English queries (SRCH-01)', () => {
  it.each<[string, Partial<SearchIntent>]>([
    ['protein bars under 30 aed', { terms: ['bar'], maxPriceMinor: 3_000 }],
    ['high protein snacks', { categories: ['snacks'], sort: 'protein_desc' }],
    ['show me vegan breakfast', { categories: ['breakfast'], diets: ['vegan'] }],
    ['chicken with at least 25g of protein', { terms: ['chicken'], minProteinPerServing: 25 }],
    ['20g+ protein yoghurt', { terms: ['yoghurt'], minProteinPerServing: 20 }],
    [
      'drinks between 10 and 25 dirhams',
      { categories: ['beverages'], minPriceMinor: 1_000, maxPriceMinor: 2_500 },
    ],
    ['cheapest frozen seafood', { categories: ['seafood'], storage: ['frozen'], sort: 'price_asc' }],
    ['bars without nuts', { terms: ['bar'], excludeAllergens: ['tree_nut', 'peanut'] }],
    ['gluten free bakery', { categories: ['bakery'], excludeAllergens: ['gluten'] }],
    [
      'snacks with no milk or soy, in stock',
      { categories: ['snacks'], excludeAllergens: ['milk', 'soy'], availableOnly: true },
    ],
    ['meals without onion', { categories: ['ready-meals'], excludeIngredients: ['onion'] }],
    ['meat not frozen', { categories: ['meat-poultry'], storage: ['ambient', 'chilled'] }],
    ['best value oats', { terms: ['oat'], sort: 'value_asc' }],
    ['', {}],
  ])('%s', (query, expected) => {
    expect(intent(query)).toEqual(only(expected));
  });
});

describe('Arabic queries (SRCH-01)', () => {
  it.each<[string, Partial<SearchIntent>]>([
    ['ألواح بروتين أقل من ٣٠ درهم', { terms: searchTokens('ألواح'), maxPriceMinor: 3_000 }],
    ['وجبات خفيفة عالية البروتين', { categories: ['snacks'], sort: 'protein_desc' }],
    ['فطور نباتي صرف', { categories: ['breakfast'], diets: ['vegan'] }],
    [
      'وجبات جاهزة بدون حليب ومكسرات',
      { categories: ['ready-meals'], excludeAllergens: ['milk', 'tree_nut', 'peanut'] },
    ],
    ['مشروبات خالية من الجلوتين', { categories: ['beverages'], excludeAllergens: ['gluten'] }],
    ['دجاج 25 جرام بروتين', { terms: ['دجاج'], minProteinPerServing: 25 }],
    ['أرخص مأكولات بحرية مجمدة', { categories: ['seafood'], storage: ['frozen'], sort: 'price_asc' }],
    ['لحوم حلال', { categories: ['meat-poultry'], diets: ['halal'] }],
  ])('%s', (query, expected) => {
    expect(intent(query)).toEqual(only(expected));
  });
});

describe('limits of what a query can do', () => {
  it('recognises a comparison', () => {
    expect(parseSearchQuery('compare skyr and labneh')).toMatchObject({
      compare: true,
      intent: { terms: ['skyr', 'labneh'] },
    });
  });

  it('ignores health wording instead of inventing a health score', () => {
    expect(parseSearchQuery('healthiest low sugar bars')).toEqual({
      intent: only({ terms: ['bar'] }),
      compare: false,
      notices: ['HEALTH_NOT_SCORED'],
    });
  });

  it('drops medical words so they are never stored with the search', () => {
    const parsed = parseSearchQuery('snacks for diabetics with diabetes');
    expect(parsed.notices).toEqual(['NO_MEDICAL_ADVICE']);
    expect(parsed.intent).toEqual(only({ categories: ['snacks'] }));
  });

  it('admits a number it cannot place', () => {
    expect(parseSearchQuery('oats 500 g').notices).toEqual(['QUANTITY_NOT_UNDERSTOOD']);
    expect(parseSearchQuery('bars under 300 kcal').intent.maxPriceMinor).toBeNull();
  });

  it('survives hostile and oversized input', () => {
    const attack = `'; DROP TABLE users; -- ${'<script>'.repeat(200)}`;
    const parsed = intent(attack);
    expect(parsed.terms.length).toBeLessThanOrEqual(6);
    expect(Object.keys(parsed).sort()).toEqual(Object.keys(EMPTY_INTENT).sort());
  });
});

describe('follow-up messages', () => {
  it('keeps exclusions while replacing the subject', () => {
    const first = intent('chicken without nuts under 40 aed');
    const second = refineIntent(first, intent('salmon instead, under 60 aed'));
    expect(second).toMatchObject({ excludeAllergens: ['tree_nut', 'peanut'], maxPriceMinor: 6_000 });
    expect(second.terms).toContain('salmon');
    expect(second.terms).not.toContain('chicken');
  });

  it('adds a constraint without losing the subject', () => {
    expect(refineIntent(intent('vegan snacks'), intent('under 20 aed'))).toEqual(
      only({ categories: ['snacks'], diets: ['vegan'], maxPriceMinor: 2_000 }),
    );
  });

  it('round-trips through chips', () => {
    const full = intent('vegan snacks without soy under 20 aed in stock');
    const chips = intentChips(full);
    expect(chips).toHaveLength(5);
    expect(chips.reduce(withoutChip, full)).toEqual(EMPTY_INTENT);
  });
});
