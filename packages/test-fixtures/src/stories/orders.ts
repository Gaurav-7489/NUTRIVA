import type { StorageClass, SupplierOrderStatus } from '@nutriva/domain';
import type { CustomerKey } from '../people.ts';
import type { SupplierKey, ZoneKey } from '../suppliers.ts';

export interface DeliverySeed {
  readonly supplier: SupplierKey;
  readonly lane: StorageClass;
  /** How far it has come. Every step before it is played as well. */
  readonly status: SupplierOrderStatus;
  /** Why it was rejected, cancelled or not delivered. */
  readonly reason?: string;
  /** How the operations team settled that. Without it, the problem is still open. */
  readonly settled?: string;
}

export interface OrderSeed {
  readonly key: string;
  readonly customer: CustomerKey;
  readonly zone: ZoneKey;
  readonly hoursAgo: number;
  readonly lines: ReadonlyArray<readonly [supplier: SupplierKey, variant: string, quantity: number]>;
  readonly deliveries: readonly DeliverySeed[];
}

/** An order in every state, so each screen has something true to show. Nobody paid for any of it. */
export const ORDERS: readonly OrderSeed[] = [
  {
    key: 'noor-first',
    customer: 'noor',
    zone: 'marina',
    hoursAgo: 24 * 24,
    lines: [
      ['tidewell', 'greek-yoghurt:plain-510', 2],
      ['tidewell', 'egg-whites:500', 1],
      ['tidewell', 'oats-milk-protein:plain-500', 1],
      ['tidewell', 'lentil-pasta:penne-500', 2],
    ],
    deliveries: [
      { supplier: 'tidewell', lane: 'chilled', status: 'completed' },
      { supplier: 'tidewell', lane: 'ambient', status: 'completed' },
    ],
  },
  {
    key: 'lina-freezer',
    customer: 'lina',
    zone: 'deira',
    hoursAgo: 24 * 19,
    lines: [
      ['marrow-mint', 'chicken-kofta:mild-960', 1],
      ['marrow-mint', 'pea-burgers:452', 2],
      ['marrow-mint', 'beef-mince:500', 2],
    ],
    deliveries: [
      { supplier: 'marrow-mint', lane: 'frozen', status: 'completed' },
      { supplier: 'marrow-mint', lane: 'chilled', status: 'completed' },
    ],
  },
  {
    key: 'omar-wholesale',
    customer: 'omar',
    zone: 'downtown',
    hoursAgo: 24 * 15,
    lines: [
      ['greywether', 'tuna-chunks:in-water-480', 3],
      ['greywether', 'protein-shake:chocolate-1980', 3],
    ],
    deliveries: [{ supplier: 'greywether', lane: 'ambient', status: 'completed' }],
  },
  {
    key: 'noor-breakfast',
    customer: 'noor',
    zone: 'marina',
    hoursAgo: 24 * 11,
    lines: [
      ['lantern-lentil', 'peanut-spread:340', 1],
      ['lantern-lentil', 'foul-medames:400', 6],
      ['juniper', 'seeded-bread:classic-500', 2],
      ['juniper', 'protein-coffee:latte-1500', 1],
    ],
    deliveries: [
      { supplier: 'lantern-lentil', lane: 'ambient', status: 'completed' },
      { supplier: 'juniper', lane: 'ambient', status: 'completed' },
    ],
  },
  {
    key: 'lina-unanswered',
    customer: 'lina',
    zone: 'deira',
    hoursAgo: 24 * 8,
    lines: [['cold-harbour', 'peeled-shrimp:800', 1]],
    deliveries: [
      {
        supplier: 'cold-harbour',
        lane: 'frozen',
        status: 'cancelled',
        reason: 'NOT_ACCEPTED_IN_TIME',
        settled: 'Simulated refund noted. Suggested the same shrimp from another seller.',
      },
    ],
  },
  {
    key: 'noor-rejected',
    customer: 'noor',
    zone: 'marina',
    hoursAgo: 24 * 6,
    lines: [
      ['tidewell', 'halloumi:225', 2],
      ['tidewell', 'cottage-cheese:plain-300', 2],
      ['cold-harbour', 'salmon-fillets:500', 1],
    ],
    deliveries: [
      { supplier: 'tidewell', lane: 'chilled', status: 'completed' },
      {
        supplier: 'cold-harbour',
        lane: 'frozen',
        status: 'rejected',
        reason: 'The freezer count was wrong. We have no salmon left this week.',
      },
    ],
  },
  {
    key: 'omar-lunches',
    customer: 'omar',
    zone: 'downtown',
    hoursAgo: 24 * 4,
    lines: [
      ['tamarind-lane', 'chicken-freekeh-bowl:380', 3],
      ['tamarind-lane', 'shish-tawook:400', 2],
      ['lantern-lentil', 'roasted-chickpeas:sea-salt-600', 1],
    ],
    deliveries: [
      { supplier: 'tamarind-lane', lane: 'chilled', status: 'completed' },
      { supplier: 'lantern-lentil', lane: 'ambient', status: 'completed' },
    ],
  },
  {
    key: 'noor-nobody-home',
    customer: 'noor',
    zone: 'marina',
    hoursAgo: 50,
    lines: [
      ['marrow-mint', 'turkey-bulgur-kofta:380', 2],
      ['marrow-mint', 'chickpea-spinach-curry:700', 1],
    ],
    deliveries: [
      {
        supplier: 'marrow-mint',
        lane: 'frozen',
        status: 'delivery_failed',
        reason: 'Nobody was at home. The food is back in the freezer and can be sent again.',
      },
    ],
  },
  {
    key: 'noor-delivered',
    customer: 'noor',
    zone: 'marina',
    hoursAgo: 31,
    lines: [
      ['tidewell', 'greek-yoghurt:mango-170', 4],
      ['tidewell', 'laban:1000', 2],
    ],
    // Waiting for Noor to say that it arrived.
    deliveries: [{ supplier: 'tidewell', lane: 'chilled', status: 'delivered' }],
  },
  {
    key: 'lina-half-there',
    customer: 'lina',
    zone: 'deira',
    hoursAgo: 29,
    lines: [
      ['tidewell', 'protein-water:lemon-mint-330', 6],
      ['marrow-mint', 'roast-chicken:original-300', 2],
    ],
    deliveries: [
      { supplier: 'tidewell', lane: 'ambient', status: 'delivered' },
      { supplier: 'marrow-mint', lane: 'chilled', status: 'dispatched' },
    ],
  },
  {
    key: 'noor-on-its-way',
    customer: 'noor',
    zone: 'marina',
    hoursAgo: 21,
    lines: [
      ['tidewell', 'nut-protein-bar:cocoa-almond-660', 1],
      ['lantern-lentil', 'tahini:600', 1],
      ['lantern-lentil', 'cooked-lentils:cumin-lemon-250', 4],
    ],
    deliveries: [
      { supplier: 'tidewell', lane: 'ambient', status: 'dispatched' },
      { supplier: 'lantern-lentil', lane: 'ambient', status: 'packed' },
    ],
  },
  {
    key: 'omar-preparing',
    customer: 'omar',
    zone: 'downtown',
    hoursAgo: 5,
    lines: [
      ['marrow-mint', 'firm-tofu:smoked-200', 3],
      ['marrow-mint', 'tempeh:200', 2],
      ['tidewell', 'soft-wraps:plain-270', 2],
    ],
    deliveries: [
      { supplier: 'marrow-mint', lane: 'chilled', status: 'preparing' },
      { supplier: 'tidewell', lane: 'ambient', status: 'accepted' },
    ],
  },
  {
    key: 'noor-new',
    customer: 'noor',
    zone: 'marina',
    hoursAgo: 1.2,
    lines: [
      ['tidewell', 'greek-yoghurt:plain-1020', 1],
      ['tidewell', 'granola:pistachio-rose-360', 1],
      ['tamarind-lane', 'beef-lentil-stew:400', 2],
    ],
    deliveries: [
      { supplier: 'tidewell', lane: 'chilled', status: 'awaiting_acceptance' },
      { supplier: 'tidewell', lane: 'ambient', status: 'awaiting_acceptance' },
      { supplier: 'tamarind-lane', lane: 'chilled', status: 'awaiting_acceptance' },
    ],
  },
  {
    key: 'lina-new',
    customer: 'lina',
    zone: 'deira',
    hoursAgo: 0.6,
    lines: [
      ['lantern-lentil', 'nut-seed-mix:450', 1],
      ['lantern-lentil', 'soy-mince:600', 2],
    ],
    deliveries: [{ supplier: 'lantern-lentil', lane: 'ambient', status: 'awaiting_acceptance' }],
  },
];
