import { GUEST } from '@nutriva/auth';
import type { Context } from '@nutriva/backend';
import {
  type OrderDetail,
  type SubmissionContent,
  type SupplierOrder,
  submissionContentSchema,
} from '@nutriva/contracts';
import { submissions } from '@nutriva/db';
import type { StorageClass, SupplierOrderStatus } from '@nutriva/domain';
import { liveVariant } from '../catalogue/variants.ts';
import { idOf } from '../ids.ts';
import { SUPPLIER_USERS } from '../people.ts';
import { BUSINESS_ENQUIRIES, PRODUCT_REQUESTS, SEARCHES } from '../stories/demand.ts';
import { type DeliverySeed, ORDERS, type OrderSeed } from '../stories/orders.ts';
import { PROPOSALS, type ProposalSeed, type ProposalStep, SUSPENSIONS } from '../stories/proposals.ts';
import type { SupplierKey } from '../suppliers.ts';
import { fullyVerified, saveLabel } from './catalogue.ts';
import { proposalLabelId } from './labels.ts';
import { actorOf, hoursBefore, perform, type Step, SYSTEM } from './play.ts';

const HOUR_MS = 60 * 60 * 1000;
const hoursAfter = (at: Date, hours: number): Date => new Date(at.getTime() + hours * HOUR_MS);

function workerOf(supplier: SupplierKey) {
  const worker = SUPPLIER_USERS.find((person) => person.supplier === supplier);
  if (!worker) throw new Error(`Nobody works for ${supplier}`);
  return actorOf(worker.key);
}

// Products on their way in -----------------------------------------------------------------------

const contentOf = (content: object): SubmissionContent => submissionContentSchema.parse(content);

/** What the simulated reader makes of the photo. The real job does the same outside a transaction. */
async function readLabel(context: Context, supplierId: string, evidenceId: string): Promise<string> {
  const { db, now, providers } = context;
  const id = context.newId();
  await submissions.createExtractionJob(db, { id, supplierId, evidenceId, createdAt: now });
  const job = await submissions.findExtractionJob(db, id);
  const storageKey = job?.storageKey ?? '';
  const output = await providers.labelReader.read(await providers.evidence.read(storageKey), storageKey);
  await submissions.finishExtractionJob(db, {
    id,
    reader: providers.labelReader.name,
    result: { ...output, isSimulated: true },
    errorCode: null,
    finishedAt: now,
  });
  return id;
}

async function startProposal(context: Context, proposal: ProposalSeed): Promise<string> {
  const { key, supplier, label, corrects, reading, mistake } = proposal;
  const labelId = proposalLabelId(proposal);
  const evidenceId = idOf.evidence(labelId);
  const supplierId = idOf.supplier(supplier);
  await saveLabel(context.db, { id: evidenceId, labelId, supplierId, label, at: context.now });
  if (reading) {
    const extractionJobId = await readLabel(context, supplierId, evidenceId);
    return (await perform(context, 'createSubmission', { body: { extractionJobId } })).id;
  }
  if (!corrects) {
    const content = contentOf({ ...label, ...mistake });
    return (await perform(context, 'createSubmission', { body: { content, evidenceId } })).id;
  }
  if (mistake) throw new Error(`The correction ${key} cannot start with a mistake`);
  const variantId = idOf.variant(corrects);
  const draft = await perform(context, 'createSubmission', { body: { variantId, evidenceId } });
  const body = { expectedVersion: draft.version, content: contentOf(label) };
  return (await perform(context, 'updateSubmission', { params: { id: draft.id }, body })).id;
}

async function advanceProposal(
  context: Context,
  { label, mistake }: ProposalSeed,
  id: string,
  step: ProposalStep,
): Promise<void> {
  const params = { id };
  if (step.do === 'send') {
    let submission = await perform(context, 'getSubmission', { params });
    if (mistake && submission.status === 'correction_required') {
      const body = { expectedVersion: submission.version, content: contentOf(label) };
      submission = await perform(context, 'updateSubmission', { params, body });
    }
    await perform(context, 'submitSubmission', { params, body: { expectedVersion: submission.version } });
    return;
  }
  const { version: expectedVersion, variantId } = await perform(context, 'getReview', { params });
  if (step.do === 'published') {
    const body = { revisionId: id, expectedVersion };
    await perform(context, 'publishProduct', { params: { id: variantId }, body });
    return;
  }
  const { do: outcome, note, fieldNotes } = step;
  await perform(context, 'decideReview', {
    params,
    body: {
      expectedVersion,
      outcome,
      ...(note ? { note } : {}),
      ...(fieldNotes ? { fieldNotes } : {}),
      ...(outcome === 'approved' ? { verified: fullyVerified(label) } : {}),
    },
  });
}

const proposalSteps = (now: Date): Step[] =>
  PROPOSALS.map((proposal) => ({
    key: `proposal:${proposal.key}`,
    at: hoursBefore(now, proposal.createdHoursAgo),
    actor: workerOf(proposal.supplier),
    run: async (context) => {
      const id = await startProposal(context, proposal);
      return proposal.steps.map((step, index) => ({
        key: `proposal:${proposal.key}:${index}:${step.do}`,
        at: hoursBefore(now, step.hoursAgo),
        actor: step.do === 'send' ? workerOf(proposal.supplier) : actorOf('avery'),
        run: (later) => advanceProposal(later, proposal, id, step),
      }));
    },
  }));

const suspensionSteps = (now: Date): Step[] =>
  SUSPENSIONS.map(({ variant, hoursAgo, reason }) => ({
    key: `suspension:${variant}`,
    at: hoursBefore(now, hoursAgo),
    actor: actorOf('avery'),
    run: async (context) => {
      const params = { id: liveVariant(variant).id };
      await perform(context, 'suspendProduct', { params, body: { reason } });
    },
  }));

// Orders -----------------------------------------------------------------------------------------

const PATH = ['accepted', 'preparing', 'packed', 'dispatched', 'delivered', 'completed'] as const;
const TEMPERATURE: Record<StorageClass, number | undefined> = {
  ambient: undefined,
  chilled: 3.4,
  frozen: -19.2,
};

/** Goods arrive in the early afternoon of the promised day, unless that day has not come yet. */
function arrivalOf(order: SupplierOrder, placedAt: Date, now: Date): Date {
  const usual = hoursAfter(placedAt, 22);
  const promised = new Date(`${order.promised.earliest}T13:00:00+04:00`);
  return promised > usual && promised < hoursBefore(now, 6) ? promised : usual;
}

interface Move {
  readonly to: SupplierOrderStatus;
  readonly at: Date;
  readonly by: 'supplier' | 'customer' | 'system';
}

/** Every step up to where the delivery is today. */
function movesOf(order: OrderSeed, delivery: DeliverySeed, child: SupplierOrder, now: Date): Move[] {
  const placedAt = new Date(child.placedAt);
  const arrival = arrivalOf(child, placedAt, now);
  // Lina never confirms that anything arrived, so the system closes her orders after two days.
  const completion: Omit<Move, 'to'> =
    order.customer === 'lina'
      ? { at: hoursAfter(arrival, 48), by: 'system' }
      : { at: hoursAfter(arrival, 5), by: 'customer' };
  const path: readonly Move[] = [
    { to: 'accepted', at: hoursAfter(placedAt, 0.7), by: 'supplier' },
    { to: 'preparing', at: hoursAfter(placedAt, 2), by: 'supplier' },
    { to: 'packed', at: hoursAfter(placedAt, 4), by: 'supplier' },
    { to: 'dispatched', at: hoursAfter(arrival, -5), by: 'supplier' },
    { to: 'delivered', at: arrival, by: 'supplier' },
    { to: 'completed', ...completion },
  ];
  switch (delivery.status) {
    case 'awaiting_acceptance':
      return [];
    case 'rejected':
      return [{ to: 'rejected', at: hoursAfter(placedAt, 1.5), by: 'supplier' }];
    case 'cancelled':
      return [{ to: 'cancelled', at: new Date(child.acceptBy), by: 'system' }];
    case 'delivery_failed':
      return [...path.slice(0, 4), { to: 'delivery_failed', at: arrival, by: 'supplier' }];
    default:
      return path.slice(0, PATH.indexOf(delivery.status) + 1);
  }
}

function deliverySteps(order: OrderSeed, placed: OrderDetail, delivery: DeliverySeed, now: Date): Step[] {
  const { supplier, lane, reason, settled } = delivery;
  const child = placed.supplierOrders.find(
    (entry) => entry.supplier.id === idOf.supplier(supplier) && entry.lane === lane,
  );
  if (!child) throw new Error(`${order.key} has no ${lane} delivery from ${supplier}`);
  const name = `order:${order.key}:${supplier}:${lane}`;
  const actors = { supplier: workerOf(supplier), customer: actorOf(order.customer), system: SYSTEM };

  let expectedStatus: SupplierOrderStatus = child.status;
  const steps = movesOf(order, delivery, child, now).map(({ to, at, by }): Step => {
    const from = expectedStatus;
    expectedStatus = to;
    return {
      key: `${name}:${to}`,
      at,
      actor: actors[by],
      run: async (context) => {
        if (by === 'customer') {
          const params = { id: placed.id, supplierOrderId: child.id };
          await perform(context, 'confirmReceipt', { params });
          return;
        }
        const temperature = TEMPERATURE[lane];
        const body = {
          expectedStatus: from,
          nextStatus: to,
          ...(reason && to === delivery.status ? { reason } : {}),
          ...(to === 'dispatched' ? { trackingReference: context.newReference('TRK') } : {}),
          ...(to === 'dispatched' && temperature !== undefined
            ? { dispatchTemperatureCelsius: temperature }
            : {}),
        };
        const params = { id: child.id };
        if (by === 'supplier') await perform(context, 'transitionSupplierOrder', { params, body });
        else await perform(context, 'interveneInOrder', { params, body });
      },
    };
  });
  const problem = steps.at(-1);
  if (!settled || !problem) return steps;
  return [
    ...steps,
    {
      key: `${name}:settled`,
      at: hoursAfter(problem.at, 18),
      actor: actorOf('jordan'),
      run: async (context) => {
        const { exceptions } = await perform(context, 'getAnyOrder', { params: { id: placed.id } });
        const open = exceptions.find((entry) => entry.supplierOrderId === child.id && !entry.isResolved);
        const params = { id: open?.id ?? '' };
        await perform(context, 'resolveException', { params, body: { resolution: settled } });
      },
    },
  ];
}

const orderSteps = (now: Date): Step[] =>
  ORDERS.map((order) => ({
    key: `order:${order.key}`,
    at: hoursBefore(now, order.hoursAgo),
    actor: actorOf(order.customer),
    run: async (context) => {
      let { cart } = await perform(context, 'createCart', {});
      for (const [supplier, variant, quantity] of order.lines) {
        cart = await perform(context, 'addCartItem', {
          params: { id: cart.id },
          body: { offerId: idOf.offer(supplier, variant), quantity, expectedVersion: cart.version },
        });
      }
      const { id: quoteId, termsVersion: acceptedTermsVersion } = await perform(context, 'createQuote', {
        body: { cartId: cart.id, cartVersion: cart.version, zoneId: idOf.zone(order.zone) },
      });
      const placed = await perform(context, 'confirmQuote', { body: { quoteId, acceptedTermsVersion } });
      if (placed.supplierOrders.length !== order.deliveries.length) {
        throw new Error(`${order.key} became ${placed.supplierOrders.length} deliveries`);
      }
      return order.deliveries.flatMap((delivery) => deliverySteps(order, placed, delivery, now));
    },
  }));

// Demand -----------------------------------------------------------------------------------------

const searchSteps = (now: Date): Step[] =>
  SEARCHES.flatMap(({ query, locale, zone, hoursAgo }) =>
    hoursAgo.map((hours) => ({
      key: `search:${query}:${hours}`,
      at: hoursBefore(now, hours),
      actor: GUEST,
      run: async (context) => {
        const zoneId = zone && idOf.zone(zone);
        await perform({ ...context, locale }, 'search', { body: { query, limit: 1, zoneId } });
      },
    })),
  );

const requestSteps = (now: Date): Step[] =>
  PRODUCT_REQUESTS.map(({ key, wanted, category, zone, locale, hoursAgo, triage }) => ({
    key: `product-request:${key}`,
    at: hoursBefore(now, hoursAgo),
    actor: GUEST,
    run: async (context) => {
      const body = { wanted, categoryCode: category, zoneId: zone && idOf.zone(zone) };
      const { reference } = await perform({ ...context, locale }, 'requestProduct', { body });
      if (!triage) return;
      return [
        {
          key: `product-request:${key}:${triage.status}`,
          at: hoursBefore(now, triage.hoursAgo),
          actor: actorOf('jordan'),
          run: async (later) => {
            const { items } = await perform(later, 'listProductRequests', {});
            const params = { id: items.find((item) => item.reference === reference)?.id ?? '' };
            await perform(later, 'triageProductRequest', { params, body: { status: triage.status } });
          },
        },
      ];
    },
  }));

const enquirySteps = (now: Date): Step[] =>
  BUSINESS_ENQUIRIES.map(
    ({ key, organisation, email, interest, monthlyQuantity, zone, hoursAgo, triage }) => ({
      key: `business-enquiry:${key}`,
      at: hoursBefore(now, hoursAgo),
      actor: GUEST,
      run: async (context) => {
        const { reference } = await perform(context, 'sendBusinessEnquiry', {
          body: {
            organisationName: organisation,
            contactEmail: email,
            interest,
            monthlyQuantity,
            zoneId: zone && idOf.zone(zone),
            consent: true,
          },
        });
        if (!triage) return;
        return [
          {
            key: `business-enquiry:${key}:${triage.status}`,
            at: hoursBefore(now, triage.hoursAgo),
            actor: actorOf('jordan'),
            run: async (later) => {
              const { items } = await perform(later, 'listBusinessEnquiries', {});
              const params = { id: items.find((item) => item.reference === reference)?.id ?? '' };
              await perform(later, 'triageBusinessEnquiry', { params, body: { status: triage.status } });
            },
          },
        ];
      },
    }),
  );

/** Everything that happened before the demo starts, in no particular order. */
export const historySteps = (now: Date): Step[] => [
  ...proposalSteps(now),
  ...suspensionSteps(now),
  ...orderSteps(now),
  ...searchSteps(now),
  ...requestSteps(now),
  ...enquirySteps(now),
];
