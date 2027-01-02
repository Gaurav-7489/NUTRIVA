import { type MeasureUnit, type Nutrient, roundTo, slugify } from '@nutriva/domain';
import type { LabelContent } from '@nutriva/integrations/simulated';
import { idOf } from '../ids.ts';
import type { Words } from '../words.ts';
import type { Family, Recipe, VariantSeed } from './family.ts';
import { FRESH_FAMILIES } from './fresh.ts';
import { INGREDIENTS } from './ingredients.ts';
import { MEAL_FAMILIES } from './meals.ts';
import { PANTRY_FAMILIES } from './pantry.ts';
import { BRANDS } from './reference.ts';

export interface VariantFixture {
  /** Readable and stable, such as `greek-yoghurt:plain-170`. Orders and tests refer to it. */
  readonly key: string;
  readonly id: string;
  readonly slug: string;
  readonly family: Family;
  readonly recipe: Recipe;
  readonly option: Words;
  readonly basePrice: number;
  /** Exactly what the fictional label prints. */
  readonly label: LabelContent;
}

/** Barcodes starting with 2 are reserved for use inside a shop, so none can belong to a real product. */
export function fictionalGtin(sequence: number): string {
  const digits = `20${String(sequence).padStart(10, '0')}`;
  const sum = [...digits].reduce(
    (total, digit, index) => total + Number(digit) * (index % 2 === 0 ? 1 : 3),
    0,
  );
  return `${digits}${(10 - (sum % 10)) % 10}`;
}

export function nutritionOf(recipe: Recipe): Record<Nutrient, number | null> {
  const [protein, energy, fat, saturated_fat, carbohydrate, sugars, fibre, salt] = recipe.nutrition;
  return { protein, energy, fat, saturated_fat, carbohydrate, sugars, fibre, salt };
}

/** Works out the printed label of one pack. Nothing about it is written down twice. */
export function printLabel(family: Family, variant: VariantSeed, recipe: Recipe, gtin: string): LabelContent {
  const unit: MeasureUnit = family.unit ?? 'g';
  const option = variant.option ?? ['', ''];
  const nutritionUnit = family.nutritionUnit ?? unit;
  return {
    brandName: BRANDS[family.brand][0],
    productName: family.name[0],
    productNameAr: family.name[1],
    option: option[0],
    optionAr: option[1],
    categoryCode: family.category,
    gtin,
    pack: { quantity: variant.pack, unit },
    storage: family.storage,
    summary: family.summary[0],
    serving: family.serving === null ? null : { size: family.serving, unit },
    servingsPerPack: family.serving === null ? null : roundTo(variant.pack / family.serving, 2),
    basis: recipe.per === 'serving' ? 'per_serving' : nutritionUnit === 'g' ? 'per_100g' : 'per_100ml',
    nutrition: nutritionOf(recipe),
    ingredients: recipe.ingredients.map((entry) =>
      typeof entry === 'string' ? INGREDIENTS[entry][0] : entry.printed,
    ),
    allergens: [
      ...(recipe.contains ?? []).map((allergen) => ({ allergen, declaration: 'contains' as const })),
      ...(recipe.mayContain ?? []).map((allergen) => ({ allergen, declaration: 'may_contain' as const })),
      ...(recipe.unclear ?? []).map((allergen) => ({ allergen, declaration: 'unknown' as const })),
    ],
    diets: recipe.diets ?? [],
  };
}

export const variantKey = (family: Pick<Family, 'key'>, variant: VariantSeed): string =>
  `${family.key}:${[slugify(variant.option?.[0] ?? ''), variant.pack].filter(Boolean).join('-')}`;

export function buildVariant(family: Family, variant: VariantSeed, sequence: number): VariantFixture {
  const key = variantKey(family, variant);
  const recipe: Recipe = { ...family.recipe, ...variant.recipe };
  const label = printLabel(family, variant, recipe, fictionalGtin(sequence));
  const { quantity, unit } = label.pack;
  return {
    key,
    id: idOf.variant(key),
    slug: slugify([label.brandName, label.productName, label.option, `${quantity}${unit}`].join(' ')),
    family,
    recipe,
    option: variant.option ?? ['', ''],
    basePrice: variant.price,
    label,
  };
}

/** Everything that shoppers can find, or could find before it was suspended. */
export const LIVE_VARIANTS: readonly VariantFixture[] = [
  ...FRESH_FAMILIES,
  ...PANTRY_FAMILIES,
  ...MEAL_FAMILIES,
]
  .flatMap((family) => family.variants.map((variant) => ({ family, variant })))
  .map(({ family, variant }, index) => buildVariant(family, variant, index + 1));

const byKey = new Map(LIVE_VARIANTS.map((variant) => [variant.key, variant]));

export function liveVariant(key: string): VariantFixture {
  const variant = byKey.get(key);
  if (!variant) throw new Error(`There is no fixture variant called ${key}`);
  return variant;
}
