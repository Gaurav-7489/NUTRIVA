import { requireActor } from '@nutriva/auth';
import type { BasketProblems, coreEndpoints, OrderDetail, Quote, QuoteConflict } from '@nutriva/contracts';
import { carts, offers as offerStore, orders } from '@nutriva/db';
import {
  type BasketOption,
  type BasketProblem,
  type BasketStrategy,
  type DeliveryWindow,
  money,
  planBasket,
  type QuoteChange,
  type QuoteTotals,
  quoteChanges,
  quoteTotals,
  type ShipmentTerms,
  type StorageClass,
  shipmentKey,
} from '@nutriva/domain';
import type { Context, HandlersOf } from '../context.ts';
import { localised, presentZone, requireZone, type ZoneRecord } from '../present.ts';
import { found, Problem, staleVersion } from '../problem.ts';
import { audit, emit } from '../record.ts';
import { requireCart } from './cart.ts';
import { type EvaluatedOffer, evaluateOffers } from './offer-evaluation.ts';
import { presentOrder } from './orders.ts';

/** What is stored with a quote: exactly what the customer saw, in both languages. */
interface QuoteContent {
  readonly shipments: ReadonlyArray<{
    readonly key: string;
    readonly supplierId: string;
    readonly supplierName: string;
    readonly organisationId: string;
    readonly lane: StorageClass;
    readonly window: DeliveryWindow;
    readonly itemsMinor: number;
    readonly deliveryMinor: number;
    readonly totalMinor: number;
    readonly lines: ReadonlyArray<{
      readonly lineId: string;
      readonly offerId: string;
      readonly variantId: string;
      readonly revisionId: string;
      readonly quantity: number;
      readonly unitPriceMinor: number;
      readonly lineTotalMinor: number;
      readonly isSellerChanged: boolean;
      readonly snapshot: orders.ItemSnapshot;
    }>;
  }>;
  readonly totals: QuoteTotals;
  readonly totalMinor: number;
  readonly completeBy: string;
  readonly isOptimal: boolean;
  readonly termsVersion: string;
}
interface StoredQuote {
  readonly id: string;
  readonly cartId: string;
  readonly strategy: BasketStrategy;
  readonly content: QuoteContent;
  readonly policyVersion: string;
  readonly expiresAt: Date;
}

// Pricing ----------------------------------------------------------------------------------------

function basketProblem(problems: readonly BasketProblem[], offers: readonly EvaluatedOffer[]): Problem {
  const nameOf = (supplierId: string) =>
    offers.find((offer) => offer.record.supplierId === supplierId)?.record.supplierName ?? '';
  const details: BasketProblems = {
    problems: problems.map((problem) => {
      if (problem.code !== 'BELOW_MINIMUM_ORDER') {
        return problem.code === 'LINE_UNAVAILABLE'
          ? { code: problem.code, lineId: problem.lineId }
          : { code: problem.code, offerId: problem.offerId };
      }
      return {
        code: problem.code,
        supplier: nameOf(problem.supplierId),
        lane: problem.lane,
        minimum: money(problem.minimumMinor),
        shortfall: money(problem.shortfallMinor),
      };
    }),
  };
  const codes = [...new Set(problems.map((problem) => problem.code))].join(', ');
  return new Problem('BASKET_NOT_DELIVERABLE', `This basket cannot be delivered: ${codes}`, { details });
}

/** Prices the cart from live data. Called for every quote and once more when one is confirmed. */
async function priceCart(
  context: Context,
  cart: carts.CartRecord,
  zone: ZoneRecord,
  strategy: BasketStrategy,
): Promise<QuoteContent | Problem> {
  const { db, policies } = context;
  const items = await carts.listCartItems(db, cart.id);
  if (items.length === 0) return new Problem('VALIDATION_FAILED', 'The cart is empty');

  const offerIds = items.map((item) => item.offerId);
  const selected = new Map(
    (await evaluateOffers(context, { offerIds }, zone.id)).map((offer) => [offer.offerId, offer]),
  );
  const variantOf = (offerId: string) => found(selected.get(offerId), 'Offer').record.variantId;
  const everyOffer =
    strategy === 'as_selected'
      ? [...selected.values()]
      : await evaluateOffers(context, { variantIds: offerIds.map(variantOf) }, zone.id);
  const byId = new Map(everyOffer.map((offer) => [offer.offerId, offer]));
  const byVariant = Map.groupBy(everyOffer, (offer) => offer.record.variantId);

  const terms = new Map<string, ShipmentTerms>();
  for (const { record, terms: delivery } of everyOffer) {
    if (delivery) terms.set(shipmentKey(record.supplierId, record.storageClass), delivery);
  }
  const outcome = planBasket(
    items.map((item) => ({
      lineId: item.id,
      quantity: item.quantity,
      selectedOfferId: item.offerId,
      options: (byVariant.get(variantOf(item.offerId)) ?? [])
        .filter((offer) => offer.check(item.quantity).eligible)
        .map(
          ({ offerId, record, available }): BasketOption => ({
            offerId,
            supplierId: record.supplierId,
            lane: record.storageClass,
            unitPriceMinor: record.unitPriceMinor,
            availableQuantity: available,
          }),
        ),
    })),
    terms,
    strategy,
  );
  const { plan } = outcome;
  if (!plan) return basketProblem(outcome.problems, everyOffer);

  const changed = new Set(plan.changedLineIds);
  return {
    shipments: plan.shipments.map((shipment) => {
      const { record: seller } = found(byId.get(shipment.lines[0]?.offerId ?? ''), 'Offer');
      return {
        key: shipment.key,
        supplierId: shipment.supplierId,
        supplierName: seller.supplierName,
        organisationId: seller.organisationId,
        lane: shipment.lane,
        window: shipment.window,
        itemsMinor: shipment.itemsMinor,
        deliveryMinor: shipment.deliveryMinor,
        totalMinor: shipment.totalMinor,
        lines: shipment.lines.map((line) => {
          const { record } = found(byId.get(line.offerId), 'Offer');
          return {
            ...line,
            variantId: record.variantId,
            revisionId: record.revisionId,
            isSellerChanged: changed.has(line.lineId),
            snapshot: {
              slug: record.variantSlug,
              nameEn: record.nameEn,
              nameAr: record.nameAr,
              optionEn: record.optionEn,
              optionAr: record.optionAr,
              pack: { quantity: record.packQuantity, unit: record.packUnit },
              sku: record.sku,
              supplierName: record.supplierName,
            },
          };
        }),
      };
    }),
    totals: quoteTotals(plan, policies.taxRateBasisPoints),
    totalMinor: plan.totalMinor,
    completeBy: plan.completeBy,
    isOptimal: plan.optimal,
    termsVersion: policies.termsVersion,
  };
}

async function saveQuote(
  context: Context,
  cart: carts.CartRecord,
  zone: ZoneRecord,
  strategy: BasketStrategy,
  content: QuoteContent,
): Promise<StoredQuote> {
  const { db, now, policies } = context;
  const quote: StoredQuote = {
    id: context.newId(),
    cartId: cart.id,
    strategy,
    content,
    policyVersion: policies.version,
    expiresAt: new Date(now.getTime() + policies.quoteTtlMinutes * 60_000),
  };
  await carts.createQuote(db, {
    ...quote,
    cartVersion: cart.version,
    zoneId: zone.id,
    totalMinor: content.totalMinor,
    createdAt: now,
  });
  return quote;
}

const presentTotals = (totals: QuoteTotals): Quote['totals'] => ({
  items: money(totals.itemsMinor),
  delivery: money(totals.deliveryMinor),
  total: money(totals.totalMinor),
  includedTax: money(totals.includedTaxMinor),
  taxRateBasisPoints: totals.taxRateBasisPoints,
});

function presentQuote(context: Context, quote: StoredQuote, zone: ZoneRecord): Quote {
  const { content } = quote;
  const { locale } = context;
  return {
    id: quote.id,
    cartId: quote.cartId,
    strategy: quote.strategy,
    zone: presentZone(context, zone),
    shipments: content.shipments.map((shipment) => ({
      key: shipment.key,
      supplier: { id: shipment.supplierId, name: shipment.supplierName },
      lane: shipment.lane,
      items: money(shipment.itemsMinor),
      delivery: money(shipment.deliveryMinor),
      total: money(shipment.totalMinor),
      window: shipment.window,
      lines: shipment.lines.map(({ snapshot, ...line }) => ({
        lineId: line.lineId,
        offerId: line.offerId,
        product: {
          variantId: line.variantId,
          slug: snapshot.slug,
          name: localised(locale, snapshot.nameEn, snapshot.nameAr),
          option: localised(locale, snapshot.optionEn, snapshot.optionAr),
          pack: snapshot.pack,
        },
        quantity: line.quantity,
        unitPrice: money(line.unitPriceMinor),
        lineTotal: money(line.lineTotalMinor),
        isSellerChanged: line.isSellerChanged,
      })),
    })),
    totals: presentTotals(content.totals),
    completeBy: content.completeBy,
    isOptimal: content.isOptimal,
    termsVersion: content.termsVersion,
    policyVersion: quote.policyVersion,
    expiresAt: quote.expiresAt.toISOString(),
  };
}

// Placing an order -------------------------------------------------------------------------------

async function placeOrder(
  context: Context,
  cart: carts.CartRecord,
  quoteId: string,
  zone: ZoneRecord,
  content: QuoteContent,
) {
  const { db, now, mode, policies, providers } = context;
  const customer = requireActor(context.actor, 'customer');
  const orderId = context.newId();
  const orderNumber = context.newReference(mode === 'demo' ? 'DEMO' : 'ORD');
  const { totals } = content;

  // Every line must win its stock. Losing one undoes the whole order.
  for (const line of content.shipments.flatMap((shipment) => shipment.lines)) {
    if (!(await offerStore.reserveStock(db, line.offerId, line.quantity, now))) {
      throw basketProblem([{ code: 'INSUFFICIENT_STOCK', offerId: line.offerId, available: 0 }], []);
    }
  }
  // Only a simulated provider exists, and it answers at once without leaving the process. A real
  // one must be called outside this transaction: see "Payments" in docs/ARCHITECTURE.md.
  const payment = await providers.payments.pay({
    orderId,
    amountMinor: totals.totalMinor,
    currency: 'AED',
    idempotencyKey: context.idempotencyKey ?? quoteId,
  });

  await orders.createOrder(db, {
    id: orderId,
    orderNumber,
    customerId: customer.userId,
    quoteId,
    zoneId: zone.id,
    status: 'placed',
    paymentStatus: payment.status,
    ...totals,
    termsVersion: content.termsVersion,
    policyVersion: policies.version,
    isSimulated: true,
    placedAt: now,
  });
  const acceptBy = new Date(now.getTime() + policies.acceptWithinMinutes * 60_000);
  const supplierOrders: { supplierOrderId: string; organisationId: string }[] = [];
  for (const shipment of content.shipments) {
    const supplierOrderId = context.newId();
    await orders.createSupplierOrder(db, {
      id: supplierOrderId,
      orderId,
      supplierId: shipment.supplierId,
      lane: shipment.lane,
      status: 'awaiting_acceptance',
      itemsMinor: shipment.itemsMinor,
      deliveryMinor: shipment.deliveryMinor,
      totalMinor: shipment.totalMinor,
      promisedFrom: shipment.window.earliest,
      promisedTo: shipment.window.latest,
      acceptBy,
      placedAt: now,
      items: shipment.lines.map(({ lineId: _, isSellerChanged: __, ...line }) => ({
        id: context.newId(),
        ...line,
      })),
    });
    for (const { offerId, quantity } of shipment.lines) {
      await orders.holdStock(db, { id: context.newId(), offerId, supplierOrderId, quantity, createdAt: now });
    }
    await orders.recordOrderEvent(db, {
      orderId,
      supplierOrderId,
      fromStatus: null,
      toStatus: 'awaiting_acceptance',
      actorKind: 'customer',
      actorId: customer.userId,
      reason: null,
      occurredAt: now,
    });
    supplierOrders.push({ supplierOrderId, organisationId: shipment.organisationId });
  }
  const { providerReference, externalEventId } = payment;
  await orders.recordPayment(db, {
    orderId,
    amountMinor: totals.totalMinor,
    providerReference,
    externalEventId,
    now,
  });
  await carts.acceptQuote(db, quoteId);
  await carts.touchCart(db, cart.id, now, { status: 'converted', customerId: customer.userId });
  await audit(context, {
    action: 'order.placed',
    entityType: 'order',
    entityId: orderId,
    after: { orderNumber, totalMinor: totals.totalMinor, deliveries: supplierOrders.length },
  });
  await emit(
    context,
    'OrderPlaced',
    { id: orderId, version: 1 },
    { orderId, orderNumber, customerId: customer.userId, supplierOrders },
  );
  return orderId;
}

export const checkoutHandlers: HandlersOf<Pick<typeof coreEndpoints, 'createQuote' | 'confirmQuote'>> = {
  createQuote: async (context, { body }) => {
    const cart = requireCart(context, await carts.lockCart(context.db, body.cartId));
    if (cart.status !== 'active') throw new Problem('CART_CLOSED', 'This cart has already been ordered');
    if (cart.version !== body.cartVersion) throw staleVersion('The cart');
    const zone = await requireZone(context, body.zoneId);
    const content = await priceCart(context, cart, zone, body.strategy);
    if (content instanceof Problem) throw content;
    return presentQuote(context, await saveQuote(context, cart, zone, body.strategy, content), zone);
  },

  confirmQuote: async (context, { body }): Promise<OrderDetail | Problem> => {
    const { db, now } = context;
    const quote = found(await carts.lockQuote(db, body.quoteId), 'Quote');
    const cart = requireCart(context, await carts.lockCart(db, quote.cartId));
    if (quote.status !== 'open' || cart.status !== 'active') {
      throw new Problem('CART_CLOSED', 'This cart has already been ordered');
    }
    const agreed = quote.content as QuoteContent;
    if (body.acceptedTermsVersion !== agreed.termsVersion) {
      throw new Problem('TERMS_NOT_ACCEPTED', `Accept terms ${agreed.termsVersion} to place the order`);
    }

    const zone = await requireZone(context, quote.zoneId);
    const current = await priceCart(context, cart, zone, quote.strategy);
    if (current instanceof Problem) throw current;
    const changes: QuoteChange[] = quoteChanges({ ...agreed, totalMinor: quote.totalMinor }, current);
    const hasExpired = quote.expiresAt <= now;
    if (hasExpired || changes.length > 0 || cart.version !== quote.cartVersion) {
      // The replacement is kept, but nothing is bought until the customer confirms that one.
      const replacement = await saveQuote(context, cart, zone, quote.strategy, current);
      const details: QuoteConflict = { quote: presentQuote(context, replacement, zone), changes };
      return hasExpired
        ? new Problem('QUOTE_EXPIRED', 'This quote has expired. Confirm the new one.', { details })
        : new Problem('QUOTE_CHANGED', 'Prices or delivery changed. Confirm the new quote.', { details });
    }
    const orderId = await placeOrder(context, cart, quote.id, zone, current);
    return presentOrder(context, orderId);
  },
};
