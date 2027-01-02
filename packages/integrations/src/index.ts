import type { NotificationChannel } from '@nutriva/domain';

/**
 * What NUTRIVA needs from the outside world. The backend depends on these shapes only. Real
 * adapters arrive in Stage 08 behind approval gates. Today only `./simulated` implements them.
 */

export interface StoredFile {
  readonly mediaType: string;
  readonly bytes: Uint8Array;
}

/** Private files. Access is decided before this is called. */
export interface EvidenceStore {
  read(storageKey: string): Promise<StoredFile>;
}

/**
 * Turns a label image into candidate facts. The output is untrusted: the backend validates its
 * shape, and nothing becomes public until a person has compared it with the image.
 */
export interface LabelReader {
  readonly name: string;
  readonly isSimulated: boolean;
  read(
    file: StoredFile,
    storageKey: string,
  ): Promise<{ readonly content: unknown; readonly confidence: unknown }>;
}

export interface PaymentRequest {
  readonly orderId: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly idempotencyKey: string;
}
export interface PaymentResult {
  /** Only a simulated outcome exists. A live status needs gate G4 and a new adapter. */
  readonly status: 'paid_demo';
  readonly providerReference: string;
  readonly externalEventId: string;
}
export interface PaymentProvider {
  readonly name: 'simulated';
  pay(request: PaymentRequest): Promise<PaymentResult>;
}

export interface OutboundMessage {
  readonly notificationId: string;
  readonly channel: NotificationChannel;
  readonly template: string;
  readonly locale: string;
}
/** Email, WhatsApp and browser push. `simulated` means the message went nowhere. */
export interface MessageSender {
  send(message: OutboundMessage): Promise<'simulated' | 'sent'>;
}

export interface FeedOffer {
  readonly offerId: string;
  readonly sku: string;
  readonly onHand: number;
}
export interface FeedReading {
  readonly offerId: string;
  readonly onHand: number;
  readonly sourceEventAt: Date;
  readonly externalEventId: string;
}
export class FeedError extends Error {
  override readonly name = 'FeedError';
}
/** A supplier's own stock system. Throws `FeedError` when it cannot be reached. */
export interface SupplierFeed {
  readStock(supplierId: string, offers: readonly FeedOffer[], now: Date): Promise<readonly FeedReading[]>;
}

export interface Providers {
  readonly evidence: EvidenceStore;
  readonly labelReader: LabelReader;
  readonly payments: PaymentProvider;
  readonly messages: MessageSender;
  readonly supplierFeed: SupplierFeed;
}
