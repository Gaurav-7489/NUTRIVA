import { basketProblemsSchema, quoteConflictSchema, type Session } from '@nutriva/contracts';
import { newId, orders } from '@nutriva/db';
import { idOf } from '@nutriva/test-fixtures';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { aed, buy, confirm, fillCart, quoteFor, refused, tokenHeader, World } from './support/world.ts';

let world: World;
beforeAll(async () => {
  world = await World.open();
});
afterAll(() => world.close());

const countOrders = async (): Promise<number> => {
  const { total } = await orders.listOrders(world.db, 'everyone', { limit: 1 });
  return total;
};

describe('a basket', () => {
  it('splits into one delivery per seller and temperature, and every amount adds up', async () => {
    const sami = await world.as('sami');
    const cart = await fillCart(sami, [
      ['tidewell', 'greek-yoghurt:plain-510', 2],
      ['tidewell', 'oats-milk-protein:plain-500', 1],
      ['lantern-lentil', 'tahini:600', 1],
    ]);
    expect(cart.groups).toHaveLength(3);
    expect(cart.items).toEqual(aed(85));

    const quote = await quoteFor(sami, cart, 'marina');
    const amounts = quote.shipments.map(({ supplier, lane, items, delivery, total }) => [
      supplier.name,
      lane,
      items.amountMinor,
      delivery.amountMinor,
      total.amountMinor,
    ]);
    expect(amounts.sort()).toEqual([
      ['Lantern & Lentil Co.', 'ambient', 2900, 1000, 3900],
      ['Tidewell Provisions', 'ambient', 2400, 1200, 3600],
      ['Tidewell Provisions', 'chilled', 3200, 1600, 4800],
    ]);
    // Tax is already inside the price: 5/105 of the total, rounded to a whole fils.
    expect(quote.totals).toEqual({
      items: aed(85),
      delivery: aed(38),
      total: aed(123),
      includedTax: aed(5.86),
      taxRateBasisPoints: 500,
    });

    const order = await confirm(sami, quote);
    expect(order.totals).toEqual(quote.totals);
    expect(order.supplierOrders.map((part) => part.total.amountMinor).sort()).toEqual([3600, 3900, 4800]);
    expect(order).toMatchObject({ status: 'placed', paymentStatus: 'paid_demo', isSimulated: true });
  });

  it('costs least as a whole, which is not the same as the cheapest price for each item', async () => {
    const omar = await world.as('omar');
    const cart = await fillCart(omar, [
      ['juniper', 'milk-powder:400', 1],
      ['lantern-lentil', 'tahini:300', 1],
    ]);
    const selected = await quoteFor(omar, cart, 'marina');
    const cheapest = await quoteFor(omar, cart, 'marina', 'cheapest');

    expect(selected.totals).toMatchObject({ items: aed(39), delivery: aed(19), total: aed(58) });
    expect(cheapest.totals).toMatchObject({ items: aed(41), delivery: aed(12), total: aed(53) });
    expect(cheapest.shipments).toHaveLength(1);
    expect(cheapest.shipments[0]?.lines.map((line) => line.isSellerChanged)).toEqual([true, true]);
    expect(cheapest.isOptimal).toBe(true);
  });

  it('says how much is missing to reach a seller’s minimum', async () => {
    const lina = await world.as('lina');
    const cart = await fillCart(lina, [['tamarind-lane', 'beef-lentil-stew:400', 1]]);
    const { code, details } = await refused(quoteFor(lina, cart, 'marina'));
    expect(code).toBe('BASKET_NOT_DELIVERABLE');
    expect(basketProblemsSchema.parse(details).problems).toEqual([
      {
        code: 'BELOW_MINIMUM_ORDER',
        supplier: 'Tamarind Lane Kitchens',
        lane: 'chilled',
        minimum: aed(60),
        shortfall: aed(22),
      },
    ]);
  });

  it('is not quoted for an area that a seller does not reach', async () => {
    const lina = await world.as('lina');
    const { cart } = (await lina('createCart', {})).data;
    const { code, details } = await refused(quoteFor(lina, cart, 'deira'));
    expect(code).toBe('BASKET_NOT_DELIVERABLE');
    expect(basketProblemsSchema.parse(details).problems).toEqual([
      { code: 'LINE_UNAVAILABLE', lineId: cart.groups[0]?.lines[0]?.id },
    ]);
  });
});

describe('confirming a quote', () => {
  it('creates one order however often the same request arrives', async () => {
    const noor = await world.as('noor');
    const quote = await quoteFor(noor, await fillCart(noor, [['tidewell', 'foul-medames:400', 2]]), 'marina');
    const before = await countOrders();
    const key = newId();
    const together = await Promise.all([confirm(noor, quote, key), confirm(noor, quote, key)]);
    const again = await confirm(noor, quote, key);

    expect(new Set([...together, again].map((order) => order.id)).size).toBe(1);
    expect(await countOrders()).toBe(before + 1);

    const newKey = await refused(confirm(noor, quote));
    expect(newKey.code).toBe('CART_CLOSED');
    const other = await refused(confirm(noor, { ...quote, termsVersion: 'something-else' }, key));
    expect(other.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect(await countOrders()).toBe(before + 1);
  });

  it('needs a key, the current terms and a customer', async () => {
    const noor = await world.as('noor');
    const quote = await quoteFor(noor, await fillCart(noor, [['tidewell', 'foul-medames:400', 1]]), 'marina');
    const body = { quoteId: quote.id, acceptedTermsVersion: quote.termsVersion };
    expect((await refused(noor('confirmQuote', { body }))).code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    expect((await refused(confirm(noor, { ...quote, termsVersion: 'last-year' }))).code).toBe(
      'TERMS_NOT_ACCEPTED',
    );
    expect((await refused(confirm(world.guest(), quote))).code).toBe('SIGN_IN_REQUIRED');
    // Somebody else's quote looks exactly like one that does not exist.
    expect((await refused(confirm(await world.as('omar'), quote))).code).toBe('NOT_FOUND');
    await confirm(noor, quote);
  });

  it('asks again when a price has moved, and sells at the price that was shown last', async () => {
    const [sami, rowan] = [await world.as('sami'), await world.as('rowan')];
    const offerId = idOf.offer('tidewell', 'red-lentil-soup:600');
    const cart = await fillCart(sami, [['tidewell', 'red-lentil-soup:600', 1]]);
    const quote = await quoteFor(sami, cart, 'marina');
    const offers = (await rowan('listSupplierOffers', {})).data.items;
    const expectedVersion = offers.find((offer) => offer.id === offerId)?.version ?? 0;
    await rowan('updateOffer', { params: { id: offerId }, body: { expectedVersion, price: aed(17.5) } });

    const before = await countOrders();
    const { code, details } = await refused(confirm(sami, quote));
    expect(code).toBe('QUOTE_CHANGED');
    const conflict = quoteConflictSchema.parse(details);
    expect(conflict.changes).toEqual([
      expect.objectContaining({ code: 'PRICE_CHANGED', before: 1600, after: 1750 }),
      expect.objectContaining({ code: 'TOTAL_CHANGED', before: 2800, after: 2950 }),
    ]);
    expect(await countOrders()).toBe(before);

    const replacement = conflict.quote;
    if (!replacement) throw new Error('There should be a replacement');
    expect((await confirm(sami, replacement)).totals.total).toEqual(aed(29.5));
  });

  it('replaces a quote that is older than fifteen minutes', async () => {
    const own = await World.open();
    const noor = await own.as('noor');
    const quote = await quoteFor(noor, await fillCart(noor, [['tidewell', 'tahini:300', 1]]), 'marina');
    own.passHours(0.26);
    const { code, details } = await refused(confirm(noor, quote));
    expect(code).toBe('QUOTE_EXPIRED');
    const { quote: replacement, changes } = quoteConflictSchema.parse(details);
    expect(changes).toEqual([]);
    expect(replacement?.totals).toEqual(quote.totals);
    await own.close();
  });

  it('gives the last units to one of two customers who want them at the same moment', async () => {
    const buyers = [await world.as('noor'), await world.as('omar')];
    const orders: (() => ReturnType<typeof confirm>)[] = [];
    for (const buyer of buyers) {
      const cart = await fillCart(buyer, [['tidewell', 'greek-yoghurt:vanilla-170', 2]]);
      const quote = await quoteFor(buyer, cart, 'marina');
      orders.push(() => confirm(buyer, quote));
    }
    const results = await Promise.allSettled(orders.map((order) => order()));
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    const loser = results.find((result) => result.status === 'rejected');
    expect(loser?.reason).toMatchObject({ code: 'BASKET_NOT_DELIVERABLE' });
  });

  it('keeps what was bought exactly as it was, whatever happens to the offer later', async () => {
    const [lina, rowan, avery] = [await world.as('lina'), await world.as('rowan'), await world.as('avery')];
    const { cart } = (await lina('createCart', {})).data;
    const line = cart.groups[0]?.lines[0];
    await lina('removeCartItem', {
      params: { id: cart.id, itemId: line?.id ?? '' },
      query: { expectedVersion: cart.version },
    });
    const order = await buy(lina, 'deira', [['tidewell', 'bagels:sesame-340', 1]]);

    const offerId = idOf.offer('tidewell', 'bagels:sesame-340');
    const body = { expectedVersion: 1, price: aed(99) };
    await rowan('updateOffer', { params: { id: offerId }, body });
    await avery('suspendProduct', {
      params: { id: idOf.variant('bagels:sesame-340') },
      body: { reason: 'The printed date is wrong on this batch.' },
    });
    const later = (await lina('getOrder', { params: { id: order.id } })).data;
    expect(later.totals).toEqual(order.totals);
    expect(later.supplierOrders[0]?.lines).toEqual(order.supplierOrders[0]?.lines);
  });
});

describe('a cart', () => {
  it('refuses a change made against an older version of it', async () => {
    const guest = world.guest();
    const { cart, cartToken } = (await guest('createCart', {})).data;
    const holder = world.guest(tokenHeader(cartToken));
    const params = { id: cart.id };
    const body = { offerId: idOf.offer('tidewell', 'tahini:300'), quantity: 1, expectedVersion: 1 };
    await holder('addCartItem', { params, body });
    expect((await refused(holder('addCartItem', { params, body }))).code).toBe('VERSION_CONFLICT');
  });

  it('opens only for whoever holds its token', async () => {
    const { cart } = (await world.guest()('createCart', {})).data;
    const params = { id: cart.id };
    expect((await refused(world.guest()('getCart', { params }))).code).toBe('NOT_FOUND');
    const stranger = world.guest(tokenHeader('guessed-token'));
    expect((await refused(stranger('getCart', { params }))).code).toBe('NOT_FOUND');
    expect((await refused((await world.as('noor'))('getCart', { params }))).code).toBe('NOT_FOUND');
  });

  it('follows a guest who signs in, and then no longer answers to the guest token', async () => {
    const { cart, cartToken } = (await world.guest()('createCart', {})).data;
    const holder = world.guest(tokenHeader(cartToken));
    const params = { id: cart.id };
    const body = { offerId: idOf.offer('tidewell', 'tahini:300'), quantity: 3, expectedVersion: 1 };
    await holder('addCartItem', { params, body });

    const contact = 'new.customer@example.com';
    const { challengeId, demoCode: code } = (await holder('requestOtp', { body: { contact } })).data;
    const session: Session = (await holder('confirmOtp', { body: { challengeId, code } })).data;
    expect(session.identity).toMatchObject({ kind: 'customer' });

    const customer = world.guest({ authorization: `Bearer ${session.token}` });
    expect((await customer('getCart', { params })).data.quantity).toBe(3);
    expect((await refused(holder('getCart', { params }))).code).toBe('NOT_FOUND');
  });

  it('keeps an item whose seller stopped selling it, and says why it cannot be bought', async () => {
    const [sami, imani] = [await world.as('sami'), await world.as('imani')];
    const offerId = idOf.offer('marrow-mint', 'tempeh:200');
    const cart = await fillCart(sami, [['marrow-mint', 'tempeh:200', 1]]);
    await imani('updateOffer', { params: { id: offerId }, body: { expectedVersion: 1, status: 'paused' } });
    const query = { zoneId: idOf.zone('marina') };
    const later = (await sami('getCart', { params: { id: cart.id }, query })).data;
    expect(later.canCheckOut).toBe(false);
    expect(later.groups[0]?.lines[0]?.issues).toEqual(['OFFER_NOT_ACTIVE']);

    const refusal = await refused(fillCart(await world.as('omar'), [['marrow-mint', 'tempeh:200', 1]]));
    expect(refusal.code).toBe('OFFER_NOT_AVAILABLE');
  });
});
