import type {
  AllergenCode,
  AllergenDeclaration,
  CategoryCode,
  DietCode,
  MeasureUnit,
  Nutrient,
  NutritionBasis,
  StorageClass,
} from '@nutriva/domain';

/** What a fictional label says. The same shape is used for what the simulated reader makes of it. */
export interface LabelContent {
  readonly brandName: string;
  readonly productName: string;
  readonly productNameAr: string | null;
  readonly option: string;
  readonly optionAr: string;
  readonly categoryCode: CategoryCode;
  readonly gtin: string | null;
  readonly pack: { readonly quantity: number; readonly unit: MeasureUnit };
  readonly storage: StorageClass;
  readonly summary: string | null;
  readonly serving: { readonly size: number; readonly unit: MeasureUnit } | null;
  readonly servingsPerPack: number | null;
  readonly basis: NutritionBasis;
  readonly nutrition: Partial<Record<Nutrient, number | null>>;
  readonly ingredients: readonly string[];
  readonly allergens: ReadonlyArray<{
    readonly allergen: AllergenCode;
    readonly declaration: AllergenDeclaration;
  }>;
  readonly diets: readonly DietCode[];
}

export interface SampleLabel {
  readonly id: string;
  /** What is printed, and so what a careful person should end up with. */
  readonly printed: LabelContent;
  /** Where the simulated reader gets it wrong or gives up. */
  readonly misread: Partial<LabelContent>;
  readonly confidence: Partial<Record<Nutrient, number>>;
}

const KEY_PREFIX = 'sample-label/';
export const sampleLabelKey = (id: string): string => `${KEY_PREFIX}${id}.svg`;
export const sampleLabelId = (storageKey: string): string | null =>
  storageKey.startsWith(KEY_PREFIX) ? storageKey.slice(KEY_PREFIX.length).replace(/\.svg$/, '') : null;
