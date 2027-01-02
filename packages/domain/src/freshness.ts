import type { StockSource } from './vocabulary.ts';

export type StockFreshness = 'fresh' | 'ageing' | 'stale';

/** Limits come from each supplier's agreement. There is no universal value in production. */
export interface FreshnessLimit {
  readonly warnAfterMinutes: number;
  readonly expireAfterMinutes: number;
}
export type FreshnessPolicy = Readonly<Record<StockSource, FreshnessLimit>>;

export function stockFreshness(confirmedAt: Date, now: Date, limit: FreshnessLimit): StockFreshness {
  const ageMinutes = (now.getTime() - confirmedAt.getTime()) / 60_000;
  if (ageMinutes >= limit.expireAfterMinutes) return 'stale';
  if (ageMinutes >= limit.warnAfterMinutes) return 'ageing';
  return 'fresh';
}

export interface StockSnapshot {
  readonly onHand: number;
  /** When the supplier's own system recorded the quantity, not when we received it. */
  readonly sourceEventAt: Date;
  readonly externalEventId: string | null;
}

export type StockUpdateDecision =
  { apply: true } | { apply: false; reason: 'duplicate_event' | 'older_event' };

/** A late or repeated message from a supplier must never overwrite newer information. */
export function decideStockUpdate(current: StockSnapshot, incoming: StockSnapshot): StockUpdateDecision {
  if (incoming.externalEventId !== null && incoming.externalEventId === current.externalEventId) {
    return { apply: false, reason: 'duplicate_event' };
  }
  if (incoming.sourceEventAt.getTime() < current.sourceEventAt.getTime()) {
    return { apply: false, reason: 'older_event' };
  }
  return { apply: true };
}

export function availableStock(onHand: number, reserved: number): number {
  return Math.max(0, onHand - reserved);
}

export const STOCK_LEVELS = ['in_stock', 'low_stock', 'not_confirmed', 'out_of_stock'] as const;
export type StockLevel = (typeof STOCK_LEVELS)[number];
const LOW_STOCK = 5;

/** What shoppers may know. Exact quantities stay between the supplier and NUTRIVA. */
export function stockLevel(available: number, freshness: StockFreshness): StockLevel {
  if (available <= 0) return 'out_of_stock';
  if (freshness === 'stale') return 'not_confirmed';
  return available <= LOW_STOCK ? 'low_stock' : 'in_stock';
}
