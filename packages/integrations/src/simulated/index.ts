import {
  type EvidenceStore,
  FeedError,
  type LabelReader,
  type Providers,
  type SupplierFeed,
} from '../index.ts';
import { renderLabelImage } from './label-image.ts';
import { type SampleLabel, sampleLabelId } from './sample-label.ts';

export { renderLabelImage } from './label-image.ts';
export { type LabelContent, type SampleLabel, sampleLabelKey } from './sample-label.ts';

export interface SimulationSettings {
  readonly labels: readonly SampleLabel[];
  /** Suppliers whose stock system is always down, to show what that looks like. */
  readonly failingSupplierIds: ReadonlySet<string>;
}

/** Stand-ins that never open a network connection. Everything they return is predictable. */
export function createSimulatedProviders({ labels, failingSupplierIds }: SimulationSettings): Providers {
  const labelFor = (storageKey: string): SampleLabel => {
    const label = labels.find((entry) => entry.id === sampleLabelId(storageKey));
    if (!label) throw new Error(`No sample label is stored as ${storageKey}`);
    return label;
  };

  const evidence: EvidenceStore = {
    read: async (storageKey) => ({
      mediaType: 'image/svg+xml',
      bytes: new TextEncoder().encode(renderLabelImage(labelFor(storageKey).printed)),
    }),
  };

  const labelReader: LabelReader = {
    name: 'simulated-reader-1',
    isSimulated: true,
    read: async (_file, storageKey) => {
      const { printed, misread, confidence } = labelFor(storageKey);
      const nutrition = { ...printed.nutrition, ...misread.nutrition };
      return { content: { ...printed, ...misread, nutrition }, confidence };
    },
  };

  const supplierFeed: SupplierFeed = {
    readStock: async (supplierId, offers, now) => {
      if (failingSupplierIds.has(supplierId)) throw new FeedError('SIMULATED_TIMEOUT');
      // The pretend system agrees with what NUTRIVA knows and confirms it again.
      return offers.map(({ offerId, onHand }) => ({
        offerId,
        onHand,
        sourceEventAt: now,
        externalEventId: `sim-${offerId}-${now.getTime()}`,
      }));
    },
  };

  return {
    evidence,
    labelReader,
    supplierFeed,
    payments: {
      name: 'simulated',
      // No card details exist anywhere in the demo, so there is nothing that could be charged.
      pay: async ({ orderId, idempotencyKey }) => ({
        status: 'paid_demo',
        providerReference: `sim-pay-${orderId}`,
        externalEventId: `sim-pay-${idempotencyKey}`,
      }),
    },
    messages: { send: async () => 'simulated' },
  };
}
