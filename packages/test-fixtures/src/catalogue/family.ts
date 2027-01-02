import type { AllergenCode, CategoryCode, DietCode, MeasureUnit, StorageClass } from '@nutriva/domain';
import type { SupplierKey } from '../suppliers.ts';
import type { Words } from '../words.ts';
import type { IngredientKey } from './ingredients.ts';
import type { BrandKey } from './reference.ts';

/** In label order. `null` means that the label does not state the nutrient. */
export type NutritionRow = readonly [
  protein: number | null,
  energy: number | null,
  fat: number | null,
  saturatedFat: number | null,
  carbohydrate: number | null,
  sugars: number | null,
  fibre: number | null,
  salt: number | null,
];

/** What the back of the pack says. */
export interface Recipe {
  /** `100` is per 100 g or 100 ml. `serving` is per serving. */
  readonly per: 100 | 'serving';
  readonly nutrition: NutritionRow;
  /** Keys of the controlled list. `{ printed }` is label text that matches nothing in it. */
  readonly ingredients: ReadonlyArray<IngredientKey | { readonly printed: string }>;
  readonly contains?: readonly AllergenCode[];
  readonly mayContain?: readonly AllergenCode[];
  /** Mentioned on the pack in a way that leaves open whether it is in the food. */
  readonly unclear?: readonly AllergenCode[];
  readonly diets?: readonly DietCode[];
}

export interface VariantSeed {
  readonly option?: Words;
  readonly pack: number;
  /** AED. Every seller's price is worked out from it. */
  readonly price: number;
  /** Whatever this variant's label says differently from the rest of its family. */
  readonly recipe?: Partial<Recipe>;
}

export interface Family {
  readonly key: string;
  readonly brand: BrandKey;
  readonly category: CategoryCode;
  readonly name: Words;
  readonly summary: Words;
  readonly storage: StorageClass;
  readonly unit?: MeasureUnit;
  /** In the unit of the pack. `null` when the label states no serving. */
  readonly serving: number | null;
  /** Only when the label measures nutrition in the other unit, which cannot be converted. */
  readonly nutritionUnit?: MeasureUnit;
  readonly recipe: Recipe;
  /** Who sells it. The first one supplied the label facts. */
  readonly sellers: readonly [SupplierKey, ...SupplierKey[]];
  readonly variants: readonly VariantSeed[];
}
