import { roundTo } from './nutrition.ts';
import { normaliseText } from './text.ts';
import type { AllergenCode, MeasureUnit, Nutrient, NutritionBasis } from './vocabulary.ts';

/** Arithmetic and plausibility checks on candidate label data. They flag; a person decides. */

export interface LabelCandidate {
  readonly packQuantity: number | null;
  readonly packUnit: MeasureUnit | null;
  readonly servingSize: number | null;
  readonly servingUnit: MeasureUnit | null;
  readonly servingsPerPack: number | null;
  readonly basis: NutritionBasis;
  readonly nutrition: Partial<Record<Nutrient, number | null>>;
  readonly ingredients: readonly string[];
  readonly allergens: readonly AllergenCode[];
  readonly confidence: Partial<Record<Nutrient, number | null>>;
}

export const LABEL_FLAG_CODES = [
  'ENERGY_DISAGREES_WITH_MACROS',
  'PROTEIN_EXCEEDS_SERVING',
  'SUGARS_EXCEED_CARBOHYDRATE',
  'SATURATES_EXCEED_FAT',
  'SERVINGS_DISAGREE_WITH_PACK',
  'ALLERGEN_WORD_NOT_DECLARED',
  'LOW_READING_CONFIDENCE',
  'VALUE_MISSING',
] as const;
export type LabelFlagCode = (typeof LABEL_FLAG_CODES)[number];

export interface LabelFlag {
  readonly code: LabelFlagCode;
  readonly field: string;
  readonly expected: string | null;
  readonly found: string | null;
}

const ENERGY_TOLERANCE = 0.15;
const ENERGY_TOLERANCE_KCAL = 10;
const PACK_TOLERANCE = 0.05;
const LOW_CONFIDENCE = 0.8;
const KEY_NUTRIENTS: readonly Nutrient[] = ['protein', 'energy', 'fat', 'carbohydrate', 'sugars'];

/** Whole words that point to an allergen when they appear in an ingredient list. */
const ALLERGEN_WORDS: Readonly<Record<AllergenCode, readonly string[]>> = {
  milk: [
    'milk',
    'buttermilk',
    'lactose',
    'whey',
    'casein',
    'caseinate',
    'cream',
    'butter',
    'ghee',
    'curd',
    'kefir',
    'cheese',
    'halloumi',
    'feta',
    'yoghurt',
    'yogurt',
    'labneh',
    'laban',
    'skyr',
    'paneer',
  ],
  egg: ['egg', 'eggs', 'albumen', 'mayonnaise'],
  gluten: ['wheat', 'barley', 'rye', 'oat', 'oats', 'semolina', 'freekeh', 'bulgur', 'seitan', 'gluten'],
  soy: ['soy', 'soya', 'soybean', 'soybeans', 'tofu', 'tempeh', 'edamame', 'miso'],
  peanut: ['peanut', 'peanuts'],
  tree_nut: [
    'almond',
    'almonds',
    'cashew',
    'cashews',
    'hazelnut',
    'hazelnuts',
    'walnut',
    'walnuts',
    'pistachio',
    'pistachios',
    'pecan',
    'pecans',
  ],
  sesame: ['sesame', 'tahini'],
  fish: [
    'salmon',
    'tuna',
    'cod',
    'hammour',
    'sardine',
    'sardines',
    'mackerel',
    'anchovy',
    'fish',
    'sea bass',
  ],
  crustacean: ['shrimp', 'shrimps', 'prawn', 'prawns', 'crab', 'lobster'],
  mollusc: ['squid', 'calamari', 'mussel', 'mussels', 'octopus'],
  mustard: ['mustard'],
  celery: ['celery'],
  lupin: ['lupin'],
  sulphite: ['sulphite', 'sulfite', 'metabisulphite', 'sulphur dioxide'],
};

export function allergensSuggestedByIngredients(ingredients: readonly string[]): AllergenCode[] {
  const text = ` ${normaliseText(ingredients.join(' , '))} `;
  return (Object.keys(ALLERGEN_WORDS) as AllergenCode[]).filter((allergen) =>
    ALLERGEN_WORDS[allergen].some((word) => text.includes(` ${word} `)),
  );
}

export function checkLabel(candidate: LabelCandidate): LabelFlag[] {
  const flags: LabelFlag[] = [];
  const value = (nutrient: Nutrient): number | null => candidate.nutrition[nutrient] ?? null;
  const add = (code: LabelFlagCode, field: string, expected: string | null, found: string | null) =>
    flags.push({ code, field, expected, found });

  for (const nutrient of KEY_NUTRIENTS) {
    if (value(nutrient) === null) add('VALUE_MISSING', nutrient, null, null);
  }

  const protein = value('protein');
  const fat = value('fat');
  const carbohydrate = value('carbohydrate');
  const energy = value('energy');
  const sugars = value('sugars');
  const saturates = value('saturated_fat');

  if (energy !== null && protein !== null && fat !== null && carbohydrate !== null) {
    // Fibre carries roughly 2 kcal per gram and is often listed separately from carbohydrate.
    const fromMacros = protein * 4 + carbohydrate * 4 + fat * 9 + (value('fibre') ?? 0) * 2;
    const withoutFibre = protein * 4 + carbohydrate * 4 + fat * 9;
    const allowed = Math.max(ENERGY_TOLERANCE_KCAL, energy * ENERGY_TOLERANCE);
    if (Math.min(Math.abs(fromMacros - energy), Math.abs(withoutFibre - energy)) > allowed) {
      add('ENERGY_DISAGREES_WITH_MACROS', 'energy', `${roundTo(withoutFibre, 0)} kcal`, `${energy} kcal`);
    }
  }

  const basisAmount = candidate.basis === 'per_serving' ? candidate.servingSize : 100;
  const basisIsWeight =
    candidate.basis === 'per_100g' || (candidate.basis === 'per_serving' && candidate.servingUnit === 'g');
  if (protein !== null && basisAmount !== null && basisIsWeight && protein > basisAmount) {
    add('PROTEIN_EXCEEDS_SERVING', 'protein', `≤ ${basisAmount} g`, `${protein} g`);
  }
  if (sugars !== null && carbohydrate !== null && sugars > carbohydrate) {
    add('SUGARS_EXCEED_CARBOHYDRATE', 'sugars', `≤ ${carbohydrate} g`, `${sugars} g`);
  }
  if (saturates !== null && fat !== null && saturates > fat) {
    add('SATURATES_EXCEED_FAT', 'saturated_fat', `≤ ${fat} g`, `${saturates} g`);
  }

  const { packQuantity, servingSize, servingsPerPack } = candidate;
  if (
    packQuantity !== null &&
    servingSize !== null &&
    servingsPerPack !== null &&
    candidate.packUnit === candidate.servingUnit
  ) {
    const implied = servingSize * servingsPerPack;
    if (Math.abs(implied - packQuantity) > packQuantity * PACK_TOLERANCE) {
      const unit = candidate.packUnit ?? 'g';
      add(
        'SERVINGS_DISAGREE_WITH_PACK',
        'servingsPerPack',
        `${packQuantity} ${unit}`,
        `${roundTo(implied, 1)} ${unit}`,
      );
    }
  }

  for (const allergen of allergensSuggestedByIngredients(candidate.ingredients)) {
    if (!candidate.allergens.includes(allergen)) {
      add('ALLERGEN_WORD_NOT_DECLARED', 'allergens', allergen, null);
    }
  }

  for (const [nutrient, confidence] of Object.entries(candidate.confidence)) {
    if (confidence !== null && confidence !== undefined && confidence < LOW_CONFIDENCE) {
      add('LOW_READING_CONFIDENCE', nutrient, null, `${Math.round(confidence * 100)}%`);
    }
  }
  return flags;
}
