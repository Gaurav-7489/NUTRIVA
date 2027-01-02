import type {
  CategoryCode,
  DocumentKind,
  DocumentStatus,
  StockSource,
  StorageClass,
  SupplierOrigin,
  SupplierStatus,
} from '@nutriva/domain';
import type { Words } from './words.ts';

export const ZONES = {
  marina: ['Dubai Marina', 'مرسى دبي'],
  downtown: ['Downtown Dubai', 'وسط مدينة دبي'],
  deira: ['Deira', 'ديرة'],
} as const satisfies Record<string, Words>;
export type ZoneKey = keyof typeof ZONES;

export type SupplierKey =
  | 'tidewell'
  | 'marrow-mint'
  | 'cold-harbour'
  | 'tamarind-lane'
  | 'lantern-lentil'
  | 'greywether'
  | 'juniper'
  | 'saltbush'
  | 'quayside'
  | 'vesper';

/** AED, and whole days. Coverage is invented and promises nothing about real delivery. */
export interface LaneSeed {
  readonly cutoffHour: number;
  readonly closedWeekdays: readonly number[];
  readonly leadDays: readonly [min: number, max: number];
  readonly zones: Partial<
    Record<ZoneKey, { readonly fee: number; readonly freeOver?: number; readonly minimum?: number }>
  >;
}

export interface DocumentSeed {
  readonly kind: DocumentKind;
  readonly status: DocumentStatus;
  /** Days from the moment of seeding. Negative means it has already expired. */
  readonly expiresInDays?: number;
  readonly reason?: string;
}

export interface SupplierSeed {
  readonly key: SupplierKey;
  readonly name: string;
  readonly legalName: string;
  readonly summary: string;
  readonly origin: SupplierOrigin;
  readonly status: SupplierStatus;
  readonly statusReason?: string;
  readonly categories: readonly CategoryCode[];
  readonly documents: readonly DocumentSeed[];
  readonly lanes: Partial<Record<StorageClass, LaneSeed>>;
  /** What this seller charges compared with the base price of a product. */
  readonly priceFactor: number;
  /** Packs a customer must take at once. */
  readonly minQuantity: number;
  readonly stock: { readonly source: StockSource; readonly connection: 'healthy' | 'failing' | null };
  /** Concluded orders from before the demo began. */
  readonly record: { readonly fulfilled: number; readonly failed: number };
}

const SUNDAY = 0;
const SATURDAY = 6;
const NO_RECORD = { fulfilled: 0, failed: 0 };

const papers = (...extra: DocumentSeed[]): DocumentSeed[] => [
  { kind: 'trade_licence', status: 'approved', expiresInDays: 240 },
  { kind: 'food_registration', status: 'approved', expiresInDays: 310 },
  { kind: 'supplier_agreement', status: 'approved' },
  ...extra,
];
const COLD_CHAIN: DocumentSeed = { kind: 'cold_chain_validation', status: 'approved', expiresInDays: 120 };
const HALAL: DocumentSeed = { kind: 'halal_certificate', status: 'approved', expiresInDays: 200 };

/** Ten invented companies. Names, documents and figures are fiction. */
export const SUPPLIERS: readonly SupplierSeed[] = [
  {
    key: 'tidewell',
    name: 'Tidewell Provisions',
    legalName: 'Tidewell Provisions Trading (fictional)',
    summary: 'A broad range, quick to every area.',
    origin: 'invitation',
    status: 'active',
    categories: [
      'dairy',
      'beverages',
      'snacks',
      'bakery',
      'breakfast',
      'seafood',
      'meat-poultry',
      'plant-protein',
      'ingredients',
      'ready-meals',
    ],
    documents: papers(COLD_CHAIN, HALAL),
    lanes: {
      ambient: {
        cutoffHour: 15,
        closedWeekdays: [SUNDAY],
        leadDays: [1, 1],
        zones: {
          marina: { fee: 12, freeOver: 150 },
          downtown: { fee: 12, freeOver: 150 },
          deira: { fee: 14, freeOver: 180 },
        },
      },
      chilled: {
        cutoffHour: 12,
        closedWeekdays: [SUNDAY],
        leadDays: [1, 1],
        zones: {
          marina: { fee: 16, freeOver: 180 },
          downtown: { fee: 16, freeOver: 180 },
          deira: { fee: 18, freeOver: 200 },
        },
      },
    },
    priceFactor: 1,
    minQuantity: 1,
    stock: { source: 'simulated_feed', connection: 'healthy' },
    record: { fulfilled: 184, failed: 4 },
  },
  {
    key: 'marrow-mint',
    name: 'Marrow & Mint Trading',
    legalName: 'Marrow and Mint Trading (fictional)',
    summary: 'Meat, dairy and frozen food with its own cold vans.',
    origin: 'invitation',
    status: 'active',
    categories: ['meat-poultry', 'dairy', 'plant-protein', 'ready-meals', 'seafood', 'bakery'],
    documents: papers(COLD_CHAIN, HALAL),
    lanes: {
      chilled: {
        cutoffHour: 13,
        closedWeekdays: [SUNDAY],
        leadDays: [1, 2],
        zones: {
          marina: { fee: 15, freeOver: 200 },
          downtown: { fee: 15, freeOver: 200 },
          deira: { fee: 15, freeOver: 200 },
        },
      },
      frozen: {
        cutoffHour: 13,
        closedWeekdays: [SUNDAY],
        leadDays: [1, 2],
        zones: {
          marina: { fee: 18, freeOver: 220 },
          downtown: { fee: 18, freeOver: 220 },
          deira: { fee: 18, freeOver: 220 },
        },
      },
    },
    priceFactor: 0.97,
    minQuantity: 1,
    stock: { source: 'simulated_feed', connection: 'healthy' },
    record: { fulfilled: 132, failed: 6 },
  },
  {
    key: 'cold-harbour',
    name: 'Cold Harbour Seafoods',
    legalName: 'Cold Harbour Seafoods (fictional)',
    summary: 'Frozen and smoked fish. Its stock system has stopped answering.',
    origin: 'application',
    status: 'active',
    categories: ['seafood', 'ready-meals', 'meat-poultry', 'plant-protein', 'bakery'],
    documents: papers(COLD_CHAIN),
    lanes: {
      chilled: {
        cutoffHour: 11,
        closedWeekdays: [SATURDAY, SUNDAY],
        leadDays: [1, 2],
        zones: { marina: { fee: 14 }, deira: { fee: 12 } },
      },
      frozen: {
        cutoffHour: 11,
        closedWeekdays: [SATURDAY, SUNDAY],
        leadDays: [1, 3],
        zones: { marina: { fee: 14 }, deira: { fee: 12 } },
      },
    },
    priceFactor: 0.93,
    minQuantity: 1,
    stock: { source: 'simulated_feed', connection: 'failing' },
    record: { fulfilled: 61, failed: 7 },
  },
  {
    key: 'tamarind-lane',
    name: 'Tamarind Lane Kitchens',
    legalName: 'Tamarind Lane Kitchens (fictional)',
    summary: 'Ready meals cooked the same morning. Two areas only.',
    origin: 'application',
    status: 'active',
    categories: ['ready-meals'],
    documents: papers(COLD_CHAIN, HALAL),
    lanes: {
      chilled: {
        cutoffHour: 10,
        closedWeekdays: [SUNDAY],
        leadDays: [0, 1],
        zones: { marina: { fee: 10, minimum: 60 }, downtown: { fee: 10, minimum: 60 } },
      },
    },
    priceFactor: 1,
    minQuantity: 1,
    stock: { source: 'manual', connection: null },
    record: { fulfilled: 77, failed: 2 },
  },
  {
    key: 'lantern-lentil',
    name: 'Lantern & Lentil Co.',
    legalName: 'Lantern and Lentil Company (fictional)',
    summary: 'Pulses, seeds and everything made from them. Counts its stock by hand.',
    origin: 'application',
    status: 'active',
    categories: ['plant-protein', 'snacks', 'breakfast', 'ingredients', 'beverages', 'bakery', 'ready-meals'],
    documents: [
      { kind: 'trade_licence', status: 'approved', expiresInDays: 190 },
      // Close to its end, so the supplier and the operations team both see a warning.
      { kind: 'food_registration', status: 'approved', expiresInDays: 19 },
      { kind: 'supplier_agreement', status: 'approved' },
    ],
    lanes: {
      ambient: {
        cutoffHour: 14,
        closedWeekdays: [SATURDAY, SUNDAY],
        leadDays: [1, 2],
        zones: {
          marina: { fee: 10, freeOver: 120 },
          downtown: { fee: 10, freeOver: 120 },
          deira: { fee: 10, freeOver: 120 },
        },
      },
    },
    priceFactor: 0.97,
    minQuantity: 1,
    stock: { source: 'manual', connection: null },
    record: { fulfilled: 95, failed: 5 },
  },
  {
    key: 'greywether',
    name: 'Greywether Wholesale',
    legalName: 'Greywether Wholesale (fictional)',
    summary: 'The lowest prices, in threes, a few days later.',
    origin: 'invitation',
    status: 'active',
    categories: [
      'beverages',
      'snacks',
      'bakery',
      'breakfast',
      'ingredients',
      'seafood',
      'plant-protein',
      'ready-meals',
    ],
    documents: papers(),
    lanes: {
      ambient: {
        cutoffHour: 12,
        closedWeekdays: [SATURDAY, SUNDAY],
        leadDays: [2, 4],
        zones: {
          marina: { fee: 20, minimum: 100 },
          downtown: { fee: 20, minimum: 100 },
          deira: { fee: 15, minimum: 80 },
        },
      },
    },
    priceFactor: 0.86,
    minQuantity: 3,
    stock: { source: 'simulated_feed', connection: 'healthy' },
    record: { fulfilled: 210, failed: 21 },
  },
  {
    key: 'juniper',
    name: 'Juniper Depot',
    legalName: 'Juniper Depot (fictional)',
    summary: 'Cupboard food at fair prices. Its cold-chain certificate has lapsed.',
    origin: 'application',
    status: 'active',
    categories: [
      'dairy',
      'beverages',
      'snacks',
      'bakery',
      'meat-poultry',
      'seafood',
      'breakfast',
      'ingredients',
    ],
    // Only chilled sales stop. Biscuits do not need a cold-chain certificate.
    documents: papers({ kind: 'cold_chain_validation', status: 'approved', expiresInDays: -12 }),
    lanes: {
      ambient: {
        cutoffHour: 16,
        closedWeekdays: [SUNDAY],
        leadDays: [1, 3],
        zones: {
          marina: { fee: 9, freeOver: 100 },
          downtown: { fee: 9, freeOver: 100 },
          deira: { fee: 9, freeOver: 100 },
        },
      },
      chilled: {
        cutoffHour: 12,
        closedWeekdays: [SUNDAY],
        leadDays: [1, 2],
        zones: { marina: { fee: 13 }, downtown: { fee: 13 }, deira: { fee: 13 } },
      },
    },
    priceFactor: 0.94,
    minQuantity: 1,
    stock: { source: 'simulated_feed', connection: 'healthy' },
    record: { fulfilled: 48, failed: 6 },
  },
  {
    key: 'saltbush',
    name: 'Saltbush Collective',
    legalName: 'Saltbush Collective (fictional)',
    summary: 'A small seed-butter maker that has applied and is waiting for a decision.',
    origin: 'application',
    status: 'in_review',
    categories: ['snacks', 'ingredients'],
    documents: [
      { kind: 'trade_licence', status: 'approved', expiresInDays: 280 },
      { kind: 'food_registration', status: 'pending_review', expiresInDays: 340 },
      { kind: 'supplier_agreement', status: 'pending_review' },
    ],
    lanes: {
      ambient: {
        cutoffHour: 12,
        closedWeekdays: [SUNDAY],
        leadDays: [1, 2],
        zones: { marina: { fee: 12 }, downtown: { fee: 12 } },
      },
    },
    priceFactor: 1,
    minQuantity: 1,
    stock: { source: 'manual', connection: null },
    record: NO_RECORD,
  },
  {
    key: 'quayside',
    name: 'Quayside Pantry',
    legalName: 'Quayside Pantry (fictional)',
    summary: 'Invited by the team. No documents yet.',
    origin: 'invitation',
    status: 'documentation_pending',
    categories: ['breakfast', 'bakery'],
    documents: [],
    lanes: {},
    priceFactor: 1,
    minQuantity: 1,
    stock: { source: 'manual', connection: null },
    record: NO_RECORD,
  },
  {
    key: 'vesper',
    name: 'Vesper Foods',
    legalName: 'Vesper Foods (fictional)',
    summary: 'Suspended. Its offers still exist but nobody can buy them.',
    origin: 'application',
    status: 'suspended',
    statusReason: 'Three deliveries arrived warm. Suspended until the cold chain is checked again.',
    categories: ['dairy', 'beverages', 'snacks'],
    documents: papers(COLD_CHAIN),
    lanes: {
      ambient: {
        cutoffHour: 17,
        closedWeekdays: [],
        leadDays: [0, 1],
        zones: { marina: { fee: 5 }, downtown: { fee: 5 }, deira: { fee: 5 } },
      },
      chilled: {
        cutoffHour: 17,
        closedWeekdays: [],
        leadDays: [0, 1],
        zones: { marina: { fee: 5 }, downtown: { fee: 5 }, deira: { fee: 5 } },
      },
    },
    priceFactor: 0.8,
    minQuantity: 1,
    stock: { source: 'manual', connection: null },
    record: { fulfilled: 30, failed: 11 },
  },
];
