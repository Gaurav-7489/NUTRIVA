import type { SubmissionContent } from '@nutriva/contracts';
import { catalogue, type submissions } from '@nutriva/db';
import type { LabelCandidate, LabelFlag } from '@nutriva/domain';
import { checkLabel, type Nutrient, normaliseText } from '@nutriva/domain';
import type { Context } from '../context.ts';

/** Translates between the label facts people edit and the rows they are stored in. */

type Confidence = Partial<Record<Nutrient, number>>;

/** Printed words that match the controlled list, in either language, get its code. */
async function matchIngredients(context: Context, labelTexts: readonly string[]) {
  const known = new Map(
    (await catalogue.listIngredients(context.db)).flatMap(({ id, nameEn, nameAr }) => [
      [normaliseText(nameEn), id],
      [normaliseText(nameAr), id],
    ]),
  );
  return labelTexts.map((labelText) => ({
    labelText,
    ingredientId: known.get(normaliseText(labelText)) ?? null,
  }));
}

export async function toFacts(
  context: Context,
  content: SubmissionContent,
  confidence: Confidence,
): Promise<submissions.RevisionFacts> {
  return {
    nameEn: content.productName,
    nameAr: content.productNameAr,
    summaryEn: content.summary,
    storageClass: content.storage,
    servingSize: content.serving?.size ?? null,
    servingUnit: content.serving?.unit ?? null,
    servingsPerPack: content.servingsPerPack,
    nutrition: (Object.entries(content.nutrition) as [Nutrient, number | null][]).map(
      ([nutrient, value]) => ({
        nutrient,
        value,
        basis: content.basis,
        confidence: confidence[nutrient] ?? null,
      }),
    ),
    ingredients: await matchIngredients(context, content.ingredients),
    allergens: content.allergens,
    claims: content.diets.map((code) => ({ kind: 'diet', code })),
  };
}

export const toContent = (
  record: submissions.SubmissionRecord,
  revision: catalogue.RevisionRecord,
): SubmissionContent => ({
  brandName: record.brandName,
  productName: revision.nameEn,
  productNameAr: revision.nameAr,
  option: record.optionEn,
  optionAr: record.optionAr,
  categoryCode: record.categoryCode,
  gtin: record.gtin,
  pack: { quantity: record.packQuantity, unit: record.packUnit },
  storage: revision.storageClass,
  summary: revision.summaryEn,
  serving:
    revision.servingSize !== null && revision.servingUnit !== null
      ? { size: revision.servingSize, unit: revision.servingUnit }
      : null,
  servingsPerPack: revision.servingsPerPack,
  basis: revision.nutrition[0]?.basis ?? 'per_serving',
  nutrition: Object.fromEntries(revision.nutrition.map((fact) => [fact.nutrient, fact.value])),
  ingredients: revision.ingredients.map((entry) => entry.labelText),
  allergens: revision.allergens.map(({ allergen, declaration }) => ({ allergen, declaration })),
  diets: revision.claims.flatMap((claim) =>
    claim.kind === 'diet' ? [claim.code as SubmissionContent['diets'][number]] : [],
  ),
});

export const confidenceOf = (revision: catalogue.RevisionRecord): Confidence =>
  Object.fromEntries(
    revision.nutrition.flatMap((fact) =>
      fact.confidence === null ? [] : [[fact.nutrient, fact.confidence]],
    ),
  );

/** Points a person should look at. None of them blocks anything by itself. */
export function flagsFor(content: SubmissionContent, confidence: Confidence): LabelFlag[] {
  const candidate: LabelCandidate = {
    packQuantity: content.pack.quantity,
    packUnit: content.pack.unit,
    servingSize: content.serving?.size ?? null,
    servingUnit: content.serving?.unit ?? null,
    servingsPerPack: content.servingsPerPack,
    basis: content.basis,
    nutrition: content.nutrition,
    ingredients: content.ingredients,
    allergens: content.allergens.map((entry) => entry.allergen),
    confidence,
  };
  return checkLabel(candidate);
}

/** A value somebody typed is no longer a machine reading, so its confidence no longer applies. */
export function keptConfidence(
  before: SubmissionContent,
  after: SubmissionContent,
  known: Confidence,
): Confidence {
  return Object.fromEntries(
    Object.entries(known).filter(
      ([nutrient]) => before.nutrition[nutrient as Nutrient] === after.nutrition[nutrient as Nutrient],
    ),
  );
}
