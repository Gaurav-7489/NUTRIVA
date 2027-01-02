import type { BasketStrategy } from '@nutriva/domain';
import type { Db } from '../store.ts';
import { json } from '../store.ts';

export type CartRecord = NonNullable<Awaited<ReturnType<typeof findCart>>>;

export async function createCart(
  db: Db,
  cart: { id: string; tokenHash: string; customerId: string | null; createdAt: Date },
): Promise<void> {
  await db
    .insertInto('commerce.carts')
    .values({ ...cart, updatedAt: cart.createdAt })
    .execute();
}

/** Replaces the secret when a customer reopens their cart on another device. */
export async function replaceCartToken(db: Db, cartId: string, tokenHash: string): Promise<void> {
  await db.updateTable('commerce.carts').set({ tokenHash }).where('id', '=', cartId).execute();
}

export function findCart(db: Db, cartId: string) {
  return db.selectFrom('commerce.carts').selectAll().where('id', '=', cartId).executeTakeFirst();
}

/** Locks the cart, so two requests that change it run one after the other. */
export function lockCart(db: Db, cartId: string) {
  return db.selectFrom('commerce.carts').selectAll().where('id', '=', cartId).forUpdate().executeTakeFirst();
}

export function findActiveCartByToken(db: Db, tokenHash: string) {
  return db
    .selectFrom('commerce.carts')
    .selectAll()
    .where('tokenHash', '=', tokenHash)
    .where('status', '=', 'active')
    .forUpdate()
    .executeTakeFirst();
}

export function findActiveCartOfCustomer(db: Db, customerId: string) {
  return db
    .selectFrom('commerce.carts')
    .selectAll()
    .where('customerId', '=', customerId)
    .where('status', '=', 'active')
    .forUpdate()
    .executeTakeFirst();
}

export function listCartItems(db: Db, cartId: string) {
  return db
    .selectFrom('commerce.cartItems')
    .selectAll()
    .where('cartId', '=', cartId)
    .orderBy('addedAt')
    .orderBy('id')
    .execute();
}

/** Adds an offer, or adds to the quantity when it is already in the cart. */
export async function addCartItem(
  db: Db,
  item: {
    id: string;
    cartId: string;
    offerId: string;
    quantity: number;
    seenPriceMinor: number;
    addedAt: Date;
  },
): Promise<void> {
  await db
    .insertInto('commerce.cartItems')
    .values(item)
    .onConflict((conflict) =>
      conflict.columns(['cartId', 'offerId']).doUpdateSet((eb) => ({
        quantity: eb('commerce.cartItems.quantity', '+', item.quantity),
        seenPriceMinor: item.seenPriceMinor,
      })),
    )
    .execute();
}

export async function updateCartItem(
  db: Db,
  change: { itemId: string; offerId: string; quantity: number; seenPriceMinor: number },
): Promise<void> {
  const { itemId, ...fields } = change;
  await db.updateTable('commerce.cartItems').set(fields).where('id', '=', itemId).execute();
}

export async function removeCartItem(db: Db, cartId: string, itemId: string): Promise<boolean> {
  const row = await db
    .deleteFrom('commerce.cartItems')
    .where('cartId', '=', cartId)
    .where('id', '=', itemId)
    .returning('id')
    .executeTakeFirst();
  return row !== undefined;
}

export async function touchCart(
  db: Db,
  cartId: string,
  now: Date,
  change: { status?: 'converted' | 'merged'; customerId?: string } = {},
): Promise<void> {
  await db
    .updateTable('commerce.carts')
    .set((eb) => ({ ...change, version: eb('version', '+', 1), updatedAt: now }))
    .where('id', '=', cartId)
    .execute();
}

export interface NewQuote {
  readonly id: string;
  readonly cartId: string;
  readonly cartVersion: number;
  readonly zoneId: string;
  readonly strategy: BasketStrategy;
  readonly content: unknown;
  readonly totalMinor: number;
  readonly policyVersion: string;
  readonly createdAt: Date;
  readonly expiresAt: Date;
}

export async function createQuote(db: Db, quote: NewQuote): Promise<void> {
  await db
    .insertInto('commerce.checkoutQuotes')
    .values({ ...quote, content: json(quote.content) })
    .execute();
}

export function lockQuote(db: Db, quoteId: string) {
  return db
    .selectFrom('commerce.checkoutQuotes')
    .selectAll()
    .where('id', '=', quoteId)
    .forUpdate()
    .executeTakeFirst();
}

export async function acceptQuote(db: Db, quoteId: string): Promise<void> {
  await db
    .updateTable('commerce.checkoutQuotes')
    .set({ status: 'accepted' })
    .where('id', '=', quoteId)
    .execute();
}
