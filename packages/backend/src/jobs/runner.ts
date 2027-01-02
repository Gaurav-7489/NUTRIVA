import type { TransitionRequest } from '@nutriva/contracts';
import { operations, orders, suppliers } from '@nutriva/db';
import type { SystemReason } from '@nutriva/domain';
import { type Dependencies, systemContext } from '../context.ts';
import { moveSupplierOrder } from '../modules/orders.ts';
import { Problem } from '../problem.ts';
import { handleEvent } from './reactions.ts';
import { JOBS } from './work.ts';

const POLL_MS = 500;
const LEASE_MS = 60_000;
const MAX_EVENT_ATTEMPTS = 5;
const HOUR_MS = 60 * 60 * 1000;
const NOT_ACCEPTED_IN_TIME: SystemReason = 'NOT_ACCEPTED_IN_TIME';

export interface JobRunner {
  /** Does everything that is due now and returns when nothing is left. */
  drain(): Promise<void>;
  /** Keeps draining in the background until `stop`. */
  start(): void;
  stop(): Promise<void>;
}

/** 1, 4, 16 and 64 seconds: quick enough for a hiccup, patient enough for a restart. */
const retryAfter = (attempts: number, now: Date): Date =>
  new Date(now.getTime() + 1000 * 4 ** (attempts - 1));

const describe = (error: unknown): string =>
  (error instanceof Error ? `${error.name}: ${error.message}` : String(error)).slice(0, 300);

/**
 * Carries out work that nobody is waiting for. Any number of runners may share one database: an
 * event is locked while it is handled and a job is leased, so neither is done twice.
 */
export function createJobRunner(dependencies: Dependencies): JobRunner {
  const { store, clock, policies, reportError } = dependencies;
  let isStopping = false;
  let timer: NodeJS.Timeout | undefined;
  let current: Promise<void> = Promise.resolve();

  async function handleNextEvent(): Promise<boolean> {
    let claimed = undefined as Awaited<ReturnType<typeof operations.claimNextEvent>>;
    try {
      await store.transaction(async (tx) => {
        claimed = await operations.claimNextEvent(tx, clock());
        if (claimed) await handleEvent(systemContext(dependencies, 'notify', tx), claimed);
      });
    } catch (error) {
      if (!claimed) throw error;
      const { id: eventId, eventType } = claimed;
      const attempts = claimed.attempts + 1;
      reportError(error, `event ${eventType} ${eventId}, attempt ${attempts}`);
      const retryAt = attempts < MAX_EVENT_ATTEMPTS ? retryAfter(attempts, clock()) : null;
      await operations.markEventFailed(store.db, { eventId, error: describe(error), retryAt });
    }
    return claimed !== undefined;
  }

  async function runNextJob(): Promise<boolean> {
    const leasedAt = clock();
    const job = await operations.leaseNextJob(store.db, leasedAt, new Date(leasedAt.getTime() + LEASE_MS));
    if (!job) return false;
    const { work, giveUp } = JOBS[job.kind as operations.JobKind];
    try {
      const applyEffects = await work(systemContext(dependencies, job.kind, store.db), job.payload);
      await store.transaction(async (tx) => {
        // First, so a runner whose lease ran out writes nothing at all.
        if (!(await operations.finishJob(tx, job, clock()))) return;
        await applyEffects(systemContext(dependencies, job.kind, tx));
      });
    } catch (error) {
      reportError(error, `job ${job.kind} ${job.id}, attempt ${job.attempts}`);
      const now = clock();
      const retryAt = job.attempts < job.maxAttempts ? retryAfter(job.attempts, now) : null;
      await store.transaction(async (tx) => {
        const isOurs = await operations.failJob(tx, job, { error: describe(error), retryAt, now });
        if (isOurs && !retryAt) await giveUp(systemContext(dependencies, job.kind, tx), job.payload);
      });
    }
    return true;
  }

  async function closeOverdue(supplierOrderId: string, request: TransitionRequest): Promise<void> {
    try {
      await store.transaction(async (tx) => {
        const record = await orders.findSupplierOrder(tx, supplierOrderId);
        if (record)
          await moveSupplierOrder(systemContext(dependencies, 'close_overdue', tx), record, request);
      });
    } catch (error) {
      // Somebody moved the order a moment earlier. Then there is nothing left to do.
      if (!(error instanceof Problem)) reportError(error, `overdue order ${supplierOrderId}`);
    }
  }

  /** Work that becomes due because time passed, not because somebody did something. */
  async function sweep(): Promise<void> {
    const now = clock();
    await operations.deleteExpiredSearchContexts(store.db, now);
    for (const { supplierId, nextSyncAt } of await suppliers.findDueConnections(store.db, now)) {
      await operations.enqueueJob(store.db, {
        kind: 'sync_supplier_stock',
        dedupeKey: `sync_supplier_stock:${supplierId}:${nextSyncAt?.toISOString() ?? 'first'}`,
        payload: { supplierId },
        runAt: now,
      });
    }
    const deliveredBefore = new Date(now.getTime() - policies.autoCompleteAfterHours * HOUR_MS);
    const { unaccepted, delivered } = await orders.findOverdueOrders(store.db, now, deliveredBefore);
    for (const id of unaccepted) {
      await closeOverdue(id, {
        expectedStatus: 'awaiting_acceptance',
        nextStatus: 'cancelled',
        reason: NOT_ACCEPTED_IN_TIME,
      });
    }
    for (const id of delivered) {
      await closeOverdue(id, { expectedStatus: 'delivered', nextStatus: 'completed' });
    }
  }

  async function drain(): Promise<void> {
    await sweep();
    let hasMore = true;
    while (hasMore && !isStopping) hasMore = (await handleNextEvent()) || (await runNextJob());
  }

  function loop(): void {
    current = drain()
      .catch((error: unknown) => reportError(error, 'job runner'))
      .then(() => {
        if (!isStopping) timer = setTimeout(loop, POLL_MS);
      });
  }

  return {
    drain,
    start: loop,
    stop: async () => {
      isStopping = true;
      clearTimeout(timer);
      await current;
    },
  };
}
