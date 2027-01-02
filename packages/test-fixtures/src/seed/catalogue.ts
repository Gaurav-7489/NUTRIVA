import type { SubmissionContent } from '@nutriva/contracts';
import { type Db, offers, sha256, submissions } from '@nutriva/db';
import * as seeding from '@nutriva/db/seeding';
import { NUTRIENTS, type Nutrient, normaliseText, searchDocument } from '@nutriva/domain';
import { type LabelContent, renderLabelImage, sampleLabelKey } from '@nutriva/integrations/simulated';
import { INGREDIENTS } from '../catalogue/ingredients.ts';
import { BRANDS, CATEGORIES } from '../catalogue/reference.ts';
import { LIVE_VARIANTS, type VariantFixture } from '../catalogue/variants.ts';
import { idOf } from '../ids.ts';
import { SUPPLIERS } from '../suppliers.ts';
import { originalLabel, originalLabelId } from './labels.ts';
import { hoursBefore } from './play.ts';
import { confirmedAt } from './reference.ts';

const LISTED_HOURS_AGO = 24 * 70;
const PRICED_HOURS_AGO = 24 * 60;

/** Keeps a fictional label as a supplier's evidence. The image is drawn again whenever it is read. */
export async function saveLabel(
  db: Db,
  evidence: { id: string; labelId: string; supplierId: string; label: LabelContent; at: Date },
): Promise<void> {
  const image = new TextEncoder().encode(renderLabelImage(evidence.label));
  await submissions.createEvidence(db, {
    id: evidence.id,
    supplierId: evidence.supplierId,
    kind: 'nutrition_label',
    fileName: `${evidence.labelId}.svg`,
    mediaType: 'image/svg+xml',
    byteSize: image.byteLength,
    checksum: sha256(image),
    storageKey: sampleLabelKey(evidence.labelId),
    isSimulated: true,
    createdAt: evidence.at,
  });
}

const INGREDIENT_BY_NAME = new Map(
  Object.entries(INGREDIENTS).map(([key, [name]]) => [normaliseText(name), key as keyof typeof INGREDIENTS]),
);

function factsOf(label: LabelContent, summaryAr: string): submissions.RevisionFacts {
  return {
    nameEn: label.productName,
    nameAr: label.productNameAr,
    summaryEn: label.summary,
    summaryAr,
    storageClass: label.storage,
    servingSize: label.serving?.size ?? null,
    servingUnit: label.serving?.unit ?? null,
    servingsPerPack: label.servingsPerPack,
    nutrition: NUTRIENTS.map((nutrient) => ({
      nutrient,
      value: label.nutrition[nutrient] ?? null,
      basis: label.basis,
      confidence: null,
    })),
    ingredients: label.ingredients.map((labelText) => {
      const key = INGREDIENT_BY_NAME.get(normaliseText(labelText));
      return { labelText, ingredientId: key ? idOf.ingredient(key) : null };
    }),
    allergens: label.allergens,
    claims: label.diets.map((code) => ({ kind: 'diet', code })),
  };
}

/** What a careful reviewer ticks when everything agrees with the label. */
export const fullyVerified = (label: Pick<SubmissionContent | LabelContent, 'nutrition' | 'diets'>) => ({
  nutrients: NUTRIENTS.filter((nutrient: Nutrient) => typeof label.nutrition[nutrient] === 'number'),
  ingredients: true,
  allergens: true,
  claims: label.diets.map((code) => ({ kind: 'diet' as const, code, status: 'verified' as const })),
});

/**
 * Everything that is already on sale, written straight through the repositories because a hundred
 * full reviews would make every reset slow. The database still refuses anything unverified.
 */
export async function seedLiveCatalogue(db: Db, now: Date): Promise<void> {
  const at = hoursBefore(now, LISTED_HOURS_AGO);
  const families = new Map(LIVE_VARIANTS.map(({ family }) => [family.key, family]));
  await seeding.insertRows(
    db,
    'catalogue.products',
    [...families.values()].map((family) => ({
      id: idOf.product(family.key),
      brandId: idOf.brand(family.brand),
      categoryId: idOf.category(family.category),
      nameEn: family.name[0],
      createdBySupplierId: idOf.supplier(family.sellers[0]),
      createdAt: at,
    })),
  );
  for (const variant of LIVE_VARIANTS) await publishVariant(db, variant, at);
}

async function publishVariant(db: Db, variant: VariantFixture, now: Date): Promise<void> {
  const { id: variantId, family } = variant;
  const label = originalLabel(variant);
  const labelId = originalLabelId(variant);
  const revisionId = idOf.revision(variant.key, 1);
  const evidenceId = idOf.evidence(labelId);
  const reviewerId = idOf.user('avery');
  const [supplier] = family.sellers;

  await submissions.createVariant(
    db,
    {
      id: variantId,
      productId: idOf.product(family.key),
      slug: variant.slug,
      gtin: label.gtin,
      optionEn: label.option,
      optionAr: label.optionAr,
      packQuantity: label.pack.quantity,
      packUnit: label.pack.unit,
    },
    now,
  );
  await saveLabel(db, { id: evidenceId, labelId, supplierId: idOf.supplier(supplier), label, at: now });
  await submissions.createRevision(db, {
    id: revisionId,
    variantId,
    revisionNo: 1,
    supplierId: idOf.supplier(supplier),
    source: 'manual',
    extractionJobId: null,
    evidenceIds: [evidenceId],
    facts: factsOf(label, family.summary[1]),
    now,
  });
  await submissions.recordVerification(db, {
    revisionId,
    evidenceId,
    reviewerId,
    now,
    ...fullyVerified(label),
  });
  await submissions.setRevisionStatus(db, {
    revisionId,
    status: 'approved',
    reviewerId,
    submittedAt: now,
    now,
  });
  await submissions.setRevisionStatus(db, { revisionId, status: 'published', publishedAt: now, now });
  await submissions.setVariantStatus(db, {
    variantId,
    status: 'published',
    publishedRevisionId: revisionId,
    now,
  });
  await seeding.insertRows(
    db,
    'catalogue.reviewDecisions',
    (['approved', 'published'] as const).map((outcome, index) => ({
      id: idOf.decision(variant.key, outcome),
      revisionId,
      outcome,
      decidedBy: reviewerId,
      decidedAt: new Date(now.getTime() + index * 60_000),
    })),
  );
}

/** One statement for all of them. Publishing a correction later replaces the words of that product. */
export async function seedSearch(db: Db): Promise<void> {
  const categories = new Map(CATEGORIES.map((category) => [category.code, category.name]));
  await seeding.insertRows(
    db,
    'catalogue.searchDocuments',
    LIVE_VARIANTS.map(({ id, family, option }) => ({
      variantId: id,
      content: searchDocument([
        ...family.name,
        ...option,
        ...BRANDS[family.brand],
        ...(categories.get(family.category) ?? []),
      ]),
    })),
  );
}

// Offers -----------------------------------------------------------------------------------------

interface StockException {
  readonly onHand?: number;
  readonly confirmedHoursAgo?: number;
  readonly isPaused?: boolean;
}
/** Offers that show something other than "enough, confirmed a moment ago". */
const EXCEPTIONS: Readonly<Record<string, StockException>> = {
  // The last ones, so that two customers can want the same thing.
  'tidewell/greek-yoghurt:vanilla-170': { onHand: 3 },
  'marrow-mint/halloumi:225': { onHand: 2 },
  'juniper/nut-protein-bar:peanut-55': { onHand: 4 },
  // Sold out.
  'tidewell/tuna-chunks:in-olive-oil-120': { onHand: 0 },
  'greywether/pancake-mix:500': { onHand: 0 },
  'marrow-mint/peeled-shrimp:400': { onHand: 0 },
  // Nobody has counted these for longer than three days, so they cannot be sold.
  'lantern-lentil/chickpea-flour:500': { confirmedHoursAgo: 96 },
  'lantern-lentil/roasted-edamame:120': { confirmedHoursAgo: 120 },
  // More than a day old: still on sale, but the supplier is asked to count again.
  'lantern-lentil/peanut-spread:340': { confirmedHoursAgo: 33 },
  'lantern-lentil/lentil-pasta:fusilli-250': { confirmedHoursAgo: 47 },
  // The supplier took a break from selling it.
  'tidewell/milk-powder:1000': { isPaused: true },
};

/** Between 24 and 103. Always the same for one offer, and different from its neighbours. */
const usualStock = (offer: string): number => 24 + (Number.parseInt(sha256(offer).slice(0, 6), 16) % 80);

export async function seedOffers(db: Db, now: Date): Promise<void> {
  const sellers = new Map(SUPPLIERS.map((supplier) => [supplier.key, supplier]));
  const known = new Set<string>();
  for (const { key, id: variantId, family, basePrice, label } of LIVE_VARIANTS) {
    for (const sellerKey of family.sellers) {
      const seller = sellers.get(sellerKey);
      if (!seller) throw new Error(`There is no fixture supplier called ${sellerKey}`);
      const name = `${sellerKey}/${key}`;
      const exception = EXCEPTIONS[name] ?? {};
      known.add(name);
      await offers.createOffer(db, {
        id: idOf.offer(sellerKey, key),
        supplierId: idOf.supplier(sellerKey),
        variantId,
        sku: `${sellerKey.slice(0, 3).toUpperCase()}-${label.gtin?.slice(-5)}`,
        // Prices end in a quarter of a dirham, as they would on a shelf.
        unitPriceMinor: Math.round(basePrice * seller.priceFactor * 4) * 25,
        minQuantity: seller.minQuantity,
        status: exception.isPaused ? 'paused' : 'active',
        onHand: exception.onHand ?? usualStock(name),
        stockSource: seller.stock.source,
        stockConfirmedAt:
          exception.confirmedHoursAgo === undefined
            ? confirmedAt(sellerKey, now)
            : hoursBefore(now, exception.confirmedHoursAgo),
        createdBy: null,
        now: hoursBefore(now, PRICED_HOURS_AGO),
      });
    }
  }
  const unknown = Object.keys(EXCEPTIONS).filter((name) => !known.has(name));
  if (unknown.length > 0) throw new Error(`No such offers: ${unknown.join(', ')}`);
}
