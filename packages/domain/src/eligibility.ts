import type { StockFreshness } from './freshness.ts';
import type { OfferStatus, StorageClass, SupplierStatus, VariantStatus } from './vocabulary.ts';

export const INELIGIBILITY_CODES = [
  'SUPPLIER_NOT_ACTIVE',
  'SUPPLIER_DOCUMENTS_NOT_CURRENT',
  'PRODUCT_NOT_PUBLISHED',
  'CATEGORY_NOT_PURCHASABLE',
  'OFFER_NOT_ACTIVE',
  'PRICE_NOT_VALID',
  'STOCK_NOT_CONFIRMED',
  'INSUFFICIENT_STOCK',
  'BELOW_MINIMUM_QUANTITY',
  'ABOVE_MAXIMUM_QUANTITY',
  'ZONE_NOT_COVERED',
  'TEMPERATURE_NOT_COVERED',
] as const;
export type IneligibilityCode = (typeof INELIGIBILITY_CODES)[number];

export interface OfferFacts {
  readonly supplierStatus: SupplierStatus;
  readonly supplierDocumentsCurrent: boolean;
  readonly variantStatus: VariantStatus;
  readonly categoryPurchasable: boolean;
  readonly offerStatus: OfferStatus;
  readonly priceValidFrom: Date;
  readonly priceValidUntil: Date | null;
  readonly availableQuantity: number;
  readonly stockFreshness: StockFreshness;
  readonly minQuantity: number;
  readonly maxQuantity: number | null;
  readonly storageClass: StorageClass;
  /** Temperature lanes the supplier delivers to the chosen zone. `null` when no zone is chosen. */
  readonly zoneLanes: readonly StorageClass[] | null;
}

export interface EligibilityResult {
  readonly eligible: boolean;
  /** True when delivery was not checked because the customer has not chosen an area yet. */
  readonly provisional: boolean;
  readonly reasons: readonly IneligibilityCode[];
}

/** Hard filters. Every failed rule is reported so people can see exactly what to fix. */
export function checkOfferEligibility(
  offer: OfferFacts,
  request: { readonly quantity: number; readonly now: Date },
): EligibilityResult {
  const reasons: IneligibilityCode[] = [];
  const failWhen = (failed: boolean, code: IneligibilityCode) => {
    if (failed) reasons.push(code);
  };

  failWhen(offer.supplierStatus !== 'active', 'SUPPLIER_NOT_ACTIVE');
  failWhen(!offer.supplierDocumentsCurrent, 'SUPPLIER_DOCUMENTS_NOT_CURRENT');
  failWhen(offer.variantStatus !== 'published', 'PRODUCT_NOT_PUBLISHED');
  failWhen(!offer.categoryPurchasable, 'CATEGORY_NOT_PURCHASABLE');
  failWhen(offer.offerStatus !== 'active', 'OFFER_NOT_ACTIVE');
  failWhen(
    offer.priceValidFrom > request.now ||
      (offer.priceValidUntil !== null && offer.priceValidUntil <= request.now),
    'PRICE_NOT_VALID',
  );
  failWhen(offer.stockFreshness === 'stale', 'STOCK_NOT_CONFIRMED');
  failWhen(offer.availableQuantity < request.quantity, 'INSUFFICIENT_STOCK');
  failWhen(request.quantity < offer.minQuantity, 'BELOW_MINIMUM_QUANTITY');
  failWhen(offer.maxQuantity !== null && request.quantity > offer.maxQuantity, 'ABOVE_MAXIMUM_QUANTITY');
  if (offer.zoneLanes !== null) {
    if (offer.zoneLanes.length === 0) reasons.push('ZONE_NOT_COVERED');
    else failWhen(!offer.zoneLanes.includes(offer.storageClass), 'TEMPERATURE_NOT_COVERED');
  }
  return { eligible: reasons.length === 0, provisional: offer.zoneLanes === null, reasons };
}
