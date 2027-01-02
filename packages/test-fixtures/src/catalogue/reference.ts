import type { CategoryCode, Nutrient, StorageClass } from '@nutriva/domain';
import type { Words } from '../words.ts';

/** Invented brands. None of them refers to a company or a product that exists. */
export const BRANDS = {
  'tamber-ridge': ['Tamber Ridge', 'تامبر ريدج'],
  'tidal-larder': ['Tidal Larder', 'تايدل لاردر'],
  'harbour-nine': ['Harbour Nine', 'هاربر ناين'],
  'halden-yard': ['Halden Yard', 'هالدن يارد'],
  'mossbank-creamery': ['Mossbank Creamery', 'موسبانك كريمري'],
  'pulse-atelier': ['Pulse Atelier', 'بالس أتيليه'],
  'quiet-harvest': ['Quiet Harvest', 'كوايت هارفست'],
  'cedar-tide': ['Cedar Tide', 'سيدر تايد'],
  'fennel-flint': ['Fennel & Flint', 'فينل آند فلنت'],
  ironleaf: ['Ironleaf', 'آيرونليف'],
  'kiln-crumb': ['Kiln & Crumb', 'كيلن آند كرمب'],
  'barrow-husk': ['Barrow & Husk', 'بارو آند هَسك'],
  'saffron-slate': ['Saffron & Slate', 'سافرون آند سليت'],
  'copper-ladle': ['Copper Ladle', 'كوبر ليدل'],
  'dune-and-oak': ['Dune & Oak', 'ديون آند أوك'],
  'lumen-vale': ['Lumen & Vale', 'لومن آند فيل'],
} as const satisfies Record<string, Words>;
export type BrandKey = keyof typeof BRANDS;

export interface CategorySeed {
  readonly code: CategoryCode;
  readonly name: Words;
  readonly isPurchasable: boolean;
  readonly minProteinPerHundred: number;
  readonly storage: readonly StorageClass[];
  readonly registrationRequired: boolean;
}

/** ILLUSTRATIVE RULES. No threshold here has been approved by anybody or reflects a regulation. */
export const CATEGORIES: readonly CategorySeed[] = [
  category('meat-poultry', ['Meat & poultry', 'اللحوم والدواجن'], 15, ['chilled', 'frozen']),
  category('seafood', ['Seafood', 'المأكولات البحرية'], 12, ['ambient', 'chilled', 'frozen']),
  category('dairy', ['Dairy & eggs', 'الألبان والبيض'], 5, ['ambient', 'chilled']),
  category('plant-protein', ['Plant protein', 'البروتين النباتي'], 8, ['ambient', 'chilled', 'frozen']),
  category('beverages', ['Drinks', 'المشروبات'], 3, ['ambient', 'chilled']),
  category('snacks', ['Snacks', 'الوجبات الخفيفة'], 12, ['ambient']),
  category('bakery', ['Bakery & wraps', 'المخبوزات واللفائف'], 12, ['ambient', 'frozen']),
  category('breakfast', ['Breakfast', 'الفطور'], 7, ['ambient', 'chilled']),
  category('ready-meals', ['Ready meals', 'الوجبات الجاهزة'], 4, ['ambient', 'chilled', 'frozen']),
  category('ingredients', ['Ingredients & mixes', 'المكونات والخلطات'], 14, ['ambient']),
  {
    // Shoppers can see that the category exists. Nothing in it can be bought, and nothing can be
    // published without evidence of a product registration, which the demo does not pretend to have.
    ...category('supplements', ['Supplements', 'المكملات الغذائية'], 50, ['ambient']),
    isPurchasable: false,
    registrationRequired: true,
  },
];
export const REQUIRED_NUTRIENTS: readonly Nutrient[] = ['protein', 'energy'];

function category(
  code: CategoryCode,
  name: Words,
  minProteinPerHundred: number,
  storage: readonly StorageClass[],
): CategorySeed {
  return { code, name, minProteinPerHundred, storage, isPurchasable: true, registrationRequired: false };
}
