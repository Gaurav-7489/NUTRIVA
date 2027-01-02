import { submissionContentSchema } from '@nutriva/contracts';
import { CATEGORY_CODES, checkLabel, normaliseText } from '@nutriva/domain';
import type { LabelContent } from '@nutriva/integrations/simulated';
import { describe, expect, it } from 'vitest';
import { INGREDIENTS } from '../src/catalogue/ingredients.ts';
import { CATEGORIES } from '../src/catalogue/reference.ts';
import { LIVE_VARIANTS, PEOPLE, PERSONAS, SCENARIOS, SUPPLIERS, UPLOADABLE_LABELS } from '../src/index.ts';
import { ALL_LABELS } from '../src/seed/labels.ts';
import { PROPOSALS } from '../src/stories/proposals.ts';

const flagsOf = (label: LabelContent, allergens = label.allergens) =>
  checkLabel({
    packQuantity: label.pack.quantity,
    packUnit: label.pack.unit,
    servingSize: label.serving?.size ?? null,
    servingUnit: label.serving?.unit ?? null,
    servingsPerPack: label.servingsPerPack,
    basis: label.basis,
    nutrition: label.nutrition,
    ingredients: label.ingredients,
    allergens: allergens.map((entry) => entry.allergen),
    confidence: {},
  }).map((flag) => `${flag.code}:${flag.field}`);

describe('the fictional catalogue', () => {
  it('has the size the specification asks for', () => {
    expect(CATEGORIES.map((category) => category.code)).toEqual(CATEGORY_CODES);
    expect(LIVE_VARIANTS.length).toBeGreaterThanOrEqual(100);
    expect(SUPPLIERS).toHaveLength(10);
  });

  it('fills every category that may be sold', () => {
    const filled = new Set(LIVE_VARIANTS.map((variant) => variant.family.category));
    const purchasable = CATEGORIES.filter((category) => category.isPurchasable);
    expect([...filled].sort()).toEqual(purchasable.map((category) => category.code).sort());
  });

  it('prints labels that pass every plausibility check, apart from the gaps it shows on purpose', () => {
    const flagged = LIVE_VARIANTS.flatMap(({ key, label }) => flagsOf(label).map((flag) => `${key} ${flag}`));
    expect(flagged).toEqual([
      'sardines:tomato-125 VALUE_MISSING:sugars',
      'sardines:lemon-chilli-125 VALUE_MISSING:sugars',
      'protein-water:pomegranate-330 VALUE_MISSING:sugars',
    ]);
  });

  it('writes labels in the shape that suppliers submit', () => {
    for (const { printed } of ALL_LABELS) expect(() => submissionContentSchema.parse(printed)).not.toThrow();
  });

  it('uses only known ingredients, except for one that shows what a mismatch looks like', () => {
    const known = new Set(Object.values(INGREDIENTS).map(([name]) => normaliseText(name)));
    const unknown = LIVE_VARIANTS.flatMap(({ label }) => label.ingredients).filter(
      (ingredient) => !known.has(normaliseText(ingredient)),
    );
    expect([...new Set(unknown)]).toEqual(['white cheese']);
  });

  it('keeps every barcode inside the range that shops use internally', () => {
    const barcodes = LIVE_VARIANTS.map((variant) => variant.label.gtin);
    expect(new Set(barcodes).size).toBe(barcodes.length);
    for (const { printed } of ALL_LABELS) expect(printed.gtin).toMatch(/^20\d{11}$/);
  });

  it('has one label per storage key', () => {
    expect(new Set(ALL_LABELS.map((label) => label.id)).size).toBe(ALL_LABELS.length);
  });
});

describe('the fictional suppliers', () => {
  it('sell only what they asked for, and only where they have a lane for it', () => {
    for (const { family, label } of LIVE_VARIANTS) {
      for (const key of family.sellers) {
        const seller = SUPPLIERS.find((supplier) => supplier.key === key);
        expect(seller?.categories, `${key} sells ${family.key}`).toContain(family.category);
        expect(Object.keys(seller?.lanes ?? {}), `${key} sends ${family.key}`).toContain(label.storage);
      }
    }
  });

  it('show every stage that matters: trading, applying, invited and suspended', () => {
    const statuses = new Set(SUPPLIERS.map((supplier) => supplier.status));
    expect([...statuses].sort()).toEqual(['active', 'documentation_pending', 'in_review', 'suspended']);
  });
});

describe('the sample labels', () => {
  it('misread something that a check or a person can notice', () => {
    const mistakes = UPLOADABLE_LABELS.map(({ id, printed, misread }) => {
      const read = {
        ...printed,
        ...misread,
        nutrition: { ...printed.nutrition, ...misread.nutrition },
      } as LabelContent;
      return [id, submissionContentSchema.safeParse(read).success ? flagsOf(read) : 'unreadable'];
    });
    expect(Object.fromEntries(mistakes)).toEqual({
      'pistachio-yoghurt': [],
      'chilli-edamame': ['ENERGY_DISAGREES_WITH_MACROS:energy'],
      'sesame-chickpeas': ['ALLERGEN_WORD_NOT_DECLARED:allergens'],
      'garlic-cottage-cheese': ['VALUE_MISSING:protein'],
      'coffee-shake': 'unreadable',
      'vanilla-whey': [],
    });
  });

  it('are not on sale yet, so each can become a new product', () => {
    const taken = new Set([...LIVE_VARIANTS, ...PROPOSALS].map(({ label }) => label.gtin));
    for (const { printed } of UPLOADABLE_LABELS) expect(taken).not.toContain(printed.gtin);
  });
});

describe('the people', () => {
  it('cannot be anybody real', () => {
    for (const { email, phone } of PEOPLE as readonly { email: string; phone?: string }[]) {
      expect(email).toMatch(/@(?:[a-z]+\.)?example\.com$/);
      if (phone) expect(phone).toMatch(/^\+971500000\d{3}$/);
    }
  });

  it('let every application be opened by somebody', () => {
    const ids = PEOPLE.map((person) => person.key);
    for (const persona of PERSONAS) expect(ids).toContain(persona.id);
    expect(new Set(PERSONAS.map((persona) => persona.app))).toEqual(
      new Set(['storefront', 'supplier', 'admin']),
    );
  });

  it('are described in both languages, like every scenario', () => {
    const words = [
      ...PERSONAS.map((persona) => persona.description),
      ...SCENARIOS.flatMap((scenario) => [scenario.title, ...scenario.steps]),
      ...UPLOADABLE_LABELS.flatMap((label) => [label.title, label.description]),
    ];
    for (const [en, ar] of words) {
      expect(en).toMatch(/[a-z]/i);
      expect(ar).toMatch(/\p{Script=Arabic}/u);
    }
  });
});
