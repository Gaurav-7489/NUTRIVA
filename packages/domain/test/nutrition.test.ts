import { describe, expect, it } from 'vitest';
import {
  type NutritionFact,
  type PackFacts,
  perHundred,
  perPack,
  perServing,
  pricePerTenGramsProtein,
} from '../src/index.ts';

const fact = (
  value: number | null,
  basis: NutritionFact['basis'],
  status: NutritionFact['status'] = 'verified',
) => ({ value, basis, status }) as const;

const bar: PackFacts = {
  packQuantity: 240,
  packUnit: 'g',
  servingSize: 60,
  servingUnit: 'g',
  servingsPerPack: 4,
};
const shake: PackFacts = {
  packQuantity: 330,
  packUnit: 'ml',
  servingSize: 330,
  servingUnit: 'ml',
  servingsPerPack: 1,
};

describe('nutrition normalisation (CMP-01)', () => {
  it('converts between serving, 100 g and pack', () => {
    expect(perHundred(fact(20, 'per_serving'), bar, 'g')).toEqual({ value: 33.33, reason: null });
    expect(perServing(fact(33.3, 'per_100g'), bar)).toEqual({ value: 19.98, reason: null });
    expect(perPack(fact(20, 'per_serving'), bar)).toEqual({ value: 80, reason: null });
    expect(perPack(fact(33.3, 'per_100g'), bar)).toEqual({ value: 79.92, reason: null });
  });

  it('never turns millilitres into grams or the reverse', () => {
    expect(perHundred(fact(25, 'per_serving'), shake, 'g')).toEqual({ value: null, reason: 'UNIT_MISMATCH' });
    expect(perHundred(fact(8, 'per_100ml'), shake, 'g')).toEqual({ value: null, reason: 'UNIT_MISMATCH' });
    expect(perServing(fact(8, 'per_100g'), shake)).toEqual({ value: null, reason: 'UNIT_MISMATCH' });
    expect(perPack(fact(8, 'per_100g'), shake)).toEqual({ value: null, reason: 'UNIT_MISMATCH' });
    expect(perHundred(fact(8, 'per_100ml'), shake, 'ml')).toEqual({ value: 8, reason: null });
  });

  it('keeps a missing value missing and a real zero real (CAT-02)', () => {
    expect(perServing(undefined, bar)).toEqual({ value: null, reason: 'NOT_DECLARED' });
    expect(perServing(fact(null, 'per_serving'), bar)).toEqual({ value: null, reason: 'NOT_DECLARED' });
    expect(perServing(fact(0, 'per_serving'), bar)).toEqual({ value: 0, reason: null });
  });

  it('withholds values nobody has verified', () => {
    for (const status of ['unverified', 'rejected'] as const) {
      expect(perServing(fact(20, 'per_serving', status), bar)).toEqual({
        value: null,
        reason: 'NOT_VERIFIED',
      });
    }
  });

  it('says so when the serving is unknown', () => {
    const noServing = { ...bar, servingSize: null, servingUnit: null, servingsPerPack: null };
    expect(perHundred(fact(20, 'per_serving'), noServing, 'g').reason).toBe('SERVING_UNKNOWN');
    expect(perServing(fact(20, 'per_100g'), noServing).reason).toBe('SERVING_UNKNOWN');
    expect(perPack(fact(20, 'per_serving'), noServing).reason).toBe('SERVING_UNKNOWN');
    // The pack weight alone is enough when the label states a value per 100 g.
    expect(perPack(fact(20, 'per_100g'), noServing)).toEqual({ value: 48, reason: null });
  });
});

describe('price per 10 g of protein (CMP-01)', () => {
  it('divides the price by all the verified protein in the pack', () => {
    // AED 24.00 for 80 g of protein is AED 3.00 for every 10 g.
    expect(pricePerTenGramsProtein(2_400, fact(20, 'per_serving'), bar)).toEqual({
      value: 300,
      reason: null,
    });
  });

  it('is unavailable, not zero or infinite, when protein is zero, missing or unverified', () => {
    expect(pricePerTenGramsProtein(2_400, fact(0, 'per_serving'), bar).reason).toBe('ZERO_VALUE');
    expect(pricePerTenGramsProtein(2_400, fact(null, 'per_serving'), bar).reason).toBe('NOT_DECLARED');
    expect(pricePerTenGramsProtein(2_400, fact(20, 'per_serving', 'unverified'), bar).reason).toBe(
      'NOT_VERIFIED',
    );
    expect(pricePerTenGramsProtein(2_400, fact(20, 'per_100g'), shake).reason).toBe('UNIT_MISMATCH');
  });
});
