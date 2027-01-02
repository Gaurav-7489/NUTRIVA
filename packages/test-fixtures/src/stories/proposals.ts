import type { ReviewDetail } from '@nutriva/contracts';
import type { LabelContent, SampleLabel } from '@nutriva/integrations/simulated';
import type { Recipe } from '../catalogue/family.ts';
import { labelOf, type Pack, relabel } from '../catalogue/labels.ts';
import { liveVariant } from '../catalogue/variants.ts';
import type { SupplierKey } from '../suppliers.ts';

/** Live products that a reviewer took off sale later on. */
export const SUSPENSIONS: ReadonlyArray<{ variant: string; hoursAgo: number; reason: string }> = [
  {
    variant: 'beef-strips:harissa-50',
    hoursAgo: 50,
    reason: 'The harissa maker reported undeclared mustard. Off sale until the label is checked.',
  },
];

/** Live products that were first approved with another recipe. `PROPOSALS` holds the correction. */
export const EARLIER_RECIPES: Readonly<Record<string, Partial<Recipe>>> = {
  'granola:almond-honey-360': {
    nutrition: [16.2, 452, 18.9, 3, 49.8, 12.4, 8.1, 0.2],
    ingredients: ['oats', 'almonds', 'honey', 'sunflower-oil', 'salt'],
    contains: ['gluten', 'tree_nut'],
  },
};

type Outcome = Extract<
  ReviewDetail['status'],
  'in_review' | 'correction_required' | 'rejected' | 'approved' | 'published'
>;
export type ProposalStep =
  | { readonly hoursAgo: number; readonly do: 'send' }
  | {
      readonly hoursAgo: number;
      readonly do: Outcome;
      readonly note?: string;
      readonly fieldNotes?: Readonly<Record<string, string>>;
    };

/** A product on its way into the shop, from the first draft to wherever it is now. */
export interface ProposalSeed {
  readonly key: string;
  readonly supplier: SupplierKey;
  readonly label: LabelContent;
  /** The live variant this would change. */
  readonly corrects?: string;
  /** What the label reader made of the photo. Without it, somebody typed the label in. */
  readonly reading?: Pick<SampleLabel, 'misread' | 'confidence'>;
  /** What was typed wrongly at first. Sending it a second time puts it right. */
  readonly mistake?: Partial<LabelContent>;
  readonly createdHoursAgo: number;
  readonly steps: readonly ProposalStep[];
}

const LABNEH = labelOf(
  {
    brand: 'halden-yard',
    category: 'dairy',
    name: ['Labneh with walnuts', 'لبنة بالجوز'],
    summary: ['Strained overnight, with walnut pieces.', 'مصفاة طوال الليل مع قطع الجوز.'],
    storage: 'chilled',
    serving: 50,
    pack: 250,
    recipe: {
      per: 100,
      nutrition: [8.4, 168, 12.1, 6.2, 5.6, 4.1, 0.6, 0.5],
      ingredients: ['whole-milk', 'walnuts', 'live-cultures', 'salt'],
      contains: ['milk', 'tree_nut'],
      diets: ['vegetarian', 'halal'],
    },
  },
  501,
);
const NIGELLA_CRACKERS: Pack = {
  brand: 'kiln-crumb',
  category: 'snacks',
  name: ['Nigella seed crackers', 'مقرمشات بحبة البركة'],
  summary: ['Thin lentil crackers that snap.', 'مقرمشات عدس رقيقة.'],
  storage: 'ambient',
  serving: 30,
  pack: 150,
  recipe: {
    per: 100,
    nutrition: [17.2, 432, 16.1, 1.9, 48.6, 2.7, 9.8, 1.4],
    ingredients: ['red-lentils', 'wheat-flour', 'sunflower-oil', 'nigella-seeds', 'salt'],
    contains: ['gluten'],
    mayContain: ['sesame'],
    diets: ['vegetarian', 'vegan', 'halal'],
  },
};
const OVERNIGHT_OATS: Pack = {
  brand: 'barrow-husk',
  category: 'breakfast',
  name: ['Overnight oats with pea protein', 'شوفان منقوع ببروتين البازلاء'],
  summary: ['Stir in milk, sleep, eat.', 'أضف الحليب واتركه حتى الصباح.'],
  storage: 'ambient',
  serving: 60,
  pack: 480,
  recipe: {
    per: 100,
    nutrition: [18.4, 371, 7.6, 1.3, 50.2, 4.6, 9.4, 0.3],
    ingredients: ['oats', 'pea-protein', 'chia-seeds', 'date-paste', 'salt'],
    contains: ['gluten'],
    mayContain: ['tree_nut'],
    diets: ['vegetarian', 'vegan'],
  },
};
const LAMB_STEW: Pack = {
  brand: 'saffron-slate',
  category: 'ready-meals',
  name: ['Lamb & chickpea stew', 'يخنة لحم الضأن والحمص'],
  summary: ['Tender lamb with chickpeas and warm spices.', 'لحم ضأن طري مع الحمص والبهارات الدافئة.'],
  storage: 'chilled',
  serving: 400,
  pack: 400,
  recipe: {
    per: 'serving',
    nutrition: [36.5, 498, 19.8, 7.1, 36.4, 6.2, 9.8, 1.9],
    ingredients: ['lamb', 'chickpeas', 'tomato', 'celery', 'onion', 'cumin', 'salt'],
    contains: ['celery'],
    diets: ['halal'],
  },
};
const CORN_PUFFS: Pack = {
  brand: 'fennel-flint',
  category: 'snacks',
  name: ['Corn puffs', 'ذرة منفوشة'],
  summary: ['Light and salty.', 'خفيفة ومالحة.'],
  storage: 'ambient',
  serving: 25,
  pack: 100,
  recipe: {
    per: 100,
    nutrition: [null, 482, 18, 2, 70, 3, 3, 1.5],
    ingredients: ['corn', 'sunflower-oil', 'salt'],
    diets: ['vegetarian', 'vegan'],
  },
};
const CHEESE_CRISPS: Pack = {
  brand: 'ironleaf',
  category: 'snacks',
  name: ['Baked cheese crisps', 'رقائق الجبن المخبوزة'],
  summary: ['Cheese, baked until it snaps.', 'جبن مخبوز حتى يصبح مقرمشًا.'],
  storage: 'ambient',
  serving: 20,
  pack: 60,
  recipe: {
    per: 100,
    nutrition: [44, 560, 41, 26, 3.1, 0.4, 0, 3.2],
    ingredients: ['skimmed-milk', 'salt', 'rennet'],
    contains: ['milk'],
    diets: ['vegetarian', 'halal'],
  },
};
const PUMPKIN_BUTTER: Pack = {
  brand: 'quiet-harvest',
  category: 'ingredients',
  name: ['Pumpkin seed butter', 'زبدة بذور اليقطين'],
  summary: ['Roasted seeds, ground smooth.', 'بذور محمصة مطحونة ناعمًا.'],
  storage: 'ambient',
  serving: 20,
  pack: 250,
  recipe: {
    per: 100,
    nutrition: [29.8, 605, 49.1, 8.9, 8.2, 1.2, 6.6, 0.02],
    ingredients: ['pumpkin-seeds'],
    mayContain: ['sesame', 'tree_nut'],
    diets: ['vegetarian', 'vegan', 'halal'],
  },
};
const WHEY_ISOLATE: Pack = {
  brand: 'lumen-vale',
  category: 'supplements',
  name: ['Whey protein isolate', 'بروتين مصل اللبن المعزول'],
  summary: ['Unflavoured powder with a scoop.', 'مسحوق بلا نكهة مع مغرفة.'],
  storage: 'ambient',
  serving: 30,
  pack: 900,
  recipe: {
    per: 100,
    nutrition: [86, 372, 1.5, 0.9, 3.2, 2.8, 0, 0.5],
    ingredients: ['whey-protein'],
    contains: ['milk'],
    mayContain: ['soy'],
    diets: ['vegetarian'],
  },
};
const PEA_POWDER: Pack = {
  brand: 'lumen-vale',
  category: 'supplements',
  name: ['Pea protein powder', 'مسحوق بروتين البازلاء'],
  summary: ['Unflavoured powder with a scoop.', 'مسحوق بلا نكهة مع مغرفة.'],
  storage: 'ambient',
  serving: 30,
  pack: 750,
  recipe: {
    per: 100,
    nutrition: [80, 385, 6.5, 1.2, 1.5, 0.2, 2.1, 2.4],
    ingredients: ['pea-protein'],
    diets: ['vegetarian', 'vegan'],
  },
};

export const PROPOSALS: readonly ProposalSeed[] = [
  {
    key: 'granola-new-recipe',
    supplier: 'lantern-lentil',
    label: liveVariant('granola:almond-honey-360').label,
    corrects: 'granola:almond-honey-360',
    createdHoursAgo: 24 * 16,
    steps: [
      { hoursAgo: 24 * 16 - 1, do: 'send' },
      { hoursAgo: 24 * 15, do: 'in_review' },
      { hoursAgo: 24 * 15 - 1, do: 'approved', note: 'New recipe with more almonds. Matches the label.' },
      { hoursAgo: 24 * 15 - 2, do: 'published' },
    ],
  },
  {
    key: 'nigella-crackers',
    supplier: 'tidewell',
    label: labelOf(NIGELLA_CRACKERS, 502),
    createdHoursAgo: 5,
    steps: [{ hoursAgo: 3, do: 'send' }],
  },
  {
    key: 'overnight-oats',
    supplier: 'lantern-lentil',
    label: labelOf(OVERNIGHT_OATS, 503),
    mistake: { nutrition: { ...labelOf(OVERNIGHT_OATS, 503).nutrition, protein: 81.4 } },
    createdHoursAgo: 52,
    steps: [
      { hoursAgo: 50, do: 'send' },
      { hoursAgo: 27, do: 'in_review' },
      {
        hoursAgo: 26,
        do: 'correction_required',
        note: 'Two digits are swapped. Please correct the protein value and send it again.',
        fieldNotes: { protein: 'The label says 18.4 g. The form says 81.4 g.' },
      },
    ],
  },
  {
    key: 'lamb-chickpea-stew',
    supplier: 'tamarind-lane',
    label: labelOf(LAMB_STEW, 504),
    mistake: { allergens: [] },
    createdHoursAgo: 80,
    steps: [
      { hoursAgo: 79, do: 'send' },
      { hoursAgo: 31, do: 'in_review' },
      {
        hoursAgo: 30,
        do: 'correction_required',
        note: 'Celery is in the ingredients but was not declared as an allergen.',
        fieldNotes: { allergens: 'Add celery.' },
      },
      { hoursAgo: 8, do: 'send' },
    ],
  },
  {
    key: 'walnut-labneh',
    supplier: 'tidewell',
    label: LABNEH,
    createdHoursAgo: 60,
    steps: [
      { hoursAgo: 44, do: 'send' },
      { hoursAgo: 22, do: 'in_review' },
      { hoursAgo: 21, do: 'approved' },
    ],
  },
  // The same pack from a second supplier. Neither learns about the other. The reviewer sees both,
  // and only one of them can ever go live.
  {
    key: 'walnut-labneh-twin',
    supplier: 'juniper',
    label: LABNEH,
    createdHoursAgo: 20,
    steps: [{ hoursAgo: 19, do: 'send' }],
  },
  {
    key: 'corn-puffs',
    supplier: 'greywether',
    label: labelOf(CORN_PUFFS, 505),
    createdHoursAgo: 150,
    steps: [
      { hoursAgo: 148, do: 'send' },
      { hoursAgo: 121, do: 'in_review' },
      {
        hoursAgo: 120,
        do: 'rejected',
        note: 'The label does not state protein, so there is nothing we could show or compare.',
      },
    ],
  },
  {
    key: 'cheese-crisps',
    supplier: 'tidewell',
    label: labelOf(CHEESE_CRISPS, 506),
    // The reader could not make out the protein value, and nobody has typed it in yet.
    reading: {
      misread: { nutrition: { protein: null } },
      confidence: {
        energy: 0.96,
        fat: 0.94,
        saturated_fat: 0.91,
        carbohydrate: 0.9,
        sugars: 0.62,
        salt: 0.93,
      },
    },
    createdHoursAgo: 2,
    steps: [],
  },
  {
    key: 'pumpkin-seed-butter',
    supplier: 'saltbush',
    label: labelOf(PUMPKIN_BUTTER, 507),
    createdHoursAgo: 30,
    steps: [],
  },
  // Supplements can be looked at, but not approved: nobody has shown a product registration.
  {
    key: 'whey-isolate',
    supplier: 'juniper',
    label: labelOf(WHEY_ISOLATE, 508),
    createdHoursAgo: 76,
    steps: [
      { hoursAgo: 72, do: 'send' },
      { hoursAgo: 70, do: 'in_review' },
    ],
  },
  {
    key: 'pea-protein-powder',
    supplier: 'lantern-lentil',
    label: labelOf(PEA_POWDER, 509),
    createdHoursAgo: 29,
    steps: [{ hoursAgo: 28, do: 'send' }],
  },
  {
    key: 'yoghurt-new-recipe',
    supplier: 'tidewell',
    label: relabel('greek-yoghurt:plain-510', { nutrition: [9.8, 62, 0.2, 0.1, 5, 4, 0, 0.11] }),
    corrects: 'greek-yoghurt:plain-510',
    createdHoursAgo: 6,
    steps: [{ hoursAgo: 5, do: 'send' }],
  },
];
