import type { Actor } from '@nutriva/auth';
import type { Cart, coreEndpoints } from '@nutriva/contracts';
import { carts, newToken, sha256 } from '@nutriva/db';
import { lineTotalMinor, money, shipmentKey, sumMinor } from '@nutriva/domain';
import type { Context, HandlersOf } from '../context.ts';
import { findOptionalZone, localised, moneyOrNull, presentZone } from '../present.ts';
import { found, invalidField, notFound, Problem, staleVersion } from '../problem.ts';
import { type EvaluatedOffer, evaluateOffers } from './offer-evaluation.ts';

const MAX_LINES = 50;
const MAX_QUANTITY = 999;

/** A claimed cart belongs to its customer alone. Otherwise whoever holds the secret token has it. */
function mayUse(cart: carts.CartRecord, actor: Actor, cartToken: string | null): boolean {
  if (cart.customerId) return actor.kind === 'customer' && actor.userId === cart.customerId;
  return cartToken !== null && cart.tokenHash === sha256(cartToken);
}

export function requireCart(context: Context, cart: carts.CartRecord | undefined): carts.CartRecord {
  if (!cart || !mayUse(cart, context.actor, context.cartToken)) throw notFound('Cart');
  return cart;
}

/** Locks the cart and refuses a change based on an old view of it. */
async function openForChange(context: Context, cartId: string, expectedVersion: number) {
  const cart = requireCart(context, await carts.lockCart(context.db, cartId));
  if (cart.status !== 'active') throw new Problem('CART_CLOSED', 'This cart has already been ordered');
  if (cart.version !== expectedVersion) throw staleVersion('The cart');
  return cart;
}

// Presenting a cart ------------------------------------------------------------------------------

export async function presentCart(
  context: Context,
  cartId: string,
  zoneId: string | undefined,
): Promise<Cart> {
  const { db, locale } = context;
  const cart = found(await carts.findCart(db, cartId), 'Cart');
  const zone = await findOptionalZone(context, zoneId);
  const items = await carts.listCartItems(db, cartId);
  const offerIds = items.map((item) => item.offerId);
  const offers = new Map(
    (await evaluateOffers(context, { offerIds }, zone?.id ?? null)).map((offer) => [offer.offerId, offer]),
  );

  const lines = items.map((item) => {
    const offer = found(offers.get(item.offerId), 'Offer');
    const { record } = offer;
    return {
      offer,
      line: {
        id: item.id,
        offerId: item.offerId,
        product: {
          variantId: record.variantId,
          slug: record.variantSlug,
          name: localised(locale, record.nameEn, record.nameAr),
          option: localised(locale, record.optionEn, record.optionAr),
          pack: { quantity: record.packQuantity, unit: record.packUnit },
        },
        quantity: item.quantity,
        unitPrice: money(record.unitPriceMinor),
        lineTotal: money(lineTotalMinor(record.unitPriceMinor, item.quantity)),
        previousUnitPrice: item.seenPriceMinor === record.unitPriceMinor ? null : money(item.seenPriceMinor),
        issues: [...offer.check(item.quantity).reasons],
      },
    };
  });

  const groups = Map.groupBy(lines, ({ offer: { record } }) =>
    shipmentKey(record.supplierId, record.storageClass),
  );
  return {
    id: cart.id,
    version: cart.version,
    zone: zone && presentZone(context, zone),
    groups: [...groups].map(([key, members]) => {
      const { record, terms } = (members[0] as (typeof members)[number]).offer;
      const itemsMinor = sumMinor(members.map(({ line }) => line.lineTotal.amountMinor));
      const isFree = terms?.freeOverMinor != null && itemsMinor >= terms.freeOverMinor;
      return {
        key,
        supplier: { id: record.supplierId, name: record.supplierName },
        lane: record.storageClass,
        lines: members.map(({ line }) => line),
        items: money(itemsMinor),
        delivery: moneyOrNull(terms && (isFree ? 0 : terms.feeMinor)),
        window: terms?.window ?? null,
      };
    }),
    quantity: items.reduce((sum, item) => sum + item.quantity, 0),
    items: money(sumMinor(lines.map(({ line }) => line.lineTotal.amountMinor))),
    canCheckOut:
      cart.status === 'active' && lines.length > 0 && lines.every(({ line }) => line.issues.length === 0),
  };
}

// Changing a cart --------------------------------------------------------------------------------

async function loadOffer(context: Context, offerId: string, zoneId: string | null): Promise<EvaluatedOffer> {
  return found((await evaluateOffers(context, { offerIds: [offerId] }, zoneId))[0], 'Offer');
}

function requireEligible(offer: EvaluatedOffer, quantity: number): void {
  const { eligible, reasons } = offer.check(quantity);
  if (!eligible) {
    throw new Problem('OFFER_NOT_AVAILABLE', `This offer cannot be bought: ${reasons.join(', ')}`, {
      details: { reasons },
    });
  }
}

type CartEndpoints = Pick<
  typeof coreEndpoints,
  'createCart' | 'getCart' | 'addCartItem' | 'updateCartItem' | 'removeCartItem'
>;

export const cartHandlers: HandlersOf<CartEndpoints> = {
  createCart: async (context) => {
    const { db, actor, now } = context;
    const cartToken = newToken('cart');
    const tokenHash = sha256(cartToken);
    const customerId = actor.kind === 'customer' ? actor.userId : null;
    const open = customerId && (await carts.findActiveCartOfCustomer(db, customerId));
    const id = open ? open.id : context.newId();
    if (open) await carts.replaceCartToken(db, id, tokenHash);
    else await carts.createCart(db, { id, tokenHash, customerId, createdAt: now });
    return { cart: await presentCart(context, id, undefined), cartToken };
  },

  getCart: async (context, { params, query }) => {
    requireCart(context, await carts.findCart(context.db, params.id));
    return presentCart(context, params.id, query.zoneId);
  },

  addCartItem: async (context, { params, query, body }) => {
    const { db, now } = context;
    const cart = await openForChange(context, params.id, body.expectedVersion);
    const items = await carts.listCartItems(db, cart.id);
    const existing = items.find((item) => item.offerId === body.offerId);
    if (!existing && items.length >= MAX_LINES) {
      throw invalidField('offerId', `A cart holds at most ${MAX_LINES} different offers`);
    }
    const quantity = (existing?.quantity ?? 0) + body.quantity;
    if (quantity > MAX_QUANTITY) throw invalidField('quantity', `At most ${MAX_QUANTITY} of one offer`);
    const zone = await findOptionalZone(context, query.zoneId);
    const offer = await loadOffer(context, body.offerId, zone?.id ?? null);
    requireEligible(offer, quantity);
    await carts.addCartItem(db, {
      id: context.newId(),
      cartId: cart.id,
      offerId: body.offerId,
      quantity: body.quantity,
      seenPriceMinor: offer.record.unitPriceMinor,
      addedAt: now,
    });
    await carts.touchCart(db, cart.id, now);
    return presentCart(context, cart.id, query.zoneId);
  },

  updateCartItem: async (context, { params, query, body }) => {
    const { db, now } = context;
    const cart = await openForChange(context, params.id, body.expectedVersion);
    const items = await carts.listCartItems(db, cart.id);
    const item = found(
      items.find((entry) => entry.id === params.itemId),
      'Cart line',
    );
    const zone = await findOptionalZone(context, query.zoneId);
    const offer = await loadOffer(context, body.offerId ?? item.offerId, zone?.id ?? null);
    if (body.offerId && body.offerId !== item.offerId) {
      const current = await loadOffer(context, item.offerId, null);
      // Changing the seller must never quietly change the product.
      if (current.record.variantId !== offer.record.variantId) {
        throw invalidField('offerId', 'This offer is for a different product');
      }
    }
    const twin = items.find((entry) => entry.id !== item.id && entry.offerId === offer.offerId);
    const quantity = (body.quantity ?? item.quantity) + (twin?.quantity ?? 0);
    if (quantity > MAX_QUANTITY) throw invalidField('quantity', `At most ${MAX_QUANTITY} of one offer`);
    requireEligible(offer, quantity);
    if (twin) await carts.removeCartItem(db, cart.id, twin.id);
    await carts.updateCartItem(db, {
      itemId: item.id,
      offerId: offer.offerId,
      quantity,
      seenPriceMinor: offer.record.unitPriceMinor,
    });
    await carts.touchCart(db, cart.id, now);
    return presentCart(context, cart.id, query.zoneId);
  },

  removeCartItem: async (context, { params, query }) => {
    const cart = await openForChange(context, params.id, query.expectedVersion);
    if (!(await carts.removeCartItem(context.db, cart.id, params.itemId))) throw notFound('Cart line');
    await carts.touchCart(context.db, cart.id, context.now);
    return presentCart(context, cart.id, query.zoneId);
  },
};

/**
 * Hands a guest's cart to the customer who has just signed in. If they already had an open cart,
 * the guest's lines are added to it. Lines that no longer fit stay visible with the reason.
 */
export async function claimGuestCart(context: Context, customerId: string): Promise<void> {
  const { db, cartToken, now } = context;
  const guest = cartToken ? await carts.findActiveCartByToken(db, sha256(cartToken)) : undefined;
  if (!guest || guest.customerId) return;
  const own = await carts.findActiveCartOfCustomer(db, customerId);
  if (!own) {
    await carts.touchCart(db, guest.id, now, { customerId });
    return;
  }
  const held = new Map((await carts.listCartItems(db, own.id)).map((item) => [item.offerId, item.quantity]));
  for (const item of await carts.listCartItems(db, guest.id)) {
    const quantity = Math.min(item.quantity, MAX_QUANTITY - (held.get(item.offerId) ?? 0));
    if (quantity < 1) continue;
    const { offerId, seenPriceMinor } = item;
    await carts.addCartItem(db, {
      id: context.newId(),
      cartId: own.id,
      offerId,
      quantity,
      seenPriceMinor,
      addedAt: now,
    });
  }
  await carts.touchCart(db, own.id, now);
  await carts.touchCart(db, guest.id, now, { status: 'merged' });
}
