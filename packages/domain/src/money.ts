/**
 * Money is an integer count of minor units (fils) with an ISO currency. Nothing in the system
 * stores or adds fractional currency values.
 */

export const CURRENCY = 'AED';
export type CurrencyCode = typeof CURRENCY;
export const MINOR_PER_MAJOR = 100;

export interface Money {
  readonly amountMinor: number;
  readonly currency: CurrencyCode;
}

export class MoneyError extends Error {
  override readonly name = 'MoneyError';
}

/** Rejects fractions, NaN, infinities and values too large to add safely. */
export function assertMinor(amountMinor: number, label = 'amount'): number {
  if (!Number.isSafeInteger(amountMinor)) {
    throw new MoneyError(`${label} must be a whole number of minor units, received ${amountMinor}`);
  }
  return amountMinor;
}

export function money(amountMinor: number): Money {
  return { amountMinor: assertMinor(amountMinor), currency: CURRENCY };
}

export function sumMinor(amounts: Iterable<number>): number {
  let total = 0;
  for (const amount of amounts) total += assertMinor(amount);
  return assertMinor(total, 'total');
}

export function lineTotalMinor(unitPriceMinor: number, quantity: number): number {
  assertMinor(unitPriceMinor, 'unit price');
  if (!Number.isSafeInteger(quantity) || quantity < 1) {
    throw new MoneyError(`quantity must be a positive whole number, received ${quantity}`);
  }
  return assertMinor(unitPriceMinor * quantity, 'line total');
}

/** Divides with halves rounded away from zero. Integer arithmetic, so no binary fractions leak in. */
export function divideRounded(numerator: number, denominator: number): number {
  assertMinor(numerator, 'numerator');
  assertMinor(denominator, 'denominator');
  if (denominator <= 0) throw new MoneyError('denominator must be positive');
  const sign = numerator < 0 ? -1 : 1;
  const magnitude = Math.abs(numerator);
  const quotient = Math.floor(magnitude / denominator);
  const remainder = magnitude % denominator;
  const rounded = remainder * 2 >= denominator ? quotient + 1 : quotient;
  return rounded === 0 ? 0 : sign * rounded;
}

/** Share of an amount in basis points: 1500 bps is 15%. */
export function shareMinor(amountMinor: number, basisPoints: number): number {
  return divideRounded(assertMinor(amountMinor) * assertMinor(basisPoints, 'rate'), 10_000);
}

/** The tax already contained in a tax-inclusive total. */
export function includedTaxMinor(totalMinor: number, rateBasisPoints: number): number {
  return divideRounded(
    assertMinor(totalMinor) * assertMinor(rateBasisPoints, 'rate'),
    10_000 + rateBasisPoints,
  );
}
