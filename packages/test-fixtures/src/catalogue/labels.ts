import type { LabelContent, SampleLabel } from '@nutriva/integrations/simulated';
import type { Words } from '../words.ts';
import type { Family, Recipe, VariantSeed } from './family.ts';
import { fictionalGtin, liveVariant, printLabel } from './variants.ts';

/** A pack that is not in the shop yet. */
export type Pack = Omit<Family, 'key' | 'sellers' | 'variants'> & Pick<VariantSeed, 'pack' | 'option'>;

/** `code` becomes the barcode, so two suppliers holding the same pack hold the same barcode. */
export function labelOf({ pack, option, ...facts }: Pack, code: number): LabelContent {
  const family: Family = { ...facts, key: '', sellers: ['tidewell'], variants: [] };
  const variant: VariantSeed = { pack, price: 1, ...(option ? { option } : {}) };
  return printLabel(family, variant, facts.recipe, fictionalGtin(code));
}

/** A live pack with something different printed on the back. */
export function relabel(variantKey: string, change: Partial<Recipe>): LabelContent {
  const { family, option, basePrice, recipe, label } = liveVariant(variantKey);
  const variant: VariantSeed = { pack: label.pack.quantity, option, price: basePrice };
  return printLabel(family, variant, { ...recipe, ...change }, label.gtin ?? '');
}

/** A label people can pick in the demo instead of uploading a photo. */
export interface UploadableLabel extends SampleLabel {
  readonly title: Words;
  readonly description: Words;
}

const PISTACHIO_YOGHURT = relabelled(
  'greek-yoghurt:vanilla-170',
  ['Pistachio', 'فستق'],
  {
    nutrition: [9, 84, 1.9, 0.3, 7.6, 6.8, 0.4, 0.1],
    ingredients: ['skimmed-milk', 'pistachios', 'sugar', 'live-cultures'],
    contains: ['milk', 'tree_nut'],
  },
  601,
);
const CHILLI_EDAMAME = relabelled(
  'roasted-edamame:120',
  ['Chilli', 'فلفل حار'],
  { ingredients: ['soybeans', 'chilli', 'salt'] },
  602,
);
const SESAME_CHICKPEAS = relabelled(
  'roasted-chickpeas:sea-salt-150',
  ['Sesame & cumin', 'سمسم وكمون'],
  {
    nutrition: [20.4, 411, 12.1, 1.5, 46.2, 3.1, 16.2, 1.1],
    ingredients: ['chickpeas', 'sesame-seeds', 'sunflower-oil', 'cumin', 'salt'],
    contains: ['sesame'],
    mayContain: ['peanut', 'tree_nut'],
  },
  603,
);
const GARLIC_COTTAGE_CHEESE = relabelled(
  'cottage-cheese:chives-300',
  ['Garlic', 'ثوم'],
  { ingredients: ['skimmed-milk', 'garlic', 'live-cultures', 'salt'] },
  604,
);
const COFFEE_SHAKE = relabelled(
  'protein-shake:chocolate-330',
  ['Coffee', 'قهوة'],
  { ingredients: ['skimmed-milk', 'milk-protein', 'coffee', 'sugar'] },
  605,
);
const VANILLA_WHEY = labelOf(
  {
    brand: 'lumen-vale',
    category: 'supplements',
    name: ['Whey protein powder', 'مسحوق بروتين مصل اللبن'],
    summary: ['Vanilla flavour, with a scoop.', 'بنكهة الفانيليا مع مغرفة.'],
    storage: 'ambient',
    serving: 30,
    pack: 900,
    option: ['Vanilla', 'فانيليا'],
    recipe: {
      per: 100,
      nutrition: [76, 388, 5.1, 2.9, 8.6, 5.2, 0.8, 0.5],
      ingredients: ['whey-protein', 'vanilla', 'salt'],
      contains: ['milk'],
      mayContain: ['soy'],
      diets: ['vegetarian'],
    },
  },
  606,
);

const SURE = { protein: 0.98, energy: 0.97, fat: 0.96, carbohydrate: 0.96, sugars: 0.94, salt: 0.95 };

/** One label for each thing that can happen when a machine reads a label. */
export const UPLOADABLE_LABELS: readonly UploadableLabel[] = [
  {
    id: 'pistachio-yoghurt',
    title: ['Greek-style yoghurt, pistachio', 'زبادي يوناني بالفستق'],
    description: ['Sharp photo. Everything is read correctly.', 'صورة واضحة. كل القيم تُقرأ بشكل صحيح.'],
    printed: PISTACHIO_YOGHURT,
    misread: {},
    confidence: SURE,
  },
  {
    id: 'chilli-edamame',
    title: ['Dry-roasted edamame, chilli', 'إدامامي محمص بالفلفل الحار'],
    description: [
      'The reader loses a digit: 4 g of protein instead of 40 g. The energy check notices.',
      'يفقد القارئ رقمًا: 4 غ بروتين بدلًا من 40 غ. فحص الطاقة يلاحظ ذلك.',
    ],
    printed: CHILLI_EDAMAME,
    misread: { nutrition: { protein: 4 } },
    confidence: { ...SURE, protein: 0.58 },
  },
  {
    id: 'sesame-chickpeas',
    title: ['Roasted chickpeas, sesame & cumin', 'حمص محمص بالسمسم والكمون'],
    description: [
      'The reader overlooks the allergen line. The ingredients still mention sesame.',
      'يتجاهل القارئ سطر مسببات الحساسية، لكن المكونات تذكر السمسم.',
    ],
    printed: SESAME_CHICKPEAS,
    misread: { allergens: [] },
    confidence: { ...SURE, sugars: 0.74 },
  },
  {
    id: 'garlic-cottage-cheese',
    title: ['Cottage cheese, garlic', 'جبنة قريش بالثوم'],
    description: [
      'Glare hides the protein value from the reader. It stays empty until a person types it in.',
      'الانعكاس يخفي قيمة البروتين عن القارئ. تبقى فارغة حتى يكتبها شخص.',
    ],
    printed: GARLIC_COTTAGE_CHEESE,
    misread: { nutrition: { protein: null } },
    confidence: { energy: 0.91, fat: 0.88, carbohydrate: 0.86, sugars: 0.82, salt: 0.9 },
  },
  {
    id: 'coffee-shake',
    title: ['Milk protein shake, coffee', 'مخفوق بروتين الحليب بالقهوة'],
    description: [
      'Too blurred to read at all. The supplier types the facts in by hand.',
      'صورة غير واضحة ولا يمكن قراءتها. يكتب المورّد القيم بنفسه.',
    ],
    printed: COFFEE_SHAKE,
    // Nothing usable comes back, so the reading as a whole fails.
    misread: { brandName: '', productName: '' },
    confidence: {},
  },
  {
    id: 'vanilla-whey',
    title: ['Whey protein powder, vanilla', 'مسحوق بروتين مصل اللبن بالفانيليا'],
    description: [
      'A supplement. It can be submitted, but never approved without a product registration.',
      'مكمّل غذائي. يمكن إرساله، لكن لا يُعتمد دون تسجيل المنتج.',
    ],
    printed: VANILLA_WHEY,
    misread: {},
    confidence: SURE,
  },
];

/** A new option of a live family, with its own barcode. */
function relabelled(variantKey: string, option: Words, change: Partial<Recipe>, code: number): LabelContent {
  return {
    ...relabel(variantKey, change),
    option: option[0],
    optionAr: option[1],
    gtin: fictionalGtin(code),
  };
}
