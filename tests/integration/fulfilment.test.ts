import type { ApiClient, OrderDetail, TransitionRequest } from '@nutriva/contracts';
import { idOf } from '@nutriva/test-fixtures';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { aed, buy, refused, World } from './support/world.ts';

let world: World;
let noor: ApiClient;
let rowan: ApiClient;
let imani: ApiClient;
let jordan: ApiClient;
beforeAll(async () => {
  world = await World.open();
  [noor, rowan, imani, jordan] = await Promise.all([
    world.as('noor'),
    world.as('rowan'),
    world.as('imani'),
    world.as('jordan'),
  ]);
});
afterAll(() => world.close());

type Step = Omit<TransitionRequest, 'expectedStatus' | 'nextStatus'>;
type Status = TransitionRequest['nextStatus'];

const move = (who: ApiClient, id: string, expectedStatus: Status, nextStatus: Status, extra: Step = {}) =>
  who('transitionSupplierOrder', { params: { id }, body: { expectedStatus, nextStatus, ...extra } });

const COLD_DISPATCH = { trackingReference: 'VAN-7', dispatchTemperatureCelsius: 3.5 };

async function deliver(who: ApiClient, id: string): Promise<void> {
  await move(who, id, 'awaiting_acceptance', 'accepted');
  await move(who, id, 'accepted', 'preparing');
  await move(who, id, 'preparing', 'packed');
  await move(who, id, 'packed', 'dispatched', COLD_DISPATCH);
  await move(who, id, 'dispatched', 'delivered');
}

const stockOf = async (who: ApiClient, offerId: string) => {
  const offer = (await who('listSupplierOffers', {})).data.items.find((entry) => entry.id === offerId);
  if (!offer) throw new Error('This supplier has no such offer');
  return offer.stock;
};
const orderOf = async (id: string): Promise<OrderDetail> => (await noor('getOrder', { params: { id } })).data;
const partOf = (order: OrderDetail, supplier: string) => {
  const part = order.supplierOrders.find((entry) => entry.supplier.name.startsWith(supplier));
  if (!part) throw new Error(`No part for ${supplier}`);
  return part;
};

describe('an order on its way', () => {
  it('moves step by step, and the customer sees each one', async () => {
    const offerId = idOf.offer('tidewell', 'egg-whites:1000');
    const before = await stockOf(rowan, offerId);
    const { id } = await buy(noor, 'marina', [['tidewell', 'egg-whites:1000', 2]]);
    expect(await stockOf(rowan, offerId)).toMatchObject({
      onHand: before.onHand,
      reserved: before.reserved + 2,
      available: before.available - 2,
    });

    const part = partOf(await orderOf(id), 'Tidewell').id;
    const seen: [string, string][] = [];
    const revisions = new Set<string>();
    const look = async () => {
      const order = await orderOf(id);
      seen.push([partOf(order, 'Tidewell').status, order.status]);
      revisions.add((await world.guest()('getSystemStatus', {})).data.revision);
    };
    await look();
    await move(rowan, part, 'awaiting_acceptance', 'accepted');
    await look();
    await move(rowan, part, 'accepted', 'preparing');
    await look();
    await move(rowan, part, 'preparing', 'packed');
    await look();
    await move(rowan, part, 'packed', 'dispatched', COLD_DISPATCH);
    await look();
    await move(rowan, part, 'dispatched', 'delivered');
    await look();
    await noor('confirmReceipt', { params: { id, supplierOrderId: part } });
    await look();

    expect(seen).toEqual([
      ['awaiting_acceptance', 'placed'],
      ['accepted', 'in_progress'],
      ['preparing', 'in_progress'],
      ['packed', 'in_progress'],
      ['dispatched', 'in_progress'],
      ['delivered', 'delivered'],
      ['completed', 'completed'],
    ]);
    // Every open screen watches this marker, so each step has to change it.
    expect(revisions.size).toBe(seen.length);

    const done = partOf(await orderOf(id), 'Tidewell');
    expect(done.timeline.map((event) => [event.status, event.by])).toEqual([
      ['awaiting_acceptance', 'customer'],
      ['accepted', 'supplier'],
      ['preparing', 'supplier'],
      ['packed', 'supplier'],
      ['dispatched', 'supplier'],
      ['delivered', 'supplier'],
      ['completed', 'customer'],
    ]);
    expect(done.tracking).toMatchObject({ reference: 'VAN-7', dispatchTemperatureCelsius: 3.5 });
    expect(await stockOf(rowan, offerId)).toMatchObject({
      onHand: before.onHand - 2,
      reserved: before.reserved,
      available: before.available - 2,
    });
  });

  it('cannot skip a step, go back, or move twice from the same screen', async () => {
    const { id } = await buy(noor, 'marina', [['tidewell', 'halloumi:225', 1]]);
    const part = partOf(await orderOf(id), 'Tidewell').id;
    const skipped = await refused(move(rowan, part, 'awaiting_acceptance', 'dispatched', COLD_DISPATCH));
    expect(skipped.code).toBe('INVALID_TRANSITION');
    const early = await refused(noor('confirmReceipt', { params: { id, supplierOrderId: part } }));
    expect(early.code).toBe('INVALID_TRANSITION');

    const both = await Promise.allSettled([
      move(rowan, part, 'awaiting_acceptance', 'accepted'),
      move(rowan, part, 'awaiting_acceptance', 'accepted'),
    ]);
    expect(both.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect((await refused(move(rowan, part, 'awaiting_acceptance', 'accepted'))).code).toBe(
      'VERSION_CONFLICT',
    );
    expect((await refused(move(rowan, part, 'accepted', 'awaiting_acceptance'))).code).toBe(
      'INVALID_TRANSITION',
    );
    expect(partOf(await orderOf(id), 'Tidewell').timeline).toHaveLength(2);
  });

  it('needs a tracking reference to leave, and a temperature when the food is cold', async () => {
    const { id } = await buy(noor, 'marina', [['marrow-mint', 'falafel:1000', 1]]);
    const part = partOf(await orderOf(id), 'Marrow').id;
    await move(imani, part, 'awaiting_acceptance', 'accepted');
    await move(imani, part, 'accepted', 'preparing');
    await move(imani, part, 'preparing', 'packed');
    const nothing = await refused(move(imani, part, 'packed', 'dispatched'));
    expect(nothing).toMatchObject({
      code: 'EVIDENCE_REQUIRED',
      details: { missing: ['tracking_reference', 'dispatch_temperature'] },
    });
    const warm = await refused(move(imani, part, 'packed', 'dispatched', { trackingReference: 'VAN-9' }));
    expect(warm.details).toEqual({ missing: ['dispatch_temperature'] });
    const sent = (await move(imani, part, 'packed', 'dispatched', { ...COLD_DISPATCH })).data;
    expect(sent.status).toBe('dispatched');
  });
});

describe('an order with a problem', () => {
  it('continues without the part that one supplier rejects', async () => {
    const offerId = idOf.offer('marrow-mint', 'firm-tofu:plain-400');
    const before = await stockOf(imani, offerId);
    const order = await buy(noor, 'marina', [
      ['marrow-mint', 'firm-tofu:plain-400', 2],
      ['tidewell', 'tahini:600', 1],
    ]);
    const rejected = partOf(order, 'Marrow');
    const silent = await refused(move(imani, rejected.id, 'awaiting_acceptance', 'rejected'));
    expect(silent.details).toEqual({ missing: ['reason'] });
    const reason = 'The tofu arrived damaged this morning.';
    await move(imani, rejected.id, 'awaiting_acceptance', 'rejected', { reason });

    const later = await orderOf(order.id);
    expect(partOf(later, 'Marrow')).toMatchObject({ status: 'rejected', statusReason: reason });
    expect(partOf(later, 'Tidewell').status).toBe('awaiting_acceptance');
    expect(later).toMatchObject({ paymentStatus: 'refund_due_demo', refundDue: rejected.total });
    expect(later.exceptions).toMatchObject([{ kind: 'supplier_rejected', isResolved: false }]);
    expect(await stockOf(imani, offerId)).toMatchObject({
      reserved: before.reserved,
      available: before.available,
    });

    await deliver(rowan, partOf(later, 'Tidewell').id);
    await noor('confirmReceipt', {
      params: { id: order.id, supplierOrderId: partOf(later, 'Tidewell').id },
    });
    expect((await orderOf(order.id)).status).toBe('completed');
  });

  it('is settled once by operations, and by nobody without that permission', async () => {
    const order = (await jordan('listAllOrders', {})).data.items.find((entry) =>
      entry.shipments.some((shipment) => shipment.status === 'delivery_failed'),
    );
    const id = order?.id ?? '';
    const open = (await jordan('getAnyOrder', { params: { id } })).data.exceptions.find(
      (exception) => !exception.isResolved,
    );
    const request = {
      params: { id: open?.id ?? '' },
      body: { resolution: 'Agreed a new delivery time by phone.' },
    };
    const casey = await world.as('casey');
    expect((await refused(casey('resolveException', request))).code).toBe('FORBIDDEN');
    const settled = (await jordan('resolveException', request)).data;
    expect(settled.exceptions.find((exception) => exception.id === open?.id)?.isResolved).toBe(true);
    expect((await refused(jordan('resolveException', request))).code).toBe('INVALID_TRANSITION');
  });

  it('can be cancelled by operations until it has left, and the stock comes back', async () => {
    const offerId = idOf.offer('tidewell', 'cottage-cheese:chives-300');
    const before = await stockOf(rowan, offerId);
    const order = await buy(noor, 'marina', [['tidewell', 'cottage-cheese:chives-300', 3]]);
    const part = partOf(order, 'Tidewell').id;
    await move(rowan, part, 'awaiting_acceptance', 'accepted');
    const body = {
      expectedStatus: 'accepted',
      nextStatus: 'cancelled',
      reason: 'The customer moved.',
    } as const;
    const cancelled = (await jordan('interveneInOrder', { params: { id: part }, body })).data;
    expect(cancelled).toMatchObject({ status: 'cancelled', refundDue: cancelled.totals.total });
    expect(await stockOf(rowan, offerId)).toEqual(before);
  });
});

describe('time passing', () => {
  it('cancels what no supplier accepted within four hours, and tells operations', async () => {
    const own = await World.open();
    const [buyer, operations] = [await own.as('sami'), await own.as('jordan')];
    const order = await buy(buyer, 'marina', [['lantern-lentil', 'freekeh:500', 1]]);
    own.passHours(3.9);
    await own.settle();
    const status = async () => (await buyer('getOrder', { params: { id: order.id } })).data.supplierOrders[0];
    expect((await status())?.status).toBe('awaiting_acceptance');
    own.passHours(0.2);
    await own.settle();
    expect(await status()).toMatchObject({ status: 'cancelled', statusReason: 'NOT_ACCEPTED_IN_TIME' });

    const tasks = (await operations('getAdminOverview', {})).data.tasks;
    expect(tasks.find((task) => task.kind === 'resolve_exceptions')?.count).toBeGreaterThan(0);
    const inbox = (await buyer('listNotifications', {})).data.items;
    expect(inbox[0]).toMatchObject({ template: 'delivery_status_changed' });
    await own.close();
  });

  it('completes a delivery two days after it arrived, unless the customer did', async () => {
    const own = await World.open();
    const [buyer, seller] = [await own.as('sami'), await own.as('rowan')];
    const order = await buy(buyer, 'marina', [['tidewell', 'freekeh:500', 1]]);
    const part = order.supplierOrders[0]?.id ?? '';
    await deliver(seller, part);
    own.passHours(47);
    await own.settle();
    const read = async () => (await buyer('getOrder', { params: { id: order.id } })).data;
    expect((await read()).status).toBe('delivered');
    own.passHours(1.1);
    await own.settle();
    expect((await read()).status).toBe('completed');
    expect((await read()).supplierOrders[0]?.timeline.at(-1)).toMatchObject({ by: 'system' });
    await own.close();
  });
});

describe('a supplier’s numbers', () => {
  it('come from the orders themselves', async () => {
    const own = await World.open();
    const elif = await own.as('elif');
    const orders = (await elif('listSupplierOrders', { query: { limit: 48 } })).data;
    const report = (await elif('getSupplierAnalytics', { query: { days: 30 } })).data;
    expect(report.ordersByStatus.reduce((sum, { count }) => sum + count, 0)).toBe(orders.total);
    const value = orders.items
      .filter((order) => order.status !== 'rejected' && order.status !== 'cancelled')
      .reduce((sum, order) => sum + order.total.amountMinor, 0);
    expect(report.orderValue).toEqual(aed(value / 100));
    await own.close();
  });
});
