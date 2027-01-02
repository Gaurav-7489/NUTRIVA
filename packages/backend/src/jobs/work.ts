import { offers, operations, submissions, suppliers } from '@nutriva/db';
import { isChannelOnByDefault, NOTIFICATION_CHANNELS } from '@nutriva/domain';
import { FeedError, type FeedOffer, type FeedReading } from '@nutriva/integrations';
import { z } from 'zod';
import type { Context } from '../context.ts';
import { readingSchema } from '../modules/submissions.ts';
import { applyStockReport } from '../modules/supplier-offers.ts';
import { emit } from '../record.ts';

const SYNC_EVERY_MS = 30 * 60 * 1000;

/** Written in one transaction together with the completion of the job. */
type Effects = (context: Context) => Promise<void>;
const NOTHING: Effects = async () => {};

interface Job {
  /** Talks to the outside world. No transaction is open, so a slow partner holds up nobody. */
  work(context: Context, payload: unknown): Promise<Effects>;
  /** What is still owed to people when every attempt has failed. */
  giveUp(context: Context, payload: unknown): Promise<void>;
}

function job<Payload>(definition: {
  payload: z.ZodType<Payload>;
  work: (context: Context, payload: Payload) => Promise<Effects>;
  giveUp?: (context: Context, payload: Payload) => Promise<void>;
}): Job {
  return {
    work: (context, raw) => definition.work(context, definition.payload.parse(raw)),
    giveUp: async (context, raw) => definition.giveUp?.(context, definition.payload.parse(raw)),
  };
}

// Reading a label --------------------------------------------------------------------------------

async function finishReading(
  context: Context,
  jobId: string,
  outcome: { result: unknown; errorCode: string | null },
): Promise<void> {
  const { db, now: finishedAt, providers } = context;
  const reading = await submissions.findExtractionJob(db, jobId);
  if (!reading) return;
  const { organisationId } = reading;
  await submissions.finishExtractionJob(db, {
    id: jobId,
    reader: providers.labelReader.name,
    finishedAt,
    ...outcome,
  });
  const subject = { id: jobId, version: 1, tenantId: organisationId };
  await emit(context, 'LabelRead', subject, { jobId, organisationId, succeeded: !outcome.errorCode });
}

const extractLabel = job({
  payload: z.object({ extractionJobId: z.string() }),
  work: async ({ db, providers }, { extractionJobId }) => {
    const request = await submissions.findExtractionJob(db, extractionJobId);
    if (!request) return NOTHING;
    const { labelReader, evidence } = providers;
    const file = await evidence.read(request.storageKey);
    const output = await labelReader.read(file, request.storageKey);
    // The reader is not trusted. Whatever does not have the agreed shape was not read.
    const reading = readingSchema.safeParse({ ...output, isSimulated: labelReader.isSimulated });
    return (context) =>
      finishReading(
        context,
        extractionJobId,
        reading.success
          ? { result: reading.data, errorCode: null }
          : { result: null, errorCode: 'UNREADABLE_RESULT' },
      );
  },
  giveUp: (context, { extractionJobId }) =>
    finishReading(context, extractionJobId, { result: null, errorCode: 'READER_UNAVAILABLE' }),
});

// Reading a supplier's stock ---------------------------------------------------------------------

const syncSupplierStock = job({
  payload: z.object({ supplierId: z.string() }),
  work: async ({ db, now, providers }, { supplierId }) => {
    // A partner learns only what it needs to answer. Prices and other suppliers stay here.
    const known = (await offers.loadOffers(db, { supplierId }, null)).map(
      ({ offerId, sku, onHand }): FeedOffer => ({ offerId, sku, onHand }),
    );
    let readings: readonly FeedReading[] = [];
    let error: string | null = null;
    try {
      readings = await providers.supplierFeed.readStock(supplierId, known, now);
    } catch (failure) {
      // An unreachable partner is an everyday event with its own status, not a broken job.
      if (!(failure instanceof FeedError)) throw failure;
      error = failure.message;
    }
    return async (context) => {
      const supplier = await suppliers.findSupplier(context.db, supplierId);
      if (!supplier) return;
      const current = await offers.loadOffers(context.db, { supplierId }, null);
      for (const { offerId, onHand, sourceEventAt, externalEventId } of readings) {
        const record = current.find((offer) => offer.offerId === offerId);
        const report = { onHand, source: 'simulated_feed', sourceEventAt, externalEventId } as const;
        if (record) await applyStockReport(context, record, report);
      }
      if (error && supplier.connectionStatus !== 'failing') {
        const { organisationId, tradingName: name, version } = supplier;
        const subject = { id: supplierId, version, tenantId: organisationId };
        await emit(context, 'SupplierFeedFailed', subject, { supplierId, organisationId, name });
      }
      const nextSyncAt = new Date(context.now.getTime() + SYNC_EVERY_MS);
      await suppliers.recordSync(context.db, { supplierId, error, nextSyncAt, now: context.now });
    };
  },
});

// Sending a message outside the app --------------------------------------------------------------

const deliverMessage = job({
  payload: z.object({ notificationId: z.string(), channel: z.enum(NOTIFICATION_CHANNELS) }),
  work: async ({ db, providers }, { notificationId, channel }) => {
    const message = await operations.findPersonalNotification(db, notificationId);
    if (!message) return NOTHING;
    const { userId, category, template, locale } = message;
    // Permission is read at the last moment, so a choice made a second ago already counts.
    const choice = (await operations.listPreferences(db, userId)).find(
      (entry) => entry.channel === channel && entry.category === category,
    );
    const mayContact = choice?.isEnabled ?? isChannelOnByDefault(channel, category);
    const outcome = mayContact
      ? await providers.messages.send({ notificationId, channel, template, locale })
      : 'no_permission';
    return (context) =>
      operations.recordDelivery(context.db, { notificationId, channel, outcome, now: context.now });
  },
  giveUp: ({ db, now }, { notificationId, channel }) =>
    operations.recordDelivery(db, { notificationId, channel, outcome: 'failed', now }),
});

export const JOBS: Readonly<Record<operations.JobKind, Job>> = {
  extract_label: extractLabel,
  sync_supplier_stock: syncSupplierStock,
  deliver_message: deliverMessage,
};
