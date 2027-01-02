import type { FreshnessPolicy } from './freshness.ts';
import type { RankingPolicy } from './ranking.ts';
import type { ReliabilityPolicy } from './reliability.ts';

/** Everything the business may tune without a code change. Each order records the version it used. */
export interface CommercePolicies {
  readonly version: string;
  readonly ranking: RankingPolicy;
  readonly reliability: ReliabilityPolicy;
  readonly freshness: FreshnessPolicy;
  readonly quoteTtlMinutes: number;
  readonly acceptWithinMinutes: number;
  readonly autoCompleteAfterHours: number;
  readonly documentWarningDays: number;
  readonly taxRateBasisPoints: number;
  readonly termsVersion: string;
}

/**
 * ILLUSTRATIVE VALUES for the demo. None of them is an agreed commercial, legal or tax term. Real
 * values come from supplier agreements and advisers, and other runtime modes must supply their own.
 */
export const DEMO_POLICIES: CommercePolicies = {
  version: 'demo-policy-1',
  ranking: {
    version: 'demo-rank-1',
    weights: { cost: 0.45, speed: 0.3, reliability: 0.25 },
    speedHorizonDays: 5,
  },
  reliability: { prior: 0.8, priorWeight: 20 },
  freshness: {
    manual: { warnAfterMinutes: 24 * 60, expireAfterMinutes: 72 * 60 },
    import: { warnAfterMinutes: 24 * 60, expireAfterMinutes: 72 * 60 },
    simulated_feed: { warnAfterMinutes: 60, expireAfterMinutes: 4 * 60 },
  },
  quoteTtlMinutes: 15,
  acceptWithinMinutes: 4 * 60,
  autoCompleteAfterHours: 48,
  documentWarningDays: 30,
  taxRateBasisPoints: 500,
  termsVersion: 'demo-terms-1',
};
