import { roundTo } from './nutrition.ts';

export interface RankingPolicy {
  readonly version: string;
  readonly weights: { readonly cost: number; readonly speed: number; readonly reliability: number };
  /** A delivery this many days away, or later, earns no speed credit. */
  readonly speedHorizonDays: number;
}

/**
 * What ranking may see. Commission and supplier plan are absent on purpose: an offer cannot be
 * promoted because it earns NUTRIVA more.
 */
export interface RankingCandidate {
  readonly offerId: string;
  /** Items plus delivery for this request. Items only when no zone is chosen. */
  readonly deliveredCostMinor: number;
  /** Days until the latest promised date. `null` when delivery has not been checked. */
  readonly deliveryDays: number | null;
  readonly reliability: number;
}

export interface RankedOffer<Candidate extends RankingCandidate = RankingCandidate> {
  readonly candidate: Candidate;
  readonly rank: number;
  readonly score: number;
  readonly components: { readonly cost: number; readonly speed: number; readonly reliability: number };
  readonly strengths: readonly RankingStrength[];
}

export const RANKING_STRENGTHS = ['lowest_cost', 'fastest', 'most_reliable'] as const;
export type RankingStrength = (typeof RANKING_STRENGTHS)[number];

export function rankOffers<Candidate extends RankingCandidate>(
  candidates: readonly Candidate[],
  policy: RankingPolicy,
): RankedOffer<Candidate>[] {
  if (candidates.length === 0) return [];
  const lowestCost = Math.min(...candidates.map((entry) => entry.deliveredCostMinor));
  const daysOf = (entry: Candidate) => entry.deliveryDays ?? Number.POSITIVE_INFINITY;
  const fewestDays = Math.min(...candidates.map(daysOf));
  const bestReliability = Math.max(...candidates.map((entry) => entry.reliability));
  const { weights, speedHorizonDays } = policy;

  const scored = candidates.map((candidate) => {
    const cost = candidate.deliveredCostMinor <= 0 ? 1 : lowestCost / candidate.deliveredCostMinor;
    const speed =
      candidate.deliveryDays === null ? 0 : Math.max(0, 1 - candidate.deliveryDays / speedHorizonDays);
    const { reliability } = candidate;
    const score = cost * weights.cost + speed * weights.speed + reliability * weights.reliability;
    const strengths: RankingStrength[] = [];
    if (candidates.length > 1) {
      if (candidate.deliveredCostMinor === lowestCost) strengths.push('lowest_cost');
      if (candidate.deliveryDays !== null && candidate.deliveryDays === fewestDays) strengths.push('fastest');
      if (candidate.reliability === bestReliability) strengths.push('most_reliable');
    }
    return {
      candidate,
      score: roundTo(score, 4),
      components: { cost: roundTo(cost, 4), speed: roundTo(speed, 4), reliability: roundTo(reliability, 4) },
      strengths,
    };
  });

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      a.candidate.deliveredCostMinor - b.candidate.deliveredCostMinor ||
      compareNumbers(daysOf(a.candidate), daysOf(b.candidate)) ||
      compareText(a.candidate.offerId, b.candidate.offerId),
  );
  return scored.map((entry, index) => ({ ...entry, rank: index + 1 }));
}

/** Subtraction would turn two infinities into NaN and break the sort. */
function compareNumbers(a: number, b: number): number {
  return a === b ? 0 : a < b ? -1 : 1;
}

/** Byte order rather than locale order, so the tie-break never depends on the machine. */
export function compareText(a: string, b: string): number {
  return a === b ? 0 : a < b ? -1 : 1;
}
