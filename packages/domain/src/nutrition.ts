import { divideRounded } from './money.ts';
import type { FactStatus, MeasureUnit, NutritionBasis } from './vocabulary.ts';

/** One nutrient as stated by the evidence. `value: null` means the evidence does not state it. */
export interface NutritionFact {
  readonly value: number | null;
  readonly basis: NutritionBasis;
  readonly status: FactStatus;
}

export interface PackFacts {
  readonly packQuantity: number;
  readonly packUnit: MeasureUnit;
  readonly servingSize: number | null;
  readonly servingUnit: MeasureUnit | null;
  readonly servingsPerPack: number | null;
}

export const UNAVAILABLE_REASONS = [
  'NOT_DECLARED',
  'NOT_VERIFIED',
  'SERVING_UNKNOWN',
  'UNIT_MISMATCH',
  'ZERO_VALUE',
  /** Nobody can sell the product right now, so nothing can be worked out from its price. */
  'NO_PRICE',
] as const;
export type UnavailableReason = (typeof UNAVAILABLE_REASONS)[number];

/** A number we can stand behind, or the reason there is none. Never a silent zero. */
export type Measured = { value: number; reason: null } | { value: null; reason: UnavailableReason };

const known = (value: number): Measured => ({ value, reason: null });
const unknown = (reason: UnavailableReason): Measured => ({ value: null, reason });

export function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON * Math.sign(value)) * factor) / factor;
}

function verifiedValue(fact: NutritionFact | undefined): Measured {
  if (!fact || fact.value === null) return unknown('NOT_DECLARED');
  if (fact.status !== 'verified') return unknown('NOT_VERIFIED');
  return known(fact.value);
}

const unitOfBasis = { per_100g: 'g', per_100ml: 'ml' } as const;

/** Value for one serving. Grams and millilitres are never converted into each other. */
export function perServing(fact: NutritionFact | undefined, pack: PackFacts): Measured {
  const stated = verifiedValue(fact);
  if (stated.value === null || !fact) return stated;
  if (fact.basis === 'per_serving') return known(stated.value);
  if (pack.servingSize === null || pack.servingUnit === null) return unknown('SERVING_UNKNOWN');
  if (pack.servingUnit !== unitOfBasis[fact.basis]) return unknown('UNIT_MISMATCH');
  return known(roundTo((stated.value * pack.servingSize) / 100, 2));
}

/** Value per 100 g, or per 100 ml for liquids. `unit` says which one was asked for. */
export function perHundred(fact: NutritionFact | undefined, pack: PackFacts, unit: MeasureUnit): Measured {
  const stated = verifiedValue(fact);
  if (stated.value === null || !fact) return stated;
  if (fact.basis !== 'per_serving') {
    return unitOfBasis[fact.basis] === unit ? known(stated.value) : unknown('UNIT_MISMATCH');
  }
  if (pack.servingSize === null || pack.servingUnit === null || pack.servingSize <= 0) {
    return unknown('SERVING_UNKNOWN');
  }
  if (pack.servingUnit !== unit) return unknown('UNIT_MISMATCH');
  return known(roundTo((stated.value * 100) / pack.servingSize, 2));
}

/** Total in the whole pack. Uses the basis the label states, so no value is converted twice. */
export function perPack(fact: NutritionFact | undefined, pack: PackFacts): Measured {
  const stated = verifiedValue(fact);
  if (stated.value === null || !fact) return stated;
  if (fact.basis === 'per_serving') {
    if (pack.servingsPerPack === null || pack.servingsPerPack <= 0) return unknown('SERVING_UNKNOWN');
    return known(roundTo(stated.value * pack.servingsPerPack, 2));
  }
  if (pack.packUnit !== unitOfBasis[fact.basis]) return unknown('UNIT_MISMATCH');
  return known(roundTo((stated.value * pack.packQuantity) / 100, 2));
}

/**
 * Product price for every 10 g of verified protein, in minor units:
 * `price × 10 ÷ total verified protein in the pack`. Delivery is deliberately not included.
 */
export function pricePerTenGramsProtein(
  priceMinor: number | null,
  protein: NutritionFact | undefined,
  pack: PackFacts,
): Measured {
  const total = perPack(protein, pack);
  if (total.value === null) return total;
  if (total.value <= 0) return unknown('ZERO_VALUE');
  if (priceMinor === null) return unknown('NO_PRICE');
  // Protein is carried as hundredths of a gram so the division stays in integers.
  return known(divideRounded(priceMinor * 1_000, Math.round(total.value * 100)));
}
