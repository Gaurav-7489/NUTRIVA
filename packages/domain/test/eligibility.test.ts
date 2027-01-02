import { describe, expect, it } from 'vitest';
import {
  checkOfferEligibility,
  DEMO_POLICIES,
  decideStockUpdate,
  documentHealth,
  type IneligibilityCode,
  type OfferFacts,
  outstandingDocuments,
  rankOffers,
  reliabilityScore,
  stockFreshness,
} from '../src/index.ts';

const now = new Date('2027-01-04T08:00:00Z');
const good: OfferFacts = {
  supplierStatus: 'active',
  supplierDocumentsCurrent: true,
  variantStatus: 'published',
  categoryPurchasable: true,
  offerStatus: 'active',
  priceValidFrom: new Date('2026-12-01T00:00:00Z'),
  priceValidUntil: null,
  availableQuantity: 20,
  stockFreshness: 'fresh',
  minQuantity: 2,
  maxQuantity: 10,
  storageClass: 'chilled',
  zoneLanes: ['ambient', 'chilled'],
};

describe('offer eligibility (OFF-01)', () => {
  it('accepts an offer that passes every rule', () => {
    expect(checkOfferEligibility(good, { quantity: 2, now })).toEqual({
      eligible: true,
      provisional: false,
      reasons: [],
    });
  });

  const failures: [IneligibilityCode, Partial<OfferFacts>, number?][] = [
    ['SUPPLIER_NOT_ACTIVE', { supplierStatus: 'suspended' }],
    ['SUPPLIER_DOCUMENTS_NOT_CURRENT', { supplierDocumentsCurrent: false }],
    ['PRODUCT_NOT_PUBLISHED', { variantStatus: 'suspended' }],
    ['CATEGORY_NOT_PURCHASABLE', { categoryPurchasable: false }],
    ['OFFER_NOT_ACTIVE', { offerStatus: 'paused' }],
    ['PRICE_NOT_VALID', { priceValidFrom: new Date('2027-02-01T00:00:00Z') }],
    ['PRICE_NOT_VALID', { priceValidUntil: now }],
    ['STOCK_NOT_CONFIRMED', { stockFreshness: 'stale' }],
    ['INSUFFICIENT_STOCK', { availableQuantity: 1 }],
    ['BELOW_MINIMUM_QUANTITY', {}, 1],
    ['ABOVE_MAXIMUM_QUANTITY', {}, 11],
    ['ZONE_NOT_COVERED', { zoneLanes: [] }],
    ['TEMPERATURE_NOT_COVERED', { zoneLanes: ['ambient'] }],
  ];
  it.each(failures)('reports %s', (code, change, quantity = 2) => {
    const result = checkOfferEligibility({ ...good, ...change }, { quantity, now });
    expect(result).toMatchObject({ eligible: false, reasons: [code] });
  });

  it('reports every failed rule at once', () => {
    const facts = { ...good, supplierStatus: 'suspended', stockFreshness: 'stale' } as const;
    expect(checkOfferEligibility(facts, { quantity: 2, now }).reasons).toEqual([
      'SUPPLIER_NOT_ACTIVE',
      'STOCK_NOT_CONFIRMED',
    ]);
  });

  it('stays provisional until an area is chosen', () => {
    expect(checkOfferEligibility({ ...good, zoneLanes: null }, { quantity: 2, now })).toMatchObject({
      eligible: true,
      provisional: true,
    });
  });
});

describe('stock updates (SUP-02)', () => {
  const at = (minutesAgo: number) => new Date(now.getTime() - minutesAgo * 60_000);
  it('ages from fresh to stale at the agreed limits', () => {
    const limit = { warnAfterMinutes: 60, expireAfterMinutes: 240 };
    expect(stockFreshness(at(59), now, limit)).toBe('fresh');
    expect(stockFreshness(at(60), now, limit)).toBe('ageing');
    expect(stockFreshness(at(240), now, limit)).toBe('stale');
  });

  it('ignores repeated and out-of-order supplier messages', () => {
    const current = { onHand: 8, sourceEventAt: at(10), externalEventId: 'evt-2' };
    expect(decideStockUpdate(current, { ...current, onHand: 50 })).toEqual({
      apply: false,
      reason: 'duplicate_event',
    });
    expect(
      decideStockUpdate(current, { onHand: 50, sourceEventAt: at(11), externalEventId: 'evt-1' }),
    ).toEqual({
      apply: false,
      reason: 'older_event',
    });
    expect(decideStockUpdate(current, { onHand: 5, sourceEventAt: at(1), externalEventId: null })).toEqual({
      apply: true,
    });
  });
});

describe('supplier documents', () => {
  const document = { kind: 'trade_licence', status: 'approved', expiresOn: '2027-01-04' } as const;
  it('counts a document through its expiry date', () => {
    expect(documentHealth(document, '2027-01-04', 30)).toBe('expiring');
    expect(documentHealth(document, '2027-01-05', 30)).toBe('expired');
    expect(documentHealth(document, '2026-12-01', 30)).toBe('approved');
    expect(documentHealth({ ...document, status: 'rejected' }, '2026-12-01', 30)).toBe('rejected');
  });

  it('asks for cold chain evidence only when a cold lane is offered', () => {
    const held = (['trade_licence', 'food_registration', 'supplier_agreement'] as const).map((kind) => ({
      ...document,
      kind,
    }));
    expect(outstandingDocuments(held, ['ambient'], '2027-01-04')).toEqual([]);
    expect(outstandingDocuments(held, ['ambient', 'frozen'], '2027-01-04')).toEqual([
      'cold_chain_validation',
    ]);
    expect(outstandingDocuments(held, ['ambient'], '2027-01-05')).toHaveLength(3);
  });
});

describe('ranking', () => {
  const policy = DEMO_POLICIES.ranking;
  const offer = (
    offerId: string,
    deliveredCostMinor: number,
    deliveryDays: number | null,
    reliability = 0.8,
  ) => ({
    offerId,
    deliveredCostMinor,
    deliveryDays,
    reliability,
  });

  it('weighs cost, speed and reliability as 45/30/25', () => {
    expect(policy.weights.cost + policy.weights.speed + policy.weights.reliability).toBe(1);
    const [only] = rankOffers([offer('a', 1_000, 1, 0.8)], policy);
    // 0.45 × 1 + 0.30 × (1 − 1/5) + 0.25 × 0.8
    expect(only?.score).toBe(0.89);
  });

  it('lets a slightly dearer but much faster offer win', () => {
    const ranked = rankOffers([offer('cheap', 2_000, 4), offer('fast', 2_100, 1)], policy);
    expect(ranked.map((entry) => entry.candidate.offerId)).toEqual(['fast', 'cheap']);
    expect(ranked[0]?.strengths).toContain('fastest');
    expect(ranked[1]?.strengths).toContain('lowest_cost');
  });

  it('breaks ties by stable ID whatever the input order', () => {
    const tied = [offer('c', 2_000, 2), offer('a', 2_000, 2), offer('b', 2_000, 2)];
    const order = (input: typeof tied) => rankOffers(input, policy).map((entry) => entry.candidate.offerId);
    expect(order(tied)).toEqual(['a', 'b', 'c']);
    expect(order([...tied].reverse())).toEqual(['a', 'b', 'c']);
  });

  it('sorts correctly when delivery has not been checked for any offer', () => {
    const ranked = rankOffers([offer('b', 2_000, null), offer('a', 2_000, null)], policy);
    expect(ranked.map((entry) => entry.candidate.offerId)).toEqual(['a', 'b']);
    expect(ranked[0]?.components.speed).toBe(0);
    expect(ranked[0]?.strengths).not.toContain('fastest');
  });

  it('starts a supplier without history at the neutral prior', () => {
    const { reliability } = DEMO_POLICIES;
    expect(reliabilityScore({ fulfilled: 0, failed: 0 }, reliability)).toBe(0.8);
    expect(reliabilityScore({ fulfilled: 1, failed: 0 }, reliability)).toBeLessThan(0.82);
    expect(reliabilityScore({ fulfilled: 0, failed: 1 }, reliability)).toBeGreaterThan(0.75);
    expect(reliabilityScore({ fulfilled: 980, failed: 20 }, reliability)).toBeCloseTo(0.976, 3);
  });
});
