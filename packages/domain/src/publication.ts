import { type NutritionFact, type PackFacts, perHundred } from './nutrition.ts';
import type {
  ClaimStatus,
  EvidenceKind,
  FactStatus,
  Nutrient,
  RevisionStatus,
  StorageClass,
  SupplierStatus,
} from './vocabulary.ts';

/**
 * One approved version of a category's publishing rule. Passing it makes a product eligible for
 * the catalogue. It does not make any claim printed on the pack lawful.
 */
export interface CategoryRule {
  readonly version: number;
  readonly approved: boolean;
  readonly requiredNutrients: readonly Nutrient[];
  /** Grams of protein per 100 g, or per 100 ml for liquids. */
  readonly minProteinPerHundred: number | null;
  readonly permittedStorage: readonly StorageClass[];
  readonly registrationRequired: boolean;
}

export interface PublicationFacts {
  readonly revisionStatus: RevisionStatus;
  readonly supplierStatus: SupplierStatus;
  readonly supplierDocumentsCurrent: boolean;
  readonly storageClass: StorageClass;
  readonly categoryRule: CategoryRule | null;
  readonly evidence: readonly EvidenceKind[];
  readonly nutrition: Partial<Record<Nutrient, NutritionFact>>;
  readonly pack: PackFacts;
  readonly ingredientStatus: FactStatus;
  readonly allergenStatus: FactStatus;
  readonly claims: ReadonlyArray<{ readonly code: string; readonly status: ClaimStatus }>;
  /** A different live product with the same barcode, or the same brand, name, option and size. */
  readonly publishedTwinId: string | null;
}

export const PUBLICATION_BLOCKER_CODES = [
  'REVISION_NOT_APPROVED',
  'ALREADY_PUBLISHED',
  'SUPPLIER_NOT_ACTIVE',
  'SUPPLIER_DOCUMENTS_NOT_CURRENT',
  'CATEGORY_RULE_NOT_APPROVED',
  'STORAGE_NOT_PERMITTED',
  'EVIDENCE_MISSING',
  'NUTRIENT_NOT_VERIFIED',
  'PROTEIN_BELOW_CATEGORY_MINIMUM',
  'INGREDIENTS_NOT_VERIFIED',
  'ALLERGENS_NOT_VERIFIED',
  'CLAIM_NOT_DECIDED',
  'REGISTRATION_EVIDENCE_MISSING',
] as const;
export type PublicationBlockerCode = (typeof PUBLICATION_BLOCKER_CODES)[number];

export interface PublicationBlocker {
  readonly code: PublicationBlockerCode;
  readonly subject: string | null;
}

/** Everything standing between an approved revision and the storefront. */
export function publicationBlockers(facts: PublicationFacts): PublicationBlocker[] {
  return [
    ...(facts.revisionStatus === 'approved'
      ? []
      : [{ code: 'REVISION_NOT_APPROVED', subject: null } as const]),
    ...(facts.publishedTwinId
      ? [{ code: 'ALREADY_PUBLISHED', subject: facts.publishedTwinId } as const]
      : []),
    ...approvalBlockers(facts),
    ...(facts.supplierStatus === 'active' ? [] : [{ code: 'SUPPLIER_NOT_ACTIVE', subject: null } as const]),
    ...(facts.supplierDocumentsCurrent
      ? []
      : [{ code: 'SUPPLIER_DOCUMENTS_NOT_CURRENT', subject: null } as const]),
  ];
}

/** The evidence rules a reviewer must satisfy before approving. Supplier standing is separate. */
export function approvalBlockers(facts: PublicationFacts): PublicationBlocker[] {
  const blockers: PublicationBlocker[] = [];
  const block = (code: PublicationBlockerCode, subject: string | null = null) =>
    blockers.push({ code, subject });

  if (!facts.evidence.includes('nutrition_label')) block('EVIDENCE_MISSING', 'nutrition_label');
  if (facts.ingredientStatus !== 'verified') block('INGREDIENTS_NOT_VERIFIED');
  if (facts.allergenStatus !== 'verified') block('ALLERGENS_NOT_VERIFIED');
  for (const claim of facts.claims) {
    if (claim.status === 'proposed') block('CLAIM_NOT_DECIDED', claim.code);
  }

  const rule = facts.categoryRule;
  if (!rule?.approved) {
    block('CATEGORY_RULE_NOT_APPROVED');
    return blockers;
  }
  if (!rule.permittedStorage.includes(facts.storageClass)) block('STORAGE_NOT_PERMITTED', facts.storageClass);
  if (rule.registrationRequired && !facts.evidence.includes('registration')) {
    block('REGISTRATION_EVIDENCE_MISSING', 'registration');
  }
  for (const nutrient of rule.requiredNutrients) {
    const fact = facts.nutrition[nutrient];
    if (!fact || fact.value === null || fact.status !== 'verified') block('NUTRIENT_NOT_VERIFIED', nutrient);
  }
  if (rule.minProteinPerHundred !== null) {
    const protein = perHundred(facts.nutrition.protein, facts.pack, facts.pack.packUnit);
    if (protein.value !== null && protein.value < rule.minProteinPerHundred) {
      block('PROTEIN_BELOW_CATEGORY_MINIMUM', `${protein.value} < ${rule.minProteinPerHundred}`);
    } else if (protein.value === null && !rule.requiredNutrients.includes('protein')) {
      block('NUTRIENT_NOT_VERIFIED', 'protein');
    }
  }
  return blockers;
}
