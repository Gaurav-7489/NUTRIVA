import type { AllergenCode, AllergenDeclaration, ClaimStatus, DietCode, FactStatus } from './vocabulary.ts';

export interface DeclaredAllergen {
  readonly allergen: AllergenCode;
  readonly declaration: AllergenDeclaration;
}

/**
 * `verified` means a reviewer compared the whole allergen statement with the evidence. Only then
 * does the absence of an allergen from the list mean "not declared". It never means "free from".
 */
export interface AllergenStatement {
  readonly status: FactStatus;
  readonly declared: readonly DeclaredAllergen[];
}

export interface IngredientStatement {
  readonly status: FactStatus;
  readonly codes: readonly string[];
  /** True when at least one ingredient could not be matched to the controlled list. */
  readonly hasUnmatched: boolean;
}

export interface DietClaim {
  readonly diet: DietCode;
  readonly status: ClaimStatus;
}

export interface SuitabilitySubject {
  readonly allergens: AllergenStatement;
  readonly ingredients: IngredientStatement;
  readonly diets: readonly DietClaim[];
}

export interface Restrictions {
  readonly excludeAllergens: readonly AllergenCode[];
  readonly excludeIngredients: readonly string[];
  readonly diets: readonly DietCode[];
}

export type RestrictionConflict =
  | { code: 'ALLERGEN_DECLARED'; subject: AllergenCode; declaration: 'contains' | 'may_contain' }
  | { code: 'ALLERGEN_EVIDENCE_INSUFFICIENT'; subject: AllergenCode }
  | { code: 'INGREDIENT_PRESENT'; subject: string }
  | { code: 'INGREDIENT_EVIDENCE_INSUFFICIENT'; subject: string }
  | { code: 'DIET_NOT_VERIFIED'; subject: DietCode };

/**
 * Hard exclusions, evaluated before any ranking. Missing or incomplete evidence counts against the
 * product, so an unverified product is never offered to someone who excluded something.
 */
export function restrictionConflicts(
  subject: SuitabilitySubject,
  restrictions: Restrictions,
): RestrictionConflict[] {
  const conflicts: RestrictionConflict[] = [];

  for (const allergen of restrictions.excludeAllergens) {
    const declared = subject.allergens.declared.find((entry) => entry.allergen === allergen);
    if (declared && declared.declaration !== 'unknown') {
      conflicts.push({ code: 'ALLERGEN_DECLARED', subject: allergen, declaration: declared.declaration });
    } else if (declared || subject.allergens.status !== 'verified') {
      conflicts.push({ code: 'ALLERGEN_EVIDENCE_INSUFFICIENT', subject: allergen });
    }
  }

  for (const ingredient of restrictions.excludeIngredients) {
    if (subject.ingredients.codes.includes(ingredient)) {
      conflicts.push({ code: 'INGREDIENT_PRESENT', subject: ingredient });
    } else if (subject.ingredients.status !== 'verified' || subject.ingredients.hasUnmatched) {
      conflicts.push({ code: 'INGREDIENT_EVIDENCE_INSUFFICIENT', subject: ingredient });
    }
  }

  for (const diet of restrictions.diets) {
    const supported = subject.diets.some((claim) => claim.diet === diet && claim.status === 'verified');
    if (!supported) conflicts.push({ code: 'DIET_NOT_VERIFIED', subject: diet });
  }
  return conflicts;
}
