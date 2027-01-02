import type { BasketPlan } from './basket.ts';
import { includedTaxMinor } from './money.ts';

export interface QuoteTotals {
  readonly itemsMinor: number;
  readonly deliveryMinor: number;
  readonly totalMinor: number;
  /** Tax already inside `totalMinor`. Shown for information, never added again. */
  readonly includedTaxMinor: number;
  readonly taxRateBasisPoints: number;
}

export function quoteTotals(plan: BasketPlan, taxRateBasisPoints: number): QuoteTotals {
  return {
    itemsMinor: plan.itemsMinor,
    deliveryMinor: plan.deliveryMinor,
    totalMinor: plan.totalMinor,
    includedTaxMinor: includedTaxMinor(plan.totalMinor, taxRateBasisPoints),
    taxRateBasisPoints,
  };
}

/** The parts of a quote a customer agreed to. */
export interface AgreedTerms {
  readonly totalMinor: number;
  readonly shipments: ReadonlyArray<{
    readonly key: string;
    readonly deliveryMinor: number;
    readonly window: { readonly earliest: string; readonly latest: string };
    readonly lines: ReadonlyArray<{
      readonly lineId: string;
      readonly offerId: string;
      readonly quantity: number;
      readonly unitPriceMinor: number;
    }>;
  }>;
}

export const QUOTE_CHANGE_CODES = [
  'LINE_REMOVED',
  'LINE_ADDED',
  'QUANTITY_CHANGED',
  'OFFER_CHANGED',
  'PRICE_CHANGED',
  'DELIVERY_FEE_CHANGED',
  'DELIVERY_DATE_CHANGED',
  'TOTAL_CHANGED',
] as const;
export type QuoteChangeCode = (typeof QUOTE_CHANGE_CODES)[number];

export interface QuoteChange {
  readonly code: QuoteChangeCode;
  /** A cart line ID or a shipment key. `null` for the total. */
  readonly subject: string | null;
  readonly before: string | number | null;
  readonly after: string | number | null;
}

/** Everything that differs from what the customer agreed to. Empty means it is safe to confirm. */
export function quoteChanges(agreed: AgreedTerms, current: AgreedTerms): QuoteChange[] {
  const changes: QuoteChange[] = [];
  const add = (
    code: QuoteChangeCode,
    subject: string | null,
    before: string | number | null,
    after: string | number | null,
  ) => changes.push({ code, subject, before, after });

  const linesOf = (terms: AgreedTerms) =>
    new Map(
      terms.shipments.flatMap((shipment) => shipment.lines.map((line) => [line.lineId, line] as const)),
    );
  const oldLines = linesOf(agreed);
  const newLines = linesOf(current);
  for (const [lineId, before] of oldLines) {
    const after = newLines.get(lineId);
    if (!after) {
      add('LINE_REMOVED', lineId, before.quantity, null);
      continue;
    }
    if (after.quantity !== before.quantity) add('QUANTITY_CHANGED', lineId, before.quantity, after.quantity);
    if (after.offerId !== before.offerId) add('OFFER_CHANGED', lineId, before.offerId, after.offerId);
    if (after.unitPriceMinor !== before.unitPriceMinor) {
      add('PRICE_CHANGED', lineId, before.unitPriceMinor, after.unitPriceMinor);
    }
  }
  for (const [lineId, after] of newLines) {
    if (!oldLines.has(lineId)) add('LINE_ADDED', lineId, null, after.quantity);
  }

  const newShipments = new Map(current.shipments.map((shipment) => [shipment.key, shipment]));
  for (const before of agreed.shipments) {
    const after = newShipments.get(before.key);
    if (!after) continue;
    if (after.deliveryMinor !== before.deliveryMinor) {
      add('DELIVERY_FEE_CHANGED', before.key, before.deliveryMinor, after.deliveryMinor);
    }
    if (after.window.earliest !== before.window.earliest || after.window.latest !== before.window.latest) {
      add('DELIVERY_DATE_CHANGED', before.key, before.window.latest, after.window.latest);
    }
  }
  if (agreed.totalMinor !== current.totalMinor) {
    add('TOTAL_CHANGED', null, agreed.totalMinor, current.totalMinor);
  }
  return changes;
}
