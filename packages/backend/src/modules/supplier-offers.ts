import { requireActor, type SupplierActor } from '@nutriva/auth';
import type { coreEndpoints, SupplierOffer } from '@nutriva/contracts';
import { catalogue, offers, submissions } from '@nutriva/db';
import { availableStock, decideStockUpdate, money, type StockSource, stockFreshness } from '@nutriva/domain';
import type { Context, HandlersOf } from '../context.ts';
import { localised } from '../present.ts';
import { found, invalidField, notFound, Problem, staleVersion } from '../problem.ts';
import { audit, emit } from '../record.ts';

/** Clocks disagree a little. A report from further ahead than this is a mistake. */
const CLOCK_TOLERANCE_MS = 60_000;

export function presentSupplierOffer(context: Context, record: offers.OfferRecord): SupplierOffer {
  const { locale, now, policies } = context;
  return {
    id: record.offerId,
    version: record.version,
    sku: record.sku,
    product: {
      variantId: record.variantId,
      name: localised(locale, record.nameEn, record.nameAr),
      option: localised(locale, record.optionEn, record.optionAr),
      pack: { quantity: record.packQuantity, unit: record.packUnit },
      storage: record.storageClass,
      isPublished: record.variantStatus === 'published',
    },
    price: money(record.unitPriceMinor),
    minQuantity: record.minQuantity,
    maxQuantity: record.maxQuantity,
    status: record.offerStatus,
    stock: {
      onHand: record.onHand,
      reserved: record.reserved,
      available: availableStock(record.onHand, record.reserved),
      source: record.stockSource,
      freshness: stockFreshness(record.sourceEventAt, now, policies.freshness[record.stockSource]),
      confirmedAt: record.sourceEventAt.toISOString(),
    },
    isSimulated: record.isSimulated,
  };
}

async function loadOwn(context: Context, actor: SupplierActor, offerId: string): Promise<offers.OfferRecord> {
  const [record] = await offers.loadOffers(context.db, { offerIds: [offerId] }, null);
  if (!record || record.supplierId !== actor.supplierId) throw notFound('Offer');
  return record;
}

const subjectOf = (record: offers.OfferRecord) => ({
  id: record.offerId,
  version: record.version,
  tenantId: record.organisationId,
});

export interface StockReport {
  readonly onHand: number;
  readonly source: StockSource;
  readonly sourceEventAt: Date;
  readonly externalEventId: string | null;
}

/** One path for counts typed by a person and for counts sent by a supplier's system. */
export async function applyStockReport(context: Context, record: offers.OfferRecord, report: StockReport) {
  const { db, now } = context;
  const { offerId, variantId } = record;
  const decision = decideStockUpdate(record, report);
  if (!decision.apply && decision.reason === 'duplicate_event') return 'duplicate_event';
  const outcome = decision.apply ? 'applied' : 'older_event';
  const isNew = await offers.recordStockEvent(db, { offerId, ...report, outcome, now });
  if (!isNew) return 'duplicate_event';
  // A confirmation of the same quantity is recorded, but it changes nothing anybody can see.
  if (outcome === 'applied' && report.onHand !== record.onHand) {
    await emit(context, 'OfferStockUpdated', subjectOf(record), { offerId, variantId });
  }
  return outcome;
}

type OfferEndpoints = Pick<
  typeof coreEndpoints,
  'listSupplierOffers' | 'createOffer' | 'updateOffer' | 'updateStock'
>;

export const supplierOfferHandlers: HandlersOf<OfferEndpoints> = {
  listSupplierOffers: async (context) => {
    const { supplierId } = requireActor(context.actor, 'supplier');
    const records = await offers.loadOffers(context.db, { supplierId }, null);
    return { items: records.map((record) => presentSupplierOffer(context, record)) };
  },

  createOffer: async (context, { body }) => {
    const { db, now } = context;
    const actor = requireActor(context.actor, 'supplier');
    const { supplierId } = actor;
    const { variantId, sku } = body;
    const [published] = await catalogue.findPublishedProducts(db, { variantIds: [variantId] });
    // Another supplier's unpublished product stays unknown, so this is a plain 404.
    if (!published) found(await submissions.findLatestRevision(db, variantId, supplierId), 'Product');
    for (const existing of await offers.loadOffers(db, { supplierId }, null)) {
      if (existing.variantId === variantId) {
        throw new Problem('ALREADY_EXISTS', 'You already have an offer for this product', {
          details: { offerId: existing.offerId },
        });
      }
      if (existing.sku === sku) {
        throw new Problem('ALREADY_EXISTS', 'You already use this SKU', {
          fieldErrors: { sku: ['You already use this SKU'] },
        });
      }
    }
    const id = context.newId();
    await offers.createOffer(db, {
      id,
      supplierId,
      variantId,
      sku,
      unitPriceMinor: body.price.amountMinor,
      minQuantity: body.minQuantity,
      status: 'active',
      onHand: body.onHand,
      stockSource: 'manual',
      stockConfirmedAt: now,
      createdBy: actor.userId,
      now,
    });
    const record = await loadOwn(context, actor, id);
    await audit(context, {
      action: 'offer.created',
      entityType: 'offer',
      entityId: id,
      after: { unitPriceMinor: record.unitPriceMinor, onHand: record.onHand },
    });
    await emit(context, 'OfferChanged', subjectOf(record), { offerId: id, variantId });
    return presentSupplierOffer(context, record);
  },

  updateOffer: async (context, { params, body }) => {
    const { db, now } = context;
    const actor = requireActor(context.actor, 'supplier');
    const before = await loadOwn(context, actor, params.id);
    if (body.minQuantity && before.maxQuantity !== null && body.minQuantity > before.maxQuantity) {
      throw invalidField(
        'minQuantity',
        `At most ${before.maxQuantity}, the largest quantity you sell at once`,
      );
    }
    const wasUpdated = await offers.updateOffer(db, {
      offerId: before.offerId,
      supplierId: actor.supplierId,
      expectedVersion: body.expectedVersion,
      unitPriceMinor: body.price?.amountMinor,
      minQuantity: body.minQuantity,
      status: body.status,
      changedBy: actor.userId,
      now,
    });
    if (!wasUpdated) throw staleVersion('The offer');
    const after = await loadOwn(context, actor, params.id);
    const terms = ({ unitPriceMinor, minQuantity, offerStatus }: offers.OfferRecord) => ({
      unitPriceMinor,
      minQuantity,
      status: offerStatus,
    });
    await audit(context, {
      action: 'offer.updated',
      entityType: 'offer',
      entityId: after.offerId,
      before: terms(before),
      after: terms(after),
    });
    await emit(context, 'OfferChanged', subjectOf(after), {
      offerId: after.offerId,
      variantId: after.variantId,
    });
    return presentSupplierOffer(context, after);
  },

  updateStock: async (context, { params, body }) => {
    const { now } = context;
    const actor = requireActor(context.actor, 'supplier');
    const record = await loadOwn(context, actor, params.id);
    const sourceEventAt = body.sourceEventAt ? new Date(body.sourceEventAt) : now;
    if (sourceEventAt.getTime() > now.getTime() + CLOCK_TOLERANCE_MS) {
      throw invalidField('sourceEventAt', 'This time is in the future');
    }
    const { onHand, externalEventId = null } = body;
    const outcome = await applyStockReport(context, record, {
      onHand,
      source: 'manual',
      sourceEventAt,
      externalEventId,
    });
    await audit(context, {
      action: 'stock.reported',
      entityType: 'offer',
      entityId: record.offerId,
      before: { onHand: record.onHand },
      after: { onHand, outcome },
    });
    return { outcome, offer: presentSupplierOffer(context, await loadOwn(context, actor, record.offerId)) };
  },
};
