import { describe, expect, it } from 'vitest';
import {
  type BasketLine,
  type BasketOption,
  type BasketPlan,
  type BasketStrategy,
  deliveryWindow,
  planBasket,
  quoteChanges,
  quoteTotals,
  type ShipmentTerms,
  shipmentKey,
} from '../src/index.ts';

const terms = (feeMinor: number, latest: string, extra: Partial<ShipmentTerms> = {}): ShipmentTerms => ({
  feeMinor,
  freeOverMinor: null,
  minimumOrderMinor: 0,
  window: { earliest: latest, latest },
  ...extra,
});
const option = (
  offerId: string,
  supplierId: string,
  unitPriceMinor: number,
  extra: Partial<BasketOption> = {},
) => ({
  offerId,
  supplierId,
  lane: 'ambient' as const,
  unitPriceMinor,
  availableQuantity: 50,
  ...extra,
});

/**
 * Supplier A is cheapest for each item on its own, but A and B each charge for delivery. C costs a
 * little more per item and delivers both together, slowly. D is fast and expensive.
 */
const lines: BasketLine[] = [
  {
    lineId: 'oats',
    quantity: 1,
    selectedOfferId: 'oats-a',
    options: [option('oats-a', 'A', 1_000), option('oats-c', 'C', 1_200), option('oats-d', 'D', 2_500)],
  },
  {
    lineId: 'bars',
    quantity: 2,
    selectedOfferId: 'bars-b',
    options: [option('bars-b', 'B', 900), option('bars-c', 'C', 1_000), option('bars-d', 'D', 1_800)],
  },
];
const deliveries = new Map([
  [shipmentKey('A', 'ambient'), terms(1_500, '2027-01-06')],
  [shipmentKey('B', 'ambient'), terms(1_500, '2027-01-07')],
  [shipmentKey('C', 'ambient'), terms(1_500, '2027-01-08')],
  [shipmentKey('D', 'ambient'), terms(1_500, '2027-01-05')],
]);

function plan(strategy: BasketStrategy, input = lines, delivery = deliveries, limit?: number): BasketPlan {
  const outcome = planBasket(input, delivery, strategy, limit);
  if (!outcome.plan) throw new Error(JSON.stringify(outcome.problems));
  return outcome.plan;
}
const offers = (result: BasketPlan) =>
  result.shipments.flatMap((shipment) => shipment.lines.map((line) => line.offerId)).sort();

describe('basket planning (CART-02)', () => {
  it('prices the basket exactly as chosen', () => {
    const result = plan('as_selected');
    expect(result).toMatchObject({
      itemsMinor: 2_800,
      deliveryMinor: 3_000,
      totalMinor: 5_800,
      changedLineIds: [],
    });
    expect(result.shipments).toHaveLength(2);
    expect(result.completeBy).toBe('2027-01-07');
  });

  it('finds that the cheapest items are not the cheapest basket', () => {
    const result = plan('cheapest');
    expect(offers(result)).toEqual(['bars-c', 'oats-c']);
    // 1,200 + 2 × 1,000 + one 1,500 delivery, against 5,800 for the cheapest offer of each item.
    expect(result).toMatchObject({ totalMinor: 4_700, optimal: true, changedLineIds: ['oats', 'bars'] });
  });

  it('minimises when the whole basket has arrived, not the first parcel', () => {
    const result = plan('fastest');
    expect(result.completeBy).toBe('2027-01-05');
    expect(offers(result)).toEqual(['bars-d', 'oats-d']);
  });

  it('minimises the number of deliveries, then the cost', () => {
    const result = plan('fewest_deliveries');
    expect(result.shipments).toHaveLength(1);
    expect(offers(result)).toEqual(['bars-c', 'oats-c']);
  });

  it('splits one supplier into separate deliveries per temperature lane', () => {
    const mixed: BasketLine[] = [
      { lineId: 'dry', quantity: 1, selectedOfferId: 'x', options: [option('x', 'A', 500)] },
      {
        lineId: 'cold',
        quantity: 1,
        selectedOfferId: 'y',
        options: [option('y', 'A', 700, { lane: 'chilled' })],
      },
    ];
    const delivery = new Map([
      [shipmentKey('A', 'ambient'), terms(1_000, '2027-01-06')],
      [shipmentKey('A', 'chilled'), terms(2_000, '2027-01-05')],
    ]);
    expect(plan('as_selected', mixed, delivery)).toMatchObject({ totalMinor: 4_200, deliveryMinor: 3_000 });
  });

  it('waives the fee at the free delivery threshold and not one fils below it', () => {
    const single = (price: number): BasketLine[] => [
      { lineId: 'one', quantity: 1, selectedOfferId: 'x', options: [option('x', 'A', price)] },
    ];
    const delivery = new Map([
      [shipmentKey('A', 'ambient'), terms(1_000, '2027-01-06', { freeOverMinor: 5_000 })],
    ]);
    expect(plan('as_selected', single(5_000), delivery).deliveryMinor).toBe(0);
    expect(plan('as_selected', single(4_999), delivery).deliveryMinor).toBe(1_000);
  });

  it('never sells more of one offer than it has, even across two lines', () => {
    const limited = option('only', 'A', 500, { availableQuantity: 5 });
    const twice: BasketLine[] = ['first', 'second'].map((lineId) => ({
      lineId,
      quantity: 3,
      selectedOfferId: 'only',
      options: [limited],
    }));
    const outcome = planBasket(twice, deliveries, 'cheapest');
    expect(outcome.plan).toBeNull();
    expect(outcome.problems).toEqual([{ code: 'INSUFFICIENT_STOCK', offerId: 'only', available: 5 }]);
  });

  it('explains a minimum order that has not been reached', () => {
    const delivery = new Map(deliveries).set(
      shipmentKey('A', 'ambient'),
      terms(1_500, '2027-01-06', { minimumOrderMinor: 3_000 }),
    );
    expect(planBasket(lines, delivery, 'as_selected').problems).toEqual([
      {
        code: 'BELOW_MINIMUM_ORDER',
        supplierId: 'A',
        lane: 'ambient',
        minimumMinor: 3_000,
        shortfallMinor: 2_000,
      },
    ]);
    // Another strategy may still work, because it can avoid supplier A.
    expect(offers(plan('cheapest', lines, delivery))).toEqual(['bars-c', 'oats-c']);
  });

  it('names the line that nobody can deliver', () => {
    const [first, second] = lines as [BasketLine, BasketLine];
    const outcome = planBasket([first, { ...second, options: [] }], deliveries, 'cheapest');
    expect(outcome.problems).toEqual([{ code: 'LINE_UNAVAILABLE', lineId: 'bars' }]);
  });

  it('gives the same answer whatever order the offers arrive in', () => {
    const shuffled = lines.map((line) => ({ ...line, options: [...line.options].reverse() }));
    for (const strategy of ['cheapest', 'fastest', 'fewest_deliveries'] as const) {
      expect(offers(plan(strategy, shuffled))).toEqual(offers(plan(strategy)));
    }
  });

  it('keeps the customer’s own choice when an alternative is no better', () => {
    const equal: BasketLine[] = [
      {
        lineId: 'one',
        quantity: 1,
        selectedOfferId: 'z',
        options: [option('a', 'A', 500), option('z', 'Z', 500)],
      },
    ];
    const delivery = new Map([
      [shipmentKey('A', 'ambient'), terms(0, '2027-01-06')],
      [shipmentKey('Z', 'ambient'), terms(0, '2027-01-06')],
    ]);
    expect(plan('cheapest', equal, delivery).changedLineIds).toEqual([]);
  });

  it('admits when it could not try every combination, and is still close to the best', () => {
    const exact = plan('cheapest');
    const bounded = plan('cheapest', lines, deliveries, 1);
    expect(bounded.optimal).toBe(false);
    expect(bounded.totalMinor).toBe(exact.totalMinor);
  });

  it('solves a 24-line basket quickly and deterministically', () => {
    const many: BasketLine[] = Array.from({ length: 24 }, (_, index) => ({
      lineId: `line-${index}`,
      quantity: 1 + (index % 3),
      selectedOfferId: `line-${index}-A`,
      options: ['A', 'B', 'C', 'D'].map((supplier, position) =>
        option(`line-${index}-${supplier}`, supplier, 1_000 + ((index * 37 + position * 53) % 400)),
      ),
    }));
    const started = performance.now();
    const result = plan('cheapest', many);
    expect(performance.now() - started).toBeLessThan(2_000);
    expect(result.optimal).toBe(false);
    expect(offers(plan('cheapest', many))).toEqual(offers(result));
  });
});

describe('quotes (CHK-01)', () => {
  it('shows the tax inside the total without adding it again', () => {
    expect(quoteTotals(plan('as_selected'), 500)).toEqual({
      itemsMinor: 2_800,
      deliveryMinor: 3_000,
      totalMinor: 5_800,
      includedTaxMinor: 276,
      taxRateBasisPoints: 500,
    });
  });

  it('finds nothing to confirm when nothing changed', () => {
    expect(quoteChanges(plan('as_selected'), plan('as_selected'))).toEqual([]);
  });

  it('lists a changed price, fee and date', () => {
    const dearer = lines.map((line) => ({
      ...line,
      options: line.options.map((entry) =>
        entry.offerId === 'oats-a' ? { ...entry, unitPriceMinor: 1_050 } : entry,
      ),
    }));
    const later = new Map(deliveries).set(shipmentKey('B', 'ambient'), terms(1_700, '2027-01-09'));
    expect(quoteChanges(plan('as_selected'), plan('as_selected', dearer, later))).toEqual([
      { code: 'PRICE_CHANGED', subject: 'oats', before: 1_000, after: 1_050 },
      { code: 'DELIVERY_FEE_CHANGED', subject: 'B:ambient', before: 1_500, after: 1_700 },
      { code: 'DELIVERY_DATE_CHANGED', subject: 'B:ambient', before: '2027-01-07', after: '2027-01-09' },
      { code: 'TOTAL_CHANGED', subject: null, before: 5_800, after: 6_050 },
    ]);
  });

  it('lists a changed seller, which also changes the price', () => {
    const codes = quoteChanges(plan('as_selected'), plan('cheapest')).map((change) => change.code);
    expect(codes).toContain('OFFER_CHANGED');
    expect(codes).toContain('TOTAL_CHANGED');
  });
});

describe('delivery promises', () => {
  const schedule = { cutoffHour: 14, closedWeekdays: [0], leadDaysMin: 1, leadDaysMax: 2 };
  it('uses the market’s clock, not UTC', () => {
    // 10:30 UTC on Monday is 14:30 in Dubai, so the cutoff has passed.
    expect(deliveryWindow(new Date('2027-01-04T10:30:00Z'), schedule)).toEqual({
      earliest: '2027-01-06',
      latest: '2027-01-07',
    });
    expect(deliveryWindow(new Date('2027-01-04T09:59:00Z'), schedule)).toEqual({
      earliest: '2027-01-05',
      latest: '2027-01-06',
    });
    // 21:00 UTC on Sunday is already Monday in Dubai.
    expect(deliveryWindow(new Date('2027-01-03T21:00:00Z'), schedule).earliest).toBe('2027-01-05');
  });

  it('skips closed days', () => {
    // Saturday morning: dispatched Saturday, Sunday is closed, so it arrives on Monday.
    expect(deliveryWindow(new Date('2027-01-09T06:00:00Z'), schedule)).toEqual({
      earliest: '2027-01-11',
      latest: '2027-01-12',
    });
  });

  it('refuses a schedule that could never deliver', () => {
    expect(() => deliveryWindow(new Date(), { ...schedule, closedWeekdays: [0, 1, 2, 3, 4, 5, 6] })).toThrow(
      RangeError,
    );
  });
});
