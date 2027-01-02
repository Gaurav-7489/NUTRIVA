import type { StaffRole } from '@nutriva/domain';
import type { SupplierKey } from './suppliers.ts';
import type { Words } from './words.ts';

/** Invented people. Addresses end in example.com, which can never belong to anybody. */
export interface PersonSeed {
  readonly key: string;
  readonly name: string;
  readonly email: string;
  readonly phone?: string;
  readonly locale?: 'en' | 'ar';
  readonly staffRole?: StaffRole;
  readonly supplier?: SupplierKey;
}

export const CUSTOMERS = [
  { key: 'noor', name: 'Noor Haddad', email: 'noor@example.com', phone: '+971500000101' },
  { key: 'sami', name: 'Sami Okafor', email: 'sami@example.com', phone: '+971500000102', locale: 'ar' },
  { key: 'lina', name: 'Lina Castellan', email: 'lina@example.com' },
  { key: 'omar', name: 'Omar Lindqvist', email: 'omar@example.com' },
] as const satisfies readonly PersonSeed[];
export type CustomerKey = (typeof CUSTOMERS)[number]['key'];

export const SUPPLIER_USERS = [
  { key: 'rowan', name: 'Rowan Pike', email: 'rowan@tidewell.example.com', supplier: 'tidewell' },
  { key: 'imani', name: 'Imani Cole', email: 'imani@marrowmint.example.com', supplier: 'marrow-mint' },
  { key: 'yusuf', name: 'Yusuf Arden', email: 'yusuf@coldharbour.example.com', supplier: 'cold-harbour' },
  { key: 'priya', name: 'Priya Holt', email: 'priya@tamarindlane.example.com', supplier: 'tamarind-lane' },
  { key: 'elif', name: 'Elif Warren', email: 'elif@lanternlentil.example.com', supplier: 'lantern-lentil' },
  { key: 'tomas', name: 'Tomas Greaves', email: 'tomas@greywether.example.com', supplier: 'greywether' },
  { key: 'june', name: 'June Abara', email: 'june@juniper.example.com', supplier: 'juniper' },
  { key: 'theo', name: 'Theo Marsh', email: 'theo@saltbush.example.com', supplier: 'saltbush' },
  { key: 'mira', name: 'Mira Quay', email: 'mira@quayside.example.com', supplier: 'quayside' },
  { key: 'dana', name: 'Dana Whitlock', email: 'dana@vesper.example.com', supplier: 'vesper' },
] as const satisfies readonly PersonSeed[];

export const STAFF = [
  { key: 'avery', name: 'Avery Stone', email: 'avery@nutriva.example.com', staffRole: 'reviewer' },
  { key: 'jordan', name: 'Jordan Reyes', email: 'jordan@nutriva.example.com', staffRole: 'operations' },
  { key: 'casey', name: 'Casey Lin', email: 'casey@nutriva.example.com', staffRole: 'support' },
  { key: 'robin', name: 'Robin Achter', email: 'robin@nutriva.example.com', staffRole: 'analyst' },
  { key: 'morgan', name: 'Morgan Bell', email: 'morgan@nutriva.example.com', staffRole: 'super_admin' },
] as const satisfies readonly PersonSeed[];

export const PEOPLE: readonly PersonSeed[] = [...CUSTOMERS, ...SUPPLIER_USERS, ...STAFF];
export type PersonKey = CustomerKey | (typeof SUPPLIER_USERS)[number]['key'] | (typeof STAFF)[number]['key'];

/**
 * Identities the demo offers on its sign-in screens. Choosing one proves nothing about who is
 * sitting at the keyboard, so this list exists in demo mode only.
 */
export interface PersonaSeed {
  readonly id: PersonKey;
  readonly app: 'storefront' | 'supplier' | 'admin';
  readonly description: Words;
}

export const PERSONAS: readonly PersonaSeed[] = [
  {
    id: 'noor',
    app: 'storefront',
    description: ['A customer with orders in every state.', 'عميل لديه طلبات في كل الحالات.'],
  },
  {
    id: 'sami',
    app: 'storefront',
    description: ['A customer who has not ordered yet.', 'عميل لم يطلب بعد.'],
  },
  {
    id: 'rowan',
    app: 'supplier',
    description: [
      'Active supplier. New orders and a draft are waiting.',
      'مورّد نشط. لديه طلبات جديدة ومسودة.',
    ],
  },
  {
    id: 'imani',
    app: 'supplier',
    description: ['Active supplier of chilled and frozen food.', 'مورّد نشط للأغذية المبردة والمجمدة.'],
  },
  {
    id: 'elif',
    app: 'supplier',
    description: ['Counts stock by hand. One correction is open.', 'يعدّ المخزون يدويًا. لديه تصحيح مفتوح.'],
  },
  {
    id: 'yusuf',
    app: 'supplier',
    description: ['Active supplier whose stock connection fails.', 'مورّد نشط تعطّل اتصال مخزونه.'],
  },
  {
    id: 'theo',
    app: 'supplier',
    description: ['Applied and is waiting for approval.', 'قدّم طلبًا وينتظر الموافقة.'],
  },
  {
    id: 'dana',
    app: 'supplier',
    description: ['Suspended supplier. Can look, cannot sell.', 'مورّد موقوف. يمكنه الاطلاع ولا يمكنه البيع.'],
  },
  {
    id: 'avery',
    app: 'admin',
    description: ['Reviewer. Checks labels and publishes products.', 'مراجِع. يدقق الملصقات وينشر المنتجات.'],
  },
  {
    id: 'jordan',
    app: 'admin',
    description: ['Operations. Suppliers, orders and requests.', 'العمليات. المورّدون والطلبات والاستفسارات.'],
  },
  {
    id: 'casey',
    app: 'admin',
    description: ['Support. Can read orders and change nothing.', 'الدعم. يقرأ الطلبات ولا يغيّر شيئًا.'],
  },
  {
    id: 'robin',
    app: 'admin',
    description: ['Analyst. Sees totals, never people.', 'محلّل. يرى الأرقام الإجمالية لا الأشخاص.'],
  },
  {
    id: 'morgan',
    app: 'admin',
    description: ['Holds every permission.', 'لديه كل الصلاحيات.'],
  },
];
