import { type CalendarDate, daysBetween } from './market-time.ts';
import type { DocumentHealth, DocumentKind, DocumentStatus, StorageClass } from './vocabulary.ts';

export interface SupplierDocument {
  readonly kind: DocumentKind;
  readonly status: DocumentStatus;
  readonly expiresOn: CalendarDate | null;
}

/** A document counts through the day it expires. */
export function documentHealth(
  document: SupplierDocument,
  today: CalendarDate,
  warningDays: number,
): DocumentHealth {
  if (document.status !== 'approved' || document.expiresOn === null) return document.status;
  const remaining = daysBetween(today, document.expiresOn);
  if (remaining < 0) return 'expired';
  return remaining <= warningDays ? 'expiring' : 'approved';
}

/** Needed before any supplier trades. Cold lanes add their own evidence. */
const BASE_DOCUMENTS: readonly DocumentKind[] = ['trade_licence', 'food_registration', 'supplier_agreement'];

export function requiredDocuments(lanes: readonly StorageClass[]): readonly DocumentKind[] {
  return lanes.some((lane) => lane !== 'ambient')
    ? [...BASE_DOCUMENTS, 'cold_chain_validation']
    : BASE_DOCUMENTS;
}

/** Required documents that are absent, undecided, rejected or expired. Empty means current. */
export function outstandingDocuments(
  documents: readonly SupplierDocument[],
  lanes: readonly StorageClass[],
  today: CalendarDate,
): DocumentKind[] {
  return requiredDocuments(lanes).filter((kind) => {
    const held = documents.find((document) => document.kind === kind);
    if (!held) return true;
    const health = documentHealth(held, today, 0);
    return health !== 'approved' && health !== 'expiring';
  });
}
