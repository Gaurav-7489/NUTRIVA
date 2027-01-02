import { MINOR_PER_MAJOR } from './money.ts';
import { searchTokens } from './text.ts';
import {
  type AllergenCode,
  type CategoryCode,
  type DietCode,
  STORAGE_CLASSES,
  type StorageClass,
} from './vocabulary.ts';

export const SEARCH_SORTS = ['relevance', 'price_asc', 'price_desc', 'protein_desc', 'value_asc'] as const;
export type SearchSort = (typeof SEARCH_SORTS)[number];

/** A closed set of typed filters. Free text can only ever become values of these fields. */
export interface SearchIntent {
  readonly terms: readonly string[];
  readonly categories: readonly CategoryCode[];
  readonly diets: readonly DietCode[];
  readonly excludeAllergens: readonly AllergenCode[];
  /** Words, not codes. The catalogue resolves them and fails closed on any it does not know. */
  readonly excludeIngredients: readonly string[];
  readonly storage: readonly StorageClass[];
  readonly minProteinPerServing: number | null;
  readonly minPriceMinor: number | null;
  readonly maxPriceMinor: number | null;
  readonly availableOnly: boolean;
  readonly sort: SearchSort | null;
}

export const SEARCH_NOTICES = [
  /** Words such as "healthy" or "low sugar" were ignored: food is never scored by health. */
  'HEALTH_NOT_SCORED',
  /** A medical condition was mentioned. It is ignored, never stored, and no advice is given. */
  'NO_MEDICAL_ADVICE',
  /** A number could not be tied to a price or to protein. */
  'QUANTITY_NOT_UNDERSTOOD',
] as const;
export type SearchNotice = (typeof SEARCH_NOTICES)[number];

export interface ParsedQuery {
  readonly intent: SearchIntent;
  readonly compare: boolean;
  readonly notices: readonly SearchNotice[];
}

export const EMPTY_INTENT: SearchIntent = {
  terms: [],
  categories: [],
  diets: [],
  excludeAllergens: [],
  excludeIngredients: [],
  storage: [],
  minProteinPerServing: null,
  minPriceMinor: null,
  maxPriceMinor: null,
  availableOnly: false,
  sort: null,
};

type Patch = Partial<SearchIntent> & { readonly compare?: true; readonly notices?: readonly SearchNotice[] };
type PhraseTable<Value> = ReadonlyMap<string, Value>;

function phraseTable<Value>(entries: ReadonlyArray<readonly [Value, ...string[]]>): PhraseTable<Value> {
  return new Map(
    entries.flatMap(([value, ...phrases]) =>
      phrases.map((phrase) => [searchTokens(phrase).join(' '), value] as const),
    ),
  );
}

const ALLERGENS = phraseTable<readonly AllergenCode[]>([
  [['milk'], 'milk', 'dairy', 'lactose', 'whey', 'casein', 'حليب', 'ألبان', 'لبن', 'لاكتوز'],
  [['egg'], 'egg', 'بيض'],
  [['gluten'], 'gluten', 'wheat', 'جلوتين', 'غلوتين', 'قمح'],
  [['soy'], 'soy', 'soya', 'صويا'],
  [['peanut'], 'peanut', 'فول سوداني'],
  [
    ['tree_nut'],
    'tree nut',
    'almond',
    'cashew',
    'hazelnut',
    'walnut',
    'pistachio',
    'pecan',
    'لوز',
    'كاجو',
    'بندق',
    'فستق',
  ],
  [['tree_nut', 'peanut'], 'nut', 'مكسرات'],
  [['sesame'], 'sesame', 'tahini', 'سمسم', 'طحينة'],
  [['fish'], 'fish', 'سمك', 'أسماك'],
  [['crustacean', 'mollusc'], 'shellfish', 'محار', 'قشريات'],
  [['crustacean'], 'shrimp', 'prawn', 'روبيان', 'جمبري'],
  [['mustard'], 'mustard', 'خردل'],
  [['celery'], 'celery', 'كرفس'],
  [['lupin'], 'lupin', 'ترمس'],
  [['sulphite'], 'sulphite', 'sulfite', 'كبريتيت'],
]);

const STORAGE = phraseTable<StorageClass>([
  ['frozen', 'frozen', 'مجمد', 'مجمدة'],
  ['chilled', 'chilled', 'refrigerated', 'مبرد', 'مبردة'],
  [
    'ambient',
    'ambient',
    'shelf stable',
    'pantry',
    'no refrigeration',
    'لا يحتاج تبريد',
    'لا يحتاج إلى تبريد',
  ],
]);

const PHRASES = phraseTable<Patch>([
  [{ categories: ['meat-poultry'] }, 'meat', 'poultry', 'meat and poultry', 'لحوم', 'دواجن', 'لحوم ودواجن'],
  [{ categories: ['seafood'] }, 'seafood', 'fish', 'fish and seafood', 'مأكولات بحرية', 'أسماك', 'سمك'],
  [{ categories: ['dairy'] }, 'dairy', 'ألبان', 'منتجات الألبان'],
  [{ categories: ['plant-protein'] }, 'plant protein', 'بروتين نباتي'],
  [{ categories: ['beverages'] }, 'beverage', 'drink', 'مشروب', 'مشروبات'],
  [{ categories: ['snacks'] }, 'snack', 'سناك', 'وجبات خفيفة', 'وجبة خفيفة'],
  [{ categories: ['bakery'] }, 'bakery', 'baked goods', 'مخبوزات'],
  [{ categories: ['breakfast'] }, 'breakfast', 'فطور', 'إفطار'],
  [{ categories: ['ready-meals'] }, 'ready meal', 'meal', 'وجبات جاهزة', 'وجبة جاهزة', 'وجبات'],
  [{ categories: ['ingredients'] }, 'ingredient', 'baking mix', 'مكونات'],
  [{ categories: ['supplements'] }, 'supplement', 'مكملات', 'مكملات غذائية'],
  [{ diets: ['vegan'] }, 'vegan', 'plant based', 'فيجن', 'نباتي صرف'],
  [{ diets: ['vegetarian'] }, 'vegetarian', 'veggie', 'نباتي', 'نباتية'],
  [{ diets: ['halal'] }, 'halal', 'حلال'],
  [
    { sort: 'price_asc' },
    'cheapest',
    'cheap',
    'lowest price',
    'low price',
    'affordable',
    'budget',
    'أرخص',
    'رخيص',
    'أقل سعر',
  ],
  [{ sort: 'value_asc' }, 'best value', 'value for money', 'protein per dirham', 'أفضل قيمة'],
  [
    { sort: 'protein_desc' },
    'high protein',
    'highest protein',
    'most protein',
    'protein rich',
    'عالي البروتين',
    'عالية البروتين',
    'غني بالبروتين',
  ],
  [{ availableOnly: true }, 'in stock', 'available', 'available now', 'متوفر', 'متاح'],
  [{ compare: true }, 'compare', 'comparison', 'versus', 'vs', 'قارن', 'مقارنة'],
  [
    { notices: ['HEALTH_NOT_SCORED'] },
    'healthy',
    'healthier',
    'healthiest',
    'clean eating',
    'weight loss',
    'lose weight',
    'slimming',
    'fat burning',
    'low sugar',
    'low fat',
    'low carb',
    'low calorie',
    'صحي',
    'صحية',
    'تخسيس',
    'رجيم',
    'قليل السكر',
    'قليل الدسم',
  ],
  [
    { notices: ['NO_MEDICAL_ADVICE'] },
    'diabetic',
    'diabetes',
    'kidney',
    'cholesterol',
    'blood pressure',
    'pregnant',
    'pregnancy',
    'disease',
    'cure',
    'treatment',
    'سكري',
    'مرض',
    'كوليسترول',
    'ضغط الدم',
    'حامل',
    'علاج',
  ],
  // Filler. "Protein" is here because everything in the catalogue is about protein.
  [
    {},
    'a',
    'an',
    'the',
    'and',
    'or',
    'with',
    'for',
    'of',
    'to',
    'in',
    'on',
    'my',
    'me',
    'i',
    'some',
    'any',
    'please',
    'show',
    'show me',
    'find',
    'find me',
    'i want',
    'i need',
    'want',
    'need',
    'looking for',
    'give me',
    'get',
    'food',
    'product',
    'option',
    'something',
    'good',
    'best',
    'great',
    'nice',
    'tasty',
    'quick',
    'easy',
    'expensive',
    'too',
    'very',
    'that',
    'is',
    'are',
    'protein',
    'price',
    'delivery',
    'per serving',
    'each',
    'between',
    'instead',
    'only',
    'also',
    'و',
    'أو',
    'مع',
    'في',
    'من',
    'على',
    'إلى',
    'أريد',
    'اريد',
    'ابحث عن',
    'أبحث عن',
    'اعطني',
    'منتجات',
    'منتج',
    'طعام',
    'أكل',
    'شيء',
    'لذيذ',
    'سريع',
    'سهل',
    'بروتين',
    'سعر',
    'لكل حصة',
  ],
]);

const NEGATIONS = phraseTable<true>([
  [
    true,
    'without',
    'no',
    'non',
    'not',
    'exclude',
    'excluding',
    'avoid',
    'avoiding',
    'free from',
    'free of',
    'allergic to',
    'allergy to',
    'intolerant to',
    'بدون',
    'بلا',
    'من غير',
    'غير',
    'خالي من',
    'خالية من',
    'حساسية من',
  ],
]);
const AFTER_EXCLUDED = phraseTable<true>([[true, 'free', 'allergy', 'intolerance']]);
const LIST_JOINERS = phraseTable<true>([[true, 'and', 'or', 'nor', 'any', 'added', 'و', 'أو', 'مضاف']]);

type Bound = 'min' | 'max';
const BOUNDS = phraseTable<Bound>([
  [
    'max',
    '<',
    'under',
    'below',
    'less than',
    'up to',
    'max',
    'maximum',
    'at most',
    'cheaper than',
    'no more than',
  ],
  ['max', 'أقل من', 'تحت', 'حتى', 'بحد أقصى', 'أرخص من', 'لا يتجاوز'],
  [
    'min',
    '>',
    'over',
    'above',
    'more than',
    'at least',
    'min',
    'minimum',
    'أكثر من',
    'فوق',
    'على الأقل',
    'بحد أدنى',
  ],
]);
const TRAILING_BOUNDS = phraseTable<Bound>([
  ['max', 'or less', 'or under', 'max', 'أو أقل', 'فأقل'],
  ['min', 'or more', 'or over', 'plus', 'min', 'أو أكثر', 'فأكثر'],
]);
type Unit = 'money' | 'grams' | 'other';
const UNITS = phraseTable<Unit>([
  ['money', 'aed', 'dh', 'dhs', 'dirham', 'درهم', 'دراهم'],
  ['grams', 'g', 'gm', 'gram', 'جرام', 'غرام', 'جم', 'غ'],
  ['other', 'kg', 'ml', 'l', 'litre', 'kcal', 'calorie', 'كجم', 'كيلو', 'مل', 'لتر', 'سعرة'],
]);
const PROTEIN = phraseTable<true>([[true, 'protein', 'of protein', 'بروتين', 'من بروتين']]);
const RANGE_JOINERS = phraseTable<true>([[true, 'to', 'and', 'إلى', 'و']]);

const LONGEST_PHRASE = 4;
const MAX_TOKENS = 40;
const MAX_TERMS = 6;
const MAX_PRICE = 100_000;
const MAX_PROTEIN = 200;

interface Match<Value> {
  readonly value: Value;
  readonly length: number;
}

/** Longest phrase first. Arabic writes "and" attached to the next word, so that form is tried too. */
function lookup<Value>(
  table: PhraseTable<Value>,
  tokens: readonly string[],
  start: number,
): Match<Value> | null {
  for (let length = Math.min(LONGEST_PHRASE, tokens.length - start); length > 0; length -= 1) {
    const phrase = tokens.slice(start, start + length).join(' ');
    const value = table.get(phrase) ?? (/^و\p{L}{3}/u.test(phrase) ? table.get(phrase.slice(1)) : undefined);
    if (value !== undefined) return { value, length };
  }
  return null;
}

const numberAt = (tokens: readonly string[], index: number): number | null => {
  const token = tokens[index];
  return token !== undefined && /^\d+(?:\.\d+)?$/.test(token) ? Number(token) : null;
};

/** "under 30 aed", "at least 20 g of protein", "20 to 40 dirhams", "30 درهم أو أقل". */
function readQuantity(tokens: readonly string[], start: number): Match<Patch> | null {
  let cursor = start;
  const leading = lookup(BOUNDS, tokens, cursor);
  if (leading) cursor += leading.length;
  const first = numberAt(tokens, cursor);
  if (first === null) return null;
  cursor += 1;

  let second: number | null = null;
  const joiner = lookup(RANGE_JOINERS, tokens, cursor);
  if (!leading && joiner) {
    second = numberAt(tokens, cursor + joiner.length);
    if (second !== null) cursor += joiner.length + 1;
  }

  const unit = lookup(UNITS, tokens, cursor);
  if (unit) cursor += unit.length;
  const protein = lookup(PROTEIN, tokens, cursor);
  if (protein) cursor += protein.length;
  const trailing = leading ? null : lookup(TRAILING_BOUNDS, tokens, cursor);
  if (trailing) cursor += trailing.length;
  const bound = leading?.value ?? trailing?.value ?? null;
  const length = cursor - start;

  const mentionsProtein =
    protein !== null || (unit?.value === 'grams' && tokens.some((token) => PROTEIN.has(token)));
  if (mentionsProtein && unit?.value !== 'money' && unit?.value !== 'other') {
    if (bound === 'max' || first > MAX_PROTEIN)
      return { value: { notices: ['QUANTITY_NOT_UNDERSTOOD'] }, length };
    return { value: { minProteinPerServing: first }, length };
  }
  const isPrice = unit?.value === 'money' || (!unit && (bound !== null || second !== null));
  if (isPrice && first <= MAX_PRICE && (second ?? 0) <= MAX_PRICE) {
    const low = Math.round(first * MINOR_PER_MAJOR);
    if (second !== null) {
      const high = Math.round(second * MINOR_PER_MAJOR);
      return { value: { minPriceMinor: Math.min(low, high), maxPriceMinor: Math.max(low, high) }, length };
    }
    // "Protein bars 30 dirhams" means a budget, so an unqualified amount is a ceiling.
    return { value: bound === 'min' ? { minPriceMinor: low } : { maxPriceMinor: low }, length };
  }
  return unit || bound ? { value: { notices: ['QUANTITY_NOT_UNDERSTOOD'] }, length } : null;
}

/** "no nuts or milk", "gluten free", "without onion", "not frozen", "بدون حليب ومكسرات". */
function readExclusion(tokens: readonly string[], start: number): Match<Patch> | null {
  const named = lookup(ALLERGENS, tokens, start);
  const subjectLength = named?.length ?? 1;
  const suffix = lookup(AFTER_EXCLUDED, tokens, start + subjectLength);
  const startsNewPhrase = lookup(NEGATIONS, tokens, start + subjectLength) !== null;
  if (suffix && !startsNewPhrase && !PHRASES.has(tokens[start] ?? '')) {
    const length = subjectLength + suffix.length;
    if (named) return { value: { excludeAllergens: named.value }, length };
    return { value: { excludeIngredients: [tokens[start] as string] }, length };
  }
  if (named && suffix && !startsNewPhrase) {
    return { value: { excludeAllergens: named.value }, length: subjectLength + suffix.length };
  }

  const negation = lookup(NEGATIONS, tokens, start);
  if (!negation) return null;
  const allergens: AllergenCode[] = [];
  let cursor = start + negation.length;
  let end = cursor;
  while (cursor < tokens.length) {
    const allergen = lookup(ALLERGENS, tokens, cursor);
    if (allergen) {
      allergens.push(...allergen.value);
      cursor += allergen.length;
      end = cursor;
      continue;
    }
    const joiner = lookup(LIST_JOINERS, tokens, cursor);
    if (!joiner) break;
    cursor += joiner.length;
  }
  if (allergens.length > 0) return { value: { excludeAllergens: allergens }, length: end - start };

  const storage = lookup(STORAGE, tokens, cursor);
  if (storage) {
    const others = STORAGE_CLASSES.filter((entry) => entry !== storage.value);
    return { value: { storage: others }, length: cursor + storage.length - start };
  }
  const word = tokens[cursor];
  if (word === undefined || lookup(PHRASES, tokens, cursor) || numberAt(tokens, cursor) !== null) {
    return { value: {}, length: negation.length };
  }
  return { value: { excludeIngredients: [word] }, length: cursor + 1 - start };
}

const unique = <Value>(...lists: (readonly Value[])[]): Value[] => [...new Set(lists.flat())];

/** Deterministic English and Arabic parser. It needs no model, so search keeps working without one. */
export function parseSearchQuery(query: string): ParsedQuery {
  const tokens = searchTokens(query).slice(0, MAX_TOKENS);
  let intent = EMPTY_INTENT;
  let compare = false;
  let notices: readonly SearchNotice[] = [];

  let index = 0;
  while (index < tokens.length) {
    const storage = lookup(STORAGE, tokens, index);
    const match =
      readQuantity(tokens, index) ??
      (storage ? { value: { storage: [storage.value] } as Patch, length: storage.length } : null) ??
      readExclusion(tokens, index) ??
      lookup(PHRASES, tokens, index) ??
      ({ value: { terms: [tokens[index] as string] }, length: 1 } satisfies Match<Patch>);
    const { compare: wantsComparison, notices: added = [], ...patch } = match.value;
    compare ||= wantsComparison ?? false;
    notices = unique(notices, added);
    intent = {
      ...intent,
      ...patch,
      terms: unique(intent.terms, patch.terms ?? []).slice(0, MAX_TERMS),
      categories: unique(intent.categories, patch.categories ?? []),
      diets: unique(intent.diets, patch.diets ?? []),
      excludeAllergens: unique(intent.excludeAllergens, patch.excludeAllergens ?? []),
      excludeIngredients: unique(intent.excludeIngredients, patch.excludeIngredients ?? []),
      storage: unique(intent.storage, patch.storage ?? []),
    };
    index += match.length;
  }
  return { intent, compare, notices };
}

/**
 * Applies a follow-up message. What the person wants is replaced, what they want to avoid
 * accumulates: an exclusion disappears only when they remove it themselves.
 */
export function refineIntent(previous: SearchIntent, next: SearchIntent): SearchIntent {
  const replaced = <Value>(before: readonly Value[], after: readonly Value[]) =>
    after.length > 0 ? after : before;
  const changesSubject = next.terms.length > 0 || next.categories.length > 0;
  return {
    terms: changesSubject ? next.terms : previous.terms,
    categories: changesSubject ? next.categories : previous.categories,
    diets: unique(previous.diets, next.diets),
    excludeAllergens: unique(previous.excludeAllergens, next.excludeAllergens),
    excludeIngredients: unique(previous.excludeIngredients, next.excludeIngredients),
    storage: replaced(previous.storage, next.storage),
    minProteinPerServing: next.minProteinPerServing ?? previous.minProteinPerServing,
    minPriceMinor: next.minPriceMinor ?? previous.minPriceMinor,
    maxPriceMinor: next.maxPriceMinor ?? previous.maxPriceMinor,
    availableOnly: previous.availableOnly || next.availableOnly,
    sort: next.sort ?? previous.sort,
  };
}

const LIST_FIELDS = [
  'terms',
  'categories',
  'diets',
  'excludeAllergens',
  'excludeIngredients',
  'storage',
] as const;
const VALUE_FIELDS = [
  'minProteinPerServing',
  'minPriceMinor',
  'maxPriceMinor',
  'availableOnly',
  'sort',
] as const;
export type SearchField = (typeof LIST_FIELDS)[number] | (typeof VALUE_FIELDS)[number];

/** One removable filter. Screens turn it into words, so it carries no language. */
export interface SearchChip {
  readonly field: SearchField;
  readonly value: string | number | true;
}

export function intentChips(intent: SearchIntent): SearchChip[] {
  const lists = LIST_FIELDS.flatMap((field) => intent[field].map((value) => ({ field, value })));
  const values = VALUE_FIELDS.flatMap((field) => {
    const value = intent[field];
    return value === null || value === false ? [] : [{ field, value }];
  });
  return [...lists, ...values];
}

export function withoutChip(intent: SearchIntent, chip: SearchChip): SearchIntent {
  const list = LIST_FIELDS.find((field) => field === chip.field);
  if (list) return { ...intent, [list]: intent[list].filter((value) => value !== chip.value) };
  return { ...intent, [chip.field]: EMPTY_INTENT[chip.field] };
}
