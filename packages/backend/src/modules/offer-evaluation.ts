import { offers, suppliers } from '@nutriva/db';
import {
  availableStock,
  checkOfferEligibility,
  daysBetween,
  deliveryWindow,
  type EligibilityResult,
  lineTotalMinor,
  marketDate,
  outstandingDocuments,
  type RankedOffer,
  rankOffers,
  reliabilityScore,
  type ShipmentTerms,
  type StockFreshness,
  stockFreshness,
} from '@nutriva/domain';
import type { Context } from '../context.ts';

export interface EvaluatedOffer {
  readonly offerId: string;
  readonly record: offers.OfferRecord;
  readonly available: number;
  readonly freshness: StockFreshness;
  /** Delivery terms in the chosen zone. Null when no zone is chosen or this lane is not served. */
  readonly terms: ShipmentTerms | null;
  readonly reliability: number;
  check(quantity: number): EligibilityResult;
}

/**
 * Loads offers together with every fact the eligibility rules need. All buying decisions, from a
 * product card to the final confirmation, go through here, so they cannot disagree.
 */
export async function evaluateOffers(
  context: Context,
  selection: offers.OfferSelection,
  zoneId: string | null,
): Promise<EvaluatedOffer[]> {
  const { db, now, policies } = context;
  const records = await offers.loadOffers(db, selection, zoneId);
  const supplierIds = records.map((record) => record.supplierId);
  const documents = await suppliers.loadDocuments(db, supplierIds);
  const performance = await offers.loadPerformance(db, supplierIds);
  const today = marketDate(now);

  return records.map((record) => {
    const available = availableStock(record.onHand, record.reserved);
    const freshness = stockFreshness(record.sourceEventAt, now, policies.freshness[record.stockSource]);
    // Only the documents this temperature lane needs. An expired cold-chain certificate must not
    // stop a supplier from selling biscuits.
    const held = documents.get(record.supplierId) ?? [];
    const missing = outstandingDocuments(held, [record.storageClass], today);
    return {
      offerId: record.offerId,
      record,
      available,
      freshness,
      terms: readTerms(record, now),
      reliability: reliabilityScore(
        performance.get(record.supplierId) ?? { fulfilled: 0, failed: 0 },
        policies.reliability,
      ),
      check: (quantity: number) =>
        checkOfferEligibility(
          {
            supplierStatus: record.supplierStatus,
            supplierDocumentsCurrent: missing.length === 0,
            variantStatus: record.variantStatus,
            categoryPurchasable: record.categoryPurchasable,
            offerStatus: record.offerStatus,
            priceValidFrom: record.priceValidFrom,
            priceValidUntil: record.priceValidUntil,
            availableQuantity: available,
            stockFreshness: freshness,
            minQuantity: record.minQuantity,
            maxQuantity: record.maxQuantity,
            storageClass: record.storageClass,
            zoneLanes: zoneId ? record.zoneLanes : null,
          },
          { quantity, now },
        ),
    };
  });
}

function readTerms(record: offers.OfferRecord, now: Date): ShipmentTerms | null {
  const { feeMinor, cutoffHour, closedWeekdays, leadDaysMin, leadDaysMax } = record;
  const isComplete =
    feeMinor !== null &&
    cutoffHour !== null &&
    closedWeekdays &&
    leadDaysMin !== null &&
    leadDaysMax !== null;
  if (!isComplete) return null;
  return {
    feeMinor,
    freeOverMinor: record.freeOverMinor,
    minimumOrderMinor: record.minimumOrderMinor ?? 0,
    window: deliveryWindow(now, { cutoffHour, closedWeekdays, leadDaysMin, leadDaysMax }),
  };
}

/** Items plus delivery when this offer is bought on its own. Items only until a zone is chosen. */
export function deliveredCostMinor(offer: EvaluatedOffer, quantity: number): number {
  const items = lineTotalMinor(offer.record.unitPriceMinor, quantity);
  if (!offer.terms) return items;
  const { feeMinor, freeOverMinor } = offer.terms;
  return freeOverMinor !== null && items >= freeOverMinor ? items : items + feeMinor;
}

export interface OfferRanking {
  /** The quantity every offer was compared at. */
  readonly quantity: number;
  /** Eligible offers, best first. */
  readonly ranked: ReadonlyArray<RankedOffer & { readonly offer: EvaluatedOffer }>;
}

/**
 * Ranks the eligible offers of one variant. Without a quantity it uses the smallest one that
 * somebody will actually sell, which is also what a product card shows.
 */
export function rankVariantOffers(
  context: Context,
  candidates: readonly EvaluatedOffer[],
  requestedQuantity: number | null,
): OfferRanking {
  const sellable = candidates.filter((offer) => offer.check(offer.record.minQuantity).eligible);
  const smallest = Math.min(...sellable.map((offer) => offer.record.minQuantity));
  const quantity = requestedQuantity ?? (sellable.length > 0 ? smallest : 1);
  const today = marketDate(context.now);
  const byId = new Map(candidates.map((offer) => [offer.offerId, offer]));
  const ranked = rankOffers(
    candidates
      .filter((offer) => offer.check(quantity).eligible)
      .map((offer) => ({
        offerId: offer.offerId,
        deliveredCostMinor: deliveredCostMinor(offer, quantity),
        deliveryDays: offer.terms ? daysBetween(today, offer.terms.window.latest) : null,
        reliability: offer.reliability,
      })),
    context.policies.ranking,
  );
  return {
    quantity,
    ranked: ranked.map((entry) => ({ ...entry, offer: byId.get(entry.candidate.offerId) as EvaluatedOffer })),
  };
}
