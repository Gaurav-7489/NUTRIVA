export interface PerformanceRecord {
  /** Supplier orders that reached the customer. */
  readonly fulfilled: number;
  /** Supplier orders the supplier rejected, cancelled or failed to deliver. */
  readonly failed: number;
}

export interface ReliabilityPolicy {
  readonly prior: number;
  /** How many imaginary orders the prior counts for. */
  readonly priorWeight: number;
}

/**
 * Fulfilment rate pulled towards a neutral prior. A new supplier starts at the prior instead of at
 * 0 or 1, so one early success or failure cannot decide its ranking.
 */
export function reliabilityScore(record: PerformanceRecord, policy: ReliabilityPolicy): number {
  const observed = record.fulfilled + record.failed;
  return (policy.prior * policy.priorWeight + record.fulfilled) / (policy.priorWeight + observed);
}
