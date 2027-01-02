/**
 * Controlled vocabularies shared by every layer. Database CHECK constraints, API schemas and
 * message catalogues are all tested against these lists, so a value is added here first.
 */

export const CATEGORY_CODES = [
  'meat-poultry',
  'seafood',
  'dairy',
  'plant-protein',
  'beverages',
  'snacks',
  'bakery',
  'breakfast',
  'ready-meals',
  'ingredients',
  'supplements',
] as const;
export type CategoryCode = (typeof CATEGORY_CODES)[number];

export const STORAGE_CLASSES = ['ambient', 'chilled', 'frozen'] as const;
export type StorageClass = (typeof STORAGE_CLASSES)[number];

export const MEASURE_UNITS = ['g', 'ml'] as const;
export type MeasureUnit = (typeof MEASURE_UNITS)[number];

export const NUTRIENTS = [
  'protein',
  'energy',
  'fat',
  'saturated_fat',
  'carbohydrate',
  'sugars',
  'fibre',
  'salt',
] as const;
export type Nutrient = (typeof NUTRIENTS)[number];

export const NUTRIENT_UNIT = {
  protein: 'g',
  energy: 'kcal',
  fat: 'g',
  saturated_fat: 'g',
  carbohydrate: 'g',
  sugars: 'g',
  fibre: 'g',
  salt: 'g',
} as const satisfies Record<Nutrient, 'g' | 'kcal'>;

export const NUTRITION_BASES = ['per_serving', 'per_100g', 'per_100ml'] as const;
export type NutritionBasis = (typeof NUTRITION_BASES)[number];

/** A fact is public only when it is `verified`. Everything else is shown as "Not verified". */
export const FACT_STATUSES = ['unverified', 'verified', 'rejected'] as const;
export type FactStatus = (typeof FACT_STATUSES)[number];

export const ALLERGEN_CODES = [
  'milk',
  'egg',
  'gluten',
  'soy',
  'peanut',
  'tree_nut',
  'sesame',
  'fish',
  'crustacean',
  'mollusc',
  'mustard',
  'celery',
  'lupin',
  'sulphite',
] as const;
export type AllergenCode = (typeof ALLERGEN_CODES)[number];

export const ALLERGEN_DECLARATIONS = ['contains', 'may_contain', 'unknown'] as const;
export type AllergenDeclaration = (typeof ALLERGEN_DECLARATIONS)[number];

export const DIET_CODES = ['vegetarian', 'vegan', 'halal'] as const;
export type DietCode = (typeof DIET_CODES)[number];

export const CLAIM_KINDS = ['diet', 'nutrition', 'certification'] as const;
export type ClaimKind = (typeof CLAIM_KINDS)[number];

export const CLAIM_STATUSES = ['proposed', 'verified', 'rejected'] as const;
export type ClaimStatus = (typeof CLAIM_STATUSES)[number];

export const EVIDENCE_KINDS = [
  'nutrition_label',
  'pack_photo',
  'specification_sheet',
  'registration',
  'certificate',
] as const;
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];

export const REVISION_STATUSES = [
  'draft',
  'submitted',
  'in_review',
  'correction_required',
  'resubmitted',
  'rejected',
  'approved',
  'published',
  'suspended',
  'archived',
] as const;
export type RevisionStatus = (typeof REVISION_STATUSES)[number];

export const REVISION_SOURCES = ['manual', 'extraction', 'import'] as const;
export type RevisionSource = (typeof REVISION_SOURCES)[number];

export const VARIANT_STATUSES = ['unpublished', 'published', 'suspended', 'archived'] as const;
export type VariantStatus = (typeof VARIANT_STATUSES)[number];

export const SUPPLIER_STATUSES = [
  'documentation_pending',
  'submitted',
  'in_review',
  'correction_required',
  'approved',
  'active',
  'suspended',
  'rejected',
] as const;
export type SupplierStatus = (typeof SUPPLIER_STATUSES)[number];

export const SUPPLIER_ORIGINS = ['application', 'invitation'] as const;
export type SupplierOrigin = (typeof SUPPLIER_ORIGINS)[number];

export const DOCUMENT_KINDS = [
  'trade_licence',
  'food_registration',
  'supplier_agreement',
  'halal_certificate',
  'cold_chain_validation',
] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

export const DOCUMENT_STATUSES = ['missing', 'pending_review', 'approved', 'rejected'] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

/** What a person sees. `expiring` and `expired` are derived from the date, never stored. */
export const DOCUMENT_HEALTH = [...DOCUMENT_STATUSES, 'expiring', 'expired'] as const;
export type DocumentHealth = (typeof DOCUMENT_HEALTH)[number];

export const OFFER_STATUSES = ['active', 'paused', 'withdrawn'] as const;
export type OfferStatus = (typeof OFFER_STATUSES)[number];

export const STOCK_SOURCES = ['manual', 'import', 'simulated_feed'] as const;
export type StockSource = (typeof STOCK_SOURCES)[number];

export const CART_STATUSES = ['active', 'converted', 'merged'] as const;
export type CartStatus = (typeof CART_STATUSES)[number];

export const BASKET_STRATEGIES = ['as_selected', 'cheapest', 'fastest', 'fewest_deliveries'] as const;
export type BasketStrategy = (typeof BASKET_STRATEGIES)[number];

export const QUOTE_STATUSES = ['open', 'accepted'] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

export const SUPPLIER_ORDER_STATUSES = [
  'awaiting_acceptance',
  'accepted',
  'preparing',
  'packed',
  'dispatched',
  'delivered',
  'completed',
  'rejected',
  'cancelled',
  'delivery_failed',
] as const;
export type SupplierOrderStatus = (typeof SUPPLIER_ORDER_STATUSES)[number];

/** The customer-facing order is never set by hand. It is projected from its supplier orders. */
export const ORDER_STATUSES = [
  'placed',
  'in_progress',
  'partially_delivered',
  'delivered',
  'completed',
  'cancelled',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const PAYMENT_STATUSES = [
  'unpaid',
  'pending',
  'authorised',
  'captured',
  'failed',
  'partially_refunded',
  'refunded',
  'paid_demo',
  'refund_due_demo',
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/** The only payment states the demo may write. The others need gate G4. */
export const DEMO_PAYMENT_STATUSES = [
  'paid_demo',
  'refund_due_demo',
] as const satisfies readonly PaymentStatus[];

export const RESERVATION_STATUSES = ['held', 'consumed', 'released'] as const;
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number];

export const ORDER_EXCEPTION_KINDS = ['supplier_rejected', 'cancelled', 'delivery_failed'] as const;
export type OrderExceptionKind = (typeof ORDER_EXCEPTION_KINDS)[number];

/** Reasons the system gives on its own. Screens translate them. People type theirs as plain text. */
export const SYSTEM_REASONS = ['NOT_ACCEPTED_IN_TIME'] as const;
export type SystemReason = (typeof SYSTEM_REASONS)[number];

export const STAFF_ROLES = [
  'reviewer',
  'operations',
  'support',
  'finance',
  'analyst',
  'super_admin',
] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const ORGANISATION_ROLES = ['owner', 'member'] as const;
export type OrganisationRole = (typeof ORGANISATION_ROLES)[number];

export const NOTIFICATION_CHANNELS = ['email', 'whatsapp', 'web_push'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

export const NOTIFICATION_CATEGORIES = ['transactional', 'marketing'] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

/**
 * Messages a person is waiting for start on for email only. Marketing, and every channel that
 * needs its own permission, starts off.
 */
export function isChannelOnByDefault(channel: NotificationChannel, category: NotificationCategory): boolean {
  return channel === 'email' && category === 'transactional';
}

export const LOCALES = ['en', 'ar'] as const;
export type Locale = (typeof LOCALES)[number];

export const RUNTIME_MODES = ['demo', 'development', 'staging', 'production'] as const;
export type RuntimeMode = (typeof RUNTIME_MODES)[number];
