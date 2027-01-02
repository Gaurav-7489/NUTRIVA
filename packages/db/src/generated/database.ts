// Generated from packages/db/migrations by scripts/generate-db-types.ts. Do not edit.
import type { Generated, GeneratedAlways } from 'kysely';

export interface IdentityMembershipsTable {
  userId: string;
  organisationId: string;
  role: 'owner' | 'member';
  createdAt: Generated<Date>;
}

export interface IdentityOrganisationsTable {
  id: string;
  name: string;
  createdAt: Generated<Date>;
}

export interface IdentityOtpChallengesTable {
  id: string;
  contact: string;
  codeHash: string;
  attempts: Generated<number>;
  createdAt: Generated<Date>;
  expiresAt: Date;
  consumedAt: Date | null;
}

export interface IdentitySessionsTable {
  id: string;
  userId: string;
  tokenHash: string;
  actorKind: 'customer' | 'supplier' | 'staff';
  organisationId: string | null;
  createdAt: Generated<Date>;
  expiresAt: Date;
  revokedAt: Date | null;
}

export interface IdentityStaffRolesTable {
  userId: string;
  role: 'reviewer' | 'operations' | 'support' | 'finance' | 'analyst' | 'super_admin';
  grantedAt: Generated<Date>;
}

export interface IdentityUsersTable {
  id: string;
  displayName: string;
  email: string | null;
  phone: string | null;
  locale: Generated<'en' | 'ar'>;
  isSimulated: boolean;
  createdAt: Generated<Date>;
}

export interface SupplyDeliveryCoverageTable {
  profileId: string;
  zoneId: string;
  feeMinor: number;
  freeOverMinor: number | null;
  minimumOrderMinor: Generated<number>;
}

export interface SupplyDeliveryZonesTable {
  id: string;
  code: string;
  nameEn: string;
  nameAr: string;
  position: number;
  isSimulated: boolean;
}

export interface SupplyFulfilmentProfilesTable {
  id: string;
  supplierId: string;
  lane: 'ambient' | 'chilled' | 'frozen';
  cutoffHour: number;
  closedWeekdays: Generated<number[]>;
  leadDaysMin: number;
  leadDaysMax: number;
  isApproved: Generated<boolean>;
  version: Generated<number>;
}

export interface SupplyPriceHistoryTable {
  id: string;
  offerId: string;
  unitPriceMinor: number;
  changedBy: string | null;
  changedAt: Date;
}

export interface SupplyStockEventsTable {
  id: string;
  offerId: string;
  onHand: number;
  source: 'manual' | 'import' | 'simulated_feed';
  sourceEventAt: Date;
  externalEventId: string | null;
  outcome: 'applied' | 'older_event';
  receivedAt: Generated<Date>;
}

export interface SupplyStockRecordsTable {
  offerId: string;
  onHand: number;
  reserved: Generated<number>;
  source: 'manual' | 'import' | 'simulated_feed';
  sourceEventAt: Date;
  externalEventId: string | null;
  version: Generated<number>;
  updatedAt: Generated<Date>;
}

export interface SupplySupplierConnectionsTable {
  supplierId: string;
  kind: 'manual' | 'simulated_feed';
  status: 'healthy' | 'failing' | 'paused';
  secretReference: string | null;
  failureCount: Generated<number>;
  lastError: string | null;
  lastSuccessAt: Date | null;
  nextSyncAt: Date | null;
  updatedAt: Generated<Date>;
}

export interface SupplySupplierDocumentsTable {
  id: string;
  supplierId: string;
  kind: 'trade_licence' | 'food_registration' | 'supplier_agreement' | 'halal_certificate' | 'cold_chain_validation';
  status: 'missing' | 'pending_review' | 'approved' | 'rejected';
  reference: string | null;
  expiresOn: string | null;
  reason: string | null;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  version: Generated<number>;
  updatedAt: Generated<Date>;
}

export interface SupplySupplierOffersTable {
  id: string;
  supplierId: string;
  variantId: string;
  sku: string;
  unitPriceMinor: number;
  currency: Generated<'AED'>;
  minQuantity: Generated<number>;
  maxQuantity: number | null;
  status: 'active' | 'paused' | 'withdrawn';
  priceValidFrom: Date;
  priceValidUntil: Date | null;
  version: Generated<number>;
  createdAt: Generated<Date>;
  updatedAt: Generated<Date>;
}

export interface SupplySupplierPerformanceBaselinesTable {
  supplierId: string;
  fulfilled: number;
  failed: number;
  isSimulated: boolean;
}

export interface SupplySuppliersTable {
  id: string;
  organisationId: string;
  slug: string;
  legalName: string;
  tradingName: string;
  summary: string | null;
  contactEmail: string;
  origin: 'application' | 'invitation';
  status: 'documentation_pending' | 'submitted' | 'in_review' | 'correction_required' | 'approved' | 'active' | 'suspended' | 'rejected';
  statusReason: string | null;
  lanes: Generated<('ambient' | 'chilled' | 'frozen')[]>;
  requestedCategories: Generated<string[]>;
  isSimulated: boolean;
  version: Generated<number>;
  createdAt: Generated<Date>;
  updatedAt: Generated<Date>;
}

export interface CatalogueBrandsTable {
  id: string;
  slug: string;
  nameEn: string;
  nameAr: string;
  isSimulated: boolean;
}

export interface CatalogueCategoriesTable {
  id: string;
  code: 'meat-poultry' | 'seafood' | 'dairy' | 'plant-protein' | 'beverages' | 'snacks' | 'bakery' | 'breakfast' | 'ready-meals' | 'ingredients' | 'supplements';
  parentId: string | null;
  nameEn: string;
  nameAr: string;
  position: number;
  isVisible: Generated<boolean>;
  isPurchasable: Generated<boolean>;
}

export interface CatalogueCategoryRuleVersionsTable {
  id: string;
  categoryId: string;
  version: number;
  status: 'draft' | 'approved' | 'retired';
  requiredNutrients: ('protein' | 'energy' | 'fat' | 'saturated_fat' | 'carbohydrate' | 'sugars' | 'fibre' | 'salt')[];
  minProteinPerHundred: number | null;
  permittedStorage: ('ambient' | 'chilled' | 'frozen')[];
  registrationRequired: Generated<boolean>;
  note: string;
  createdAt: Generated<Date>;
}

export interface CatalogueExtractionJobsTable {
  id: string;
  supplierId: string;
  evidenceId: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  reader: string | null;
  result: unknown | null;
  errorCode: string | null;
  createdAt: Generated<Date>;
  finishedAt: Date | null;
}

export interface CatalogueIngredientsTable {
  id: string;
  code: string;
  nameEn: string;
  nameAr: string;
}

export interface CatalogueNutritionFactsTable {
  revisionId: string;
  nutrient: 'protein' | 'energy' | 'fat' | 'saturated_fat' | 'carbohydrate' | 'sugars' | 'fibre' | 'salt';
  value: number | null;
  unit: 'g' | 'kcal';
  basis: 'per_serving' | 'per_100g' | 'per_100ml';
  status: Generated<'unverified' | 'verified' | 'rejected'>;
  confidence: number | null;
  evidenceId: string | null;
  verifiedBy: string | null;
  verifiedAt: Date | null;
}

export interface CatalogueProductClaimsTable {
  revisionId: string;
  kind: 'diet' | 'nutrition' | 'certification';
  code: string;
  status: Generated<'proposed' | 'verified' | 'rejected'>;
  decidedBy: string | null;
  decidedAt: Date | null;
}

export interface CatalogueProductEvidenceTable {
  id: string;
  supplierId: string;
  kind: 'nutrition_label' | 'pack_photo' | 'specification_sheet' | 'registration' | 'certificate';
  fileName: string;
  mediaType: string;
  byteSize: number;
  checksum: string;
  storageKey: string;
  isSimulated: boolean;
  createdAt: Generated<Date>;
}

export interface CatalogueProductRevisionsTable {
  id: string;
  variantId: string;
  revisionNo: number;
  supplierId: string;
  status: 'draft' | 'submitted' | 'in_review' | 'correction_required' | 'resubmitted' | 'rejected' | 'approved' | 'published' | 'suspended' | 'archived';
  source: 'manual' | 'extraction' | 'import';
  extractionJobId: string | null;
  nameEn: string;
  nameAr: string | null;
  summaryEn: string | null;
  summaryAr: string | null;
  storageClass: 'ambient' | 'chilled' | 'frozen';
  servingSize: number | null;
  servingUnit: 'g' | 'ml' | null;
  servingsPerPack: number | null;
  ingredientStatus: Generated<'unverified' | 'verified' | 'rejected'>;
  allergenStatus: Generated<'unverified' | 'verified' | 'rejected'>;
  reviewerId: string | null;
  submittedAt: Date | null;
  publishedAt: Date | null;
  version: Generated<number>;
  createdAt: Generated<Date>;
  updatedAt: Generated<Date>;
}

export interface CatalogueProductVariantsTable {
  id: string;
  productId: string;
  slug: string;
  gtin: string | null;
  optionEn: Generated<string>;
  optionAr: Generated<string>;
  packQuantity: number;
  packUnit: 'g' | 'ml';
  status: Generated<'unpublished' | 'published' | 'suspended' | 'archived'>;
  publishedRevisionId: string | null;
  version: Generated<number>;
  createdAt: Generated<Date>;
  updatedAt: Generated<Date>;
}

export interface CatalogueProductsTable {
  id: string;
  brandId: string;
  categoryId: string;
  nameEn: string;
  createdBySupplierId: string | null;
  createdAt: Generated<Date>;
}

export interface CatalogueReviewDecisionsTable {
  sequence: GeneratedAlways<number>;
  id: string;
  revisionId: string;
  outcome: 'in_review' | 'correction_required' | 'rejected' | 'approved' | 'published' | 'suspended' | 'archived';
  note: string | null;
  fieldNotes: Generated<unknown>;
  decidedBy: string | null;
  decidedAt: Date;
}

export interface CatalogueRevisionAllergensTable {
  revisionId: string;
  allergen: 'milk' | 'egg' | 'gluten' | 'soy' | 'peanut' | 'tree_nut' | 'sesame' | 'fish' | 'crustacean' | 'mollusc' | 'mustard' | 'celery' | 'lupin' | 'sulphite';
  declaration: 'contains' | 'may_contain' | 'unknown';
}

export interface CatalogueRevisionEvidenceTable {
  revisionId: string;
  evidenceId: string;
}

export interface CatalogueRevisionIngredientsTable {
  revisionId: string;
  position: number;
  labelText: string;
  ingredientId: string | null;
}

export interface CatalogueSearchDocumentsTable {
  variantId: string;
  content: string;
  document: GeneratedAlways<string | null>;
}

export interface CommerceCartItemsTable {
  id: string;
  cartId: string;
  offerId: string;
  quantity: number;
  seenPriceMinor: number;
  addedAt: Generated<Date>;
}

export interface CommerceCartsTable {
  id: string;
  tokenHash: string;
  customerId: string | null;
  status: Generated<'active' | 'converted' | 'merged'>;
  version: Generated<number>;
  createdAt: Generated<Date>;
  updatedAt: Generated<Date>;
}

export interface CommerceCheckoutQuotesTable {
  id: string;
  cartId: string;
  cartVersion: number;
  zoneId: string;
  strategy: 'as_selected' | 'cheapest' | 'fastest' | 'fewest_deliveries';
  status: Generated<'open' | 'accepted'>;
  content: unknown;
  totalMinor: number;
  currency: Generated<'AED'>;
  policyVersion: string;
  createdAt: Generated<Date>;
  expiresAt: Date;
}

export interface CommerceInventoryReservationsTable {
  id: string;
  offerId: string;
  supplierOrderId: string;
  quantity: number;
  status: 'held' | 'consumed' | 'released';
  createdAt: Generated<Date>;
  updatedAt: Generated<Date>;
}

export interface CommerceOrderEventsTable {
  sequence: GeneratedAlways<number>;
  id: string;
  orderId: string;
  supplierOrderId: string | null;
  fromStatus: string | null;
  toStatus: string;
  actorKind: 'customer' | 'supplier' | 'staff' | 'system';
  actorId: string | null;
  reason: string | null;
  occurredAt: Date;
}

export interface CommerceOrderExceptionsTable {
  id: string;
  orderId: string;
  supplierOrderId: string;
  kind: 'supplier_rejected' | 'cancelled' | 'delivery_failed';
  detail: string | null;
  createdAt: Generated<Date>;
  resolution: string | null;
  resolvedBy: string | null;
  resolvedAt: Date | null;
}

export interface CommerceOrderItemsTable {
  id: string;
  supplierOrderId: string;
  offerId: string;
  variantId: string;
  revisionId: string;
  quantity: number;
  unitPriceMinor: number;
  lineTotalMinor: number;
  snapshot: unknown;
}

export interface CommerceOrdersTable {
  id: string;
  orderNumber: string;
  customerId: string;
  quoteId: string | null;
  zoneId: string;
  status: 'placed' | 'in_progress' | 'partially_delivered' | 'delivered' | 'completed' | 'cancelled';
  paymentStatus: 'unpaid' | 'pending' | 'authorised' | 'captured' | 'failed' | 'partially_refunded' | 'refunded' | 'paid_demo' | 'refund_due_demo';
  currency: Generated<'AED'>;
  itemsMinor: number;
  deliveryMinor: number;
  totalMinor: number;
  includedTaxMinor: number;
  taxRateBasisPoints: number;
  termsVersion: string;
  policyVersion: string;
  isSimulated: boolean;
  version: Generated<number>;
  placedAt: Date;
  updatedAt: Generated<Date>;
}

export interface CommercePaymentAttemptsTable {
  id: string;
  orderId: string;
  provider: 'simulated';
  providerReference: string;
  amountMinor: number;
  currency: Generated<'AED'>;
  createdAt: Generated<Date>;
}

export interface CommercePaymentEventsTable {
  id: string;
  orderId: string;
  supplierOrderId: string | null;
  kind: 'simulated_payment' | 'simulated_refund_due';
  amountMinor: number;
  externalEventId: string;
  occurredAt: Date;
}

export interface CommerceShipmentsTable {
  id: string;
  supplierOrderId: string;
  attempt: number;
  trackingReference: string;
  dispatchTemperatureCelsius: number | null;
  dispatchedAt: Date;
  deliveredAt: Date | null;
  failedAt: Date | null;
}

export interface CommerceSupplierOrdersTable {
  id: string;
  orderId: string;
  supplierId: string;
  lane: 'ambient' | 'chilled' | 'frozen';
  status: 'awaiting_acceptance' | 'accepted' | 'preparing' | 'packed' | 'dispatched' | 'delivered' | 'completed' | 'rejected' | 'cancelled' | 'delivery_failed';
  statusReason: string | null;
  itemsMinor: number;
  deliveryMinor: number;
  totalMinor: number;
  promisedFrom: string;
  promisedTo: string;
  acceptBy: Date;
  version: Generated<number>;
  placedAt: Date;
  updatedAt: Generated<Date>;
}

export interface OperationsAuditLogsTable {
  id: string;
  occurredAt: Date;
  requestId: string;
  actorKind: 'guest' | 'customer' | 'supplier' | 'staff' | 'system';
  actorId: string | null;
  organisationId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  reason: string | null;
  before: unknown | null;
  after: unknown | null;
}

export interface OperationsBusinessEnquiriesTable {
  id: string;
  reference: string;
  organisationName: string;
  contactEmail: string;
  interest: string;
  monthlyQuantity: number | null;
  zoneId: string | null;
  consentedAt: Date;
  status: Generated<'new' | 'reviewed' | 'resolved'>;
  createdAt: Generated<Date>;
}

export interface OperationsEnvironmentTable {
  singleton: Generated<boolean>;
  mode: 'demo' | 'development' | 'staging' | 'production';
  fixtureVersion: string | null;
  seededAt: Date | null;
  createdAt: Generated<Date>;
}

export interface OperationsIdempotencyKeysTable {
  scope: string;
  key: string;
  requestHash: string;
  response: unknown | null;
  createdAt: Generated<Date>;
}

export interface OperationsJobsTable {
  id: string;
  kind: 'extract_label' | 'sync_supplier_stock' | 'deliver_message';
  dedupeKey: string;
  payload: unknown;
  status: Generated<'queued' | 'running' | 'succeeded' | 'dead'>;
  attempts: Generated<number>;
  maxAttempts: Generated<number>;
  runAt: Date;
  leaseUntil: Date | null;
  lastError: string | null;
  createdAt: Generated<Date>;
  finishedAt: Date | null;
}

export interface OperationsNotificationAttemptsTable {
  id: string;
  notificationId: string;
  channel: 'email' | 'whatsapp' | 'web_push';
  outcome: 'simulated' | 'sent' | 'failed' | 'no_permission';
  attemptedAt: Date;
}

export interface OperationsNotificationPreferencesTable {
  userId: string;
  channel: 'email' | 'whatsapp' | 'web_push';
  category: 'transactional' | 'marketing';
  isEnabled: boolean;
  changedAt: Date;
}

export interface OperationsNotificationsTable {
  id: string;
  eventId: string;
  template: string;
  parameters: unknown;
  category: 'transactional' | 'marketing';
  userId: string | null;
  organisationId: string | null;
  staffPermission: string | null;
  createdAt: Date;
  readAt: Date | null;
}

export interface OperationsOutboxEventsTable {
  sequence: GeneratedAlways<number>;
  id: string;
  eventType: string;
  aggregateId: string;
  aggregateVersion: number;
  tenantId: string | null;
  requestId: string;
  payload: unknown;
  occurredAt: Date;
  status: Generated<'pending' | 'processed' | 'dead'>;
  attempts: Generated<number>;
  nextAttemptAt: Date;
  lastError: string | null;
}

export interface OperationsProductRequestsTable {
  id: string;
  reference: string;
  wanted: string;
  categoryCode: string | null;
  zoneId: string | null;
  locale: 'en' | 'ar';
  status: Generated<'new' | 'reviewed' | 'resolved'>;
  createdAt: Generated<Date>;
}

export interface OperationsSearchContextsTable {
  id: string;
  intent: unknown;
  createdAt: Generated<Date>;
  expiresAt: Date;
}

export interface OperationsSearchEventsTable {
  id: string;
  occurredAt: Date;
  locale: 'en' | 'ar';
  terms: string[];
  categories: string[];
  zoneId: string | null;
  resultCount: number;
}

export interface Database {
  'identity.memberships': IdentityMembershipsTable;
  'identity.organisations': IdentityOrganisationsTable;
  'identity.otpChallenges': IdentityOtpChallengesTable;
  'identity.sessions': IdentitySessionsTable;
  'identity.staffRoles': IdentityStaffRolesTable;
  'identity.users': IdentityUsersTable;
  'supply.deliveryCoverage': SupplyDeliveryCoverageTable;
  'supply.deliveryZones': SupplyDeliveryZonesTable;
  'supply.fulfilmentProfiles': SupplyFulfilmentProfilesTable;
  'supply.priceHistory': SupplyPriceHistoryTable;
  'supply.stockEvents': SupplyStockEventsTable;
  'supply.stockRecords': SupplyStockRecordsTable;
  'supply.supplierConnections': SupplySupplierConnectionsTable;
  'supply.supplierDocuments': SupplySupplierDocumentsTable;
  'supply.supplierOffers': SupplySupplierOffersTable;
  'supply.supplierPerformanceBaselines': SupplySupplierPerformanceBaselinesTable;
  'supply.suppliers': SupplySuppliersTable;
  'catalogue.brands': CatalogueBrandsTable;
  'catalogue.categories': CatalogueCategoriesTable;
  'catalogue.categoryRuleVersions': CatalogueCategoryRuleVersionsTable;
  'catalogue.extractionJobs': CatalogueExtractionJobsTable;
  'catalogue.ingredients': CatalogueIngredientsTable;
  'catalogue.nutritionFacts': CatalogueNutritionFactsTable;
  'catalogue.productClaims': CatalogueProductClaimsTable;
  'catalogue.productEvidence': CatalogueProductEvidenceTable;
  'catalogue.productRevisions': CatalogueProductRevisionsTable;
  'catalogue.productVariants': CatalogueProductVariantsTable;
  'catalogue.products': CatalogueProductsTable;
  'catalogue.reviewDecisions': CatalogueReviewDecisionsTable;
  'catalogue.revisionAllergens': CatalogueRevisionAllergensTable;
  'catalogue.revisionEvidence': CatalogueRevisionEvidenceTable;
  'catalogue.revisionIngredients': CatalogueRevisionIngredientsTable;
  'catalogue.searchDocuments': CatalogueSearchDocumentsTable;
  'commerce.cartItems': CommerceCartItemsTable;
  'commerce.carts': CommerceCartsTable;
  'commerce.checkoutQuotes': CommerceCheckoutQuotesTable;
  'commerce.inventoryReservations': CommerceInventoryReservationsTable;
  'commerce.orderEvents': CommerceOrderEventsTable;
  'commerce.orderExceptions': CommerceOrderExceptionsTable;
  'commerce.orderItems': CommerceOrderItemsTable;
  'commerce.orders': CommerceOrdersTable;
  'commerce.paymentAttempts': CommercePaymentAttemptsTable;
  'commerce.paymentEvents': CommercePaymentEventsTable;
  'commerce.shipments': CommerceShipmentsTable;
  'commerce.supplierOrders': CommerceSupplierOrdersTable;
  'operations.auditLogs': OperationsAuditLogsTable;
  'operations.businessEnquiries': OperationsBusinessEnquiriesTable;
  'operations.environment': OperationsEnvironmentTable;
  'operations.idempotencyKeys': OperationsIdempotencyKeysTable;
  'operations.jobs': OperationsJobsTable;
  'operations.notificationAttempts': OperationsNotificationAttemptsTable;
  'operations.notificationPreferences': OperationsNotificationPreferencesTable;
  'operations.notifications': OperationsNotificationsTable;
  'operations.outboxEvents': OperationsOutboxEventsTable;
  'operations.productRequests': OperationsProductRequestsTable;
  'operations.searchContexts': OperationsSearchContextsTable;
  'operations.searchEvents': OperationsSearchEventsTable;
}
