import { describe, expect, it } from 'vitest';
import {
  divideRounded,
  includedTaxMinor,
  lineTotalMinor,
  MoneyError,
  shareMinor,
  sumMinor,
} from '../src/index.ts';

describe('money', () => {
  it('adds and multiplies whole minor units only', () => {
    expect(sumMinor([1999, 1, 0])).toBe(2000);
    expect(lineTotalMinor(1_850, 3)).toBe(5_550);
    expect(sumMinor([])).toBe(0);
  });

  it.each([0.1, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])(
    'refuses %s as an amount',
    (amount) => {
      expect(() => sumMinor([amount])).toThrow(MoneyError);
    },
  );

  it.each([0, -1, 1.5])('refuses a quantity of %s', (quantity) => {
    expect(() => lineTotalMinor(100, quantity)).toThrow(MoneyError);
  });

  it('refuses a total that can no longer be represented exactly', () => {
    expect(() => sumMinor([Number.MAX_SAFE_INTEGER, 1])).toThrow(MoneyError);
  });

  it('rounds halves away from zero, in both directions', () => {
    expect(divideRounded(5, 2)).toBe(3);
    expect(divideRounded(-5, 2)).toBe(-3);
    expect(divideRounded(4, 3)).toBe(1);
    expect(Object.is(divideRounded(-1, 3), 0)).toBe(true);
    expect(() => divideRounded(1, 0)).toThrow(MoneyError);
  });

  it('avoids the binary fraction error that floating point makes', () => {
    // 1.005 × 100 is 100.49999999999999 in floating point, which would round down to 100.
    expect(Math.round(1.005 * 100)).toBe(100);
    expect(divideRounded(1_005 * 100, 1_000)).toBe(101);
  });

  it('takes a percentage share in basis points', () => {
    expect(shareMinor(12_345, 1_000)).toBe(1_235);
    expect(shareMinor(0, 1_000)).toBe(0);
  });

  it('extracts the tax already inside a total', () => {
    expect(includedTaxMinor(10_500, 500)).toBe(500);
    expect(includedTaxMinor(9_999, 500)).toBe(476);
    expect(includedTaxMinor(9_999, 0)).toBe(0);
  });
});
