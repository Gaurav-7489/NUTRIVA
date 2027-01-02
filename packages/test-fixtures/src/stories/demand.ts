import type { CategoryCode, Locale } from '@nutriva/domain';
import type { ZoneKey } from '../suppliers.ts';

type Triage = { readonly status: 'reviewed' | 'resolved'; readonly hoursAgo: number };

export const PRODUCT_REQUESTS: ReadonlyArray<{
  readonly key: string;
  readonly wanted: string;
  readonly category?: CategoryCode;
  readonly zone?: ZoneKey;
  readonly locale: Locale;
  readonly hoursAgo: number;
  readonly triage?: Triage;
}> = [
  {
    key: 'cacao-skyr',
    wanted: 'Skyr with cacao, in a large tub',
    category: 'dairy',
    zone: 'marina',
    locale: 'en',
    hoursAgo: 210,
    triage: { status: 'resolved', hoursAgo: 120 },
  },
  {
    key: 'lupin-pasta',
    wanted: 'Pasta made from lupin flour',
    category: 'ingredients',
    zone: 'downtown',
    locale: 'en',
    hoursAgo: 130,
    triage: { status: 'reviewed', hoursAgo: 96 },
  },
  {
    key: 'camel-milk-kefir',
    wanted: 'كفير من حليب الإبل',
    category: 'dairy',
    zone: 'deira',
    locale: 'ar',
    hoursAgo: 52,
  },
  {
    key: 'venison-sausages',
    wanted: 'Venison sausages without gluten',
    category: 'meat-poultry',
    zone: 'marina',
    locale: 'en',
    hoursAgo: 26,
  },
  { key: 'seitan', wanted: 'Plain seitan, 500 g or more', locale: 'en', hoursAgo: 7 },
];

export const BUSINESS_ENQUIRIES: ReadonlyArray<{
  readonly key: string;
  readonly organisation: string;
  readonly email: string;
  readonly interest: string;
  readonly monthlyQuantity?: number;
  readonly zone?: ZoneKey;
  readonly hoursAgo: number;
  readonly triage?: Triage;
}> = [
  {
    key: 'north-pier-gym',
    organisation: 'North Pier Gym (fictional)',
    email: 'kitchen@northpier.example.com',
    interest: 'Ready-to-drink shakes and bars for two front desks, refilled every other week.',
    monthlyQuantity: 600,
    zone: 'marina',
    hoursAgo: 98,
    triage: { status: 'reviewed', hoursAgo: 75 },
  },
  {
    key: 'blue-door-school',
    organisation: 'Blue Door School (fictional)',
    email: 'office@bluedoor.example.com',
    interest: 'Nut-free snacks with at least 8 g of protein for a school shop.',
    monthlyQuantity: 1200,
    zone: 'downtown',
    hoursAgo: 20,
  },
];

/** What people looked for. Words that found nothing show the team what to add next. */
export const SEARCHES: ReadonlyArray<{
  readonly query: string;
  readonly locale: Locale;
  readonly zone?: ZoneKey;
  readonly hoursAgo: readonly number[];
}> = [
  { query: 'greek yoghurt', locale: 'en', zone: 'marina', hoursAgo: [200, 9] },
  { query: 'chicken under 30 AED', locale: 'en', zone: 'marina', hoursAgo: [170] },
  { query: 'high protein breakfast without nuts', locale: 'en', zone: 'downtown', hoursAgo: [140] },
  { query: 'seitan', locale: 'en', zone: 'marina', hoursAgo: [132, 61, 7] },
  { query: 'skyr', locale: 'en', zone: 'marina', hoursAgo: [211, 90] },
  { query: 'وجبات جاهزة', locale: 'ar', zone: 'deira', hoursAgo: [49] },
  { query: 'كفير', locale: 'ar', zone: 'deira', hoursAgo: [52] },
  { query: 'vegan snacks', locale: 'en', hoursAgo: [33] },
  { query: 'venison', locale: 'en', zone: 'marina', hoursAgo: [26] },
];
