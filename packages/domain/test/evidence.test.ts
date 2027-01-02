import { describe, expect, it } from 'vitest';
import {
  allergensSuggestedByIngredients,
  approvalBlockers,
  checkLabel,
  type LabelCandidate,
  type PublicationFacts,
  publicationBlockers,
  restrictionConflicts,
  type SuitabilitySubject,
} from '../src/index.ts';

const label: LabelCandidate = {
  packQuantity: 240,
  packUnit: 'g',
  servingSize: 60,
  servingUnit: 'g',
  servingsPerPack: 4,
  basis: 'per_serving',
  nutrition: {
    protein: 20,
    energy: 215,
    fat: 7,
    saturated_fat: 3,
    carbohydrate: 18,
    sugars: 4,
    fibre: 5,
    salt: 0.3,
  },
  ingredients: ['Whey protein concentrate', 'Roasted peanuts', 'Cocoa'],
  allergens: ['milk', 'peanut'],
  confidence: { protein: 0.97 },
};
const codes = (change: Partial<LabelCandidate>) =>
  checkLabel({ ...label, ...change }).map((flag) => flag.code);

describe('label checks', () => {
  it('passes a consistent label', () => {
    expect(codes({})).toEqual([]);
  });

  it.each([
    ['ENERGY_DISAGREES_WITH_MACROS', { nutrition: { ...label.nutrition, energy: 400 } }],
    ['PROTEIN_EXCEEDS_SERVING', { nutrition: { ...label.nutrition, protein: 65, energy: 395 } }],
    ['SUGARS_EXCEED_CARBOHYDRATE', { nutrition: { ...label.nutrition, sugars: 30 } }],
    ['SATURATES_EXCEED_FAT', { nutrition: { ...label.nutrition, saturated_fat: 9 } }],
    ['SERVINGS_DISAGREE_WITH_PACK', { servingsPerPack: 6 }],
    ['ALLERGEN_WORD_NOT_DECLARED', { allergens: ['milk'] }],
    ['LOW_READING_CONFIDENCE', { confidence: { protein: 0.62 } }],
    ['VALUE_MISSING', { nutrition: { ...label.nutrition, sugars: null } }],
  ] as [string, Partial<LabelCandidate>][])('flags %s', (code, change) => {
    expect(codes(change)).toContain(code);
  });

  it('reads whole words, so coconut and nutmeg are not nuts', () => {
    expect(allergensSuggestedByIngredients(['Coconut oil', 'Nutmeg', 'Oyster mushroom'])).toEqual([]);
    expect(allergensSuggestedByIngredients(['Buttermilk powder'])).toEqual(['milk']);
    expect(allergensSuggestedByIngredients(['Wheat flour', 'Sea salt'])).toEqual(['gluten']);
  });
});

const subject: SuitabilitySubject = {
  allergens: {
    status: 'verified',
    declared: [
      { allergen: 'milk', declaration: 'contains' },
      { allergen: 'tree_nut', declaration: 'may_contain' },
      { allergen: 'sesame', declaration: 'unknown' },
    ],
  },
  ingredients: { status: 'verified', codes: ['oats', 'sugar'], hasUnmatched: false },
  diets: [
    { diet: 'vegetarian', status: 'verified' },
    { diet: 'halal', status: 'proposed' },
  ],
};
const none = { excludeAllergens: [], excludeIngredients: [], diets: [] };

describe('hard exclusions fail closed (SRCH-02)', () => {
  it('excludes contains, may contain and unknown alike', () => {
    for (const allergen of ['milk', 'tree_nut', 'sesame'] as const) {
      expect(restrictionConflicts(subject, { ...none, excludeAllergens: [allergen] })).toHaveLength(1);
    }
    expect(restrictionConflicts(subject, { ...none, excludeAllergens: ['sesame'] })[0]?.code).toBe(
      'ALLERGEN_EVIDENCE_INSUFFICIENT',
    );
  });

  it('accepts an undeclared allergen only when the whole statement was verified', () => {
    expect(restrictionConflicts(subject, { ...none, excludeAllergens: ['fish'] })).toEqual([]);
    const unverified = { ...subject, allergens: { status: 'unverified', declared: [] } } as const;
    expect(restrictionConflicts(unverified, { ...none, excludeAllergens: ['fish'] })).toEqual([
      { code: 'ALLERGEN_EVIDENCE_INSUFFICIENT', subject: 'fish' },
    ]);
  });

  it('does not clear an ingredient while part of the list is unmatched', () => {
    expect(restrictionConflicts(subject, { ...none, excludeIngredients: ['onion'] })).toEqual([]);
    expect(restrictionConflicts(subject, { ...none, excludeIngredients: ['sugar'] })[0]?.code).toBe(
      'INGREDIENT_PRESENT',
    );
    const partial = { ...subject, ingredients: { ...subject.ingredients, hasUnmatched: true } };
    expect(restrictionConflicts(partial, { ...none, excludeIngredients: ['onion'] })[0]?.code).toBe(
      'INGREDIENT_EVIDENCE_INSUFFICIENT',
    );
  });

  it('needs a verified claim before a product counts for a diet', () => {
    expect(restrictionConflicts(subject, { ...none, diets: ['vegetarian'] })).toEqual([]);
    expect(restrictionConflicts(subject, { ...none, diets: ['halal'] })).toEqual([
      { code: 'DIET_NOT_VERIFIED', subject: 'halal' },
    ]);
    expect(restrictionConflicts(subject, { ...none, diets: ['vegan'] })).toHaveLength(1);
  });
});

const verified = (value: number | null) => ({ value, basis: 'per_serving', status: 'verified' }) as const;
const publishable: PublicationFacts = {
  revisionStatus: 'approved',
  supplierStatus: 'active',
  supplierDocumentsCurrent: true,
  storageClass: 'ambient',
  categoryRule: {
    version: 1,
    approved: true,
    requiredNutrients: ['protein', 'energy'],
    minProteinPerHundred: 15,
    permittedStorage: ['ambient'],
    registrationRequired: false,
  },
  evidence: ['nutrition_label'],
  nutrition: { protein: verified(20), energy: verified(215) },
  pack: { packQuantity: 240, packUnit: 'g', servingSize: 60, servingUnit: 'g', servingsPerPack: 4 },
  ingredientStatus: 'verified',
  allergenStatus: 'verified',
  claims: [{ code: 'vegetarian', status: 'verified' }],
  publishedTwinId: null,
};

describe('publication gate (ADM-01)', () => {
  it('lets a complete revision through', () => {
    expect(publicationBlockers(publishable)).toEqual([]);
  });

  const rule = publishable.categoryRule as NonNullable<PublicationFacts['categoryRule']>;
  it.each([
    ['REVISION_NOT_APPROVED', { revisionStatus: 'in_review' }],
    ['ALREADY_PUBLISHED', { publishedTwinId: 'another-variant' }],
    ['SUPPLIER_NOT_ACTIVE', { supplierStatus: 'suspended' }],
    ['SUPPLIER_DOCUMENTS_NOT_CURRENT', { supplierDocumentsCurrent: false }],
    ['CATEGORY_RULE_NOT_APPROVED', { categoryRule: null }],
    ['CATEGORY_RULE_NOT_APPROVED', { categoryRule: { ...rule, approved: false } }],
    ['STORAGE_NOT_PERMITTED', { storageClass: 'frozen' }],
    ['EVIDENCE_MISSING', { evidence: [] }],
    ['NUTRIENT_NOT_VERIFIED', { nutrition: { protein: verified(20) } }],
    ['NUTRIENT_NOT_VERIFIED', { nutrition: { protein: verified(null), energy: verified(215) } }],
    ['PROTEIN_BELOW_CATEGORY_MINIMUM', { nutrition: { protein: verified(5), energy: verified(215) } }],
    ['INGREDIENTS_NOT_VERIFIED', { ingredientStatus: 'unverified' }],
    ['ALLERGENS_NOT_VERIFIED', { allergenStatus: 'unverified' }],
    ['CLAIM_NOT_DECIDED', { claims: [{ code: 'halal', status: 'proposed' }] }],
    ['REGISTRATION_EVIDENCE_MISSING', { categoryRule: { ...rule, registrationRequired: true } }],
  ] as [string, Partial<PublicationFacts>][])('blocks with %s', (code, change) => {
    expect(publicationBlockers({ ...publishable, ...change }).map((blocker) => blocker.code)).toEqual([code]);
  });

  it('keeps supplier standing out of the reviewer’s evidence checks', () => {
    expect(
      approvalBlockers({ ...publishable, supplierStatus: 'suspended', revisionStatus: 'in_review' }),
    ).toEqual([]);
  });
});
