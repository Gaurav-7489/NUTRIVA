import type { Words } from './words.ts';

/** Walkthroughs for somebody who presents the demo. Each works on freshly reset data. */
export interface ScenarioSeed {
  readonly id: string;
  readonly title: Words;
  readonly steps: readonly Words[];
}

export const SCENARIOS: readonly ScenarioSeed[] = [
  {
    id: 'one-basket-three-apps',
    title: ['An order travels through all three apps', 'طلب ينتقل بين التطبيقات الثلاثة'],
    steps: [
      [
        'Storefront: choose Dubai Marina, search for “greek yoghurt” and put two sellers in one basket.',
        'المتجر: اختر مرسى دبي وابحث عن «زبادي» وأضف منتجات من بائعين إلى سلة واحدة.',
      ],
      [
        'Checkout: compare “cheapest” with “fewest deliveries”, then confirm. No money moves.',
        'الدفع: قارن بين «الأرخص» و«أقل عدد من التوصيلات» ثم أكّد. لا تُدفع أي أموال.',
      ],
      [
        'Supplier portal: sign in as Rowan, accept the order and move it to dispatched.',
        'بوابة المورّد: ادخل باسم روان واقبل الطلب وانقله حتى الإرسال.',
      ],
      [
        'Storefront: the order page follows each delivery without being reloaded.',
        'المتجر: صفحة الطلب تتابع كل توصيلة دون إعادة التحميل.',
      ],
    ],
  },
  {
    id: 'label-to-shelf',
    title: ['A label becomes a product', 'من الملصق إلى الرف'],
    steps: [
      [
        'Supplier portal: as Rowan, start a submission from the chilli edamame label. One value is misread.',
        'بوابة المورّد: باسم روان، ابدأ طلبًا من ملصق الإدامامي بالفلفل الحار. إحدى القيم قُرئت خطأ.',
      ],
      [
        'Correct the protein value against the picture and send it for review.',
        'صحّح قيمة البروتين حسب الصورة وأرسل الطلب للمراجعة.',
      ],
      [
        'Admin console: as Avery, compare every fact with the label, approve, then publish.',
        'لوحة الإدارة: باسم آيفري، قارن كل قيمة بالملصق ثم اعتمد وانشر.',
      ],
      [
        'Supplier portal: add an offer with a price and a quantity. The product can now be found and bought.',
        'بوابة المورّد: أضف عرضًا بسعر وكمية. يمكن الآن العثور على المنتج وشراؤه.',
      ],
    ],
  },
  {
    id: 'nothing-to-sell',
    title: ['Why an offer cannot be bought', 'لماذا لا يمكن شراء عرض ما'],
    steps: [
      [
        'Storefront: open the salmon fillets. Cold Harbour is listed, but its stock has not been confirmed.',
        'المتجر: افتح شرائح السلمون. يظهر بائع لم يؤكَّد مخزونه.',
      ],
      [
        'Supplier portal: as Yusuf, the overview names the failing stock connection.',
        'بوابة المورّد: باسم يوسف، تعرض الصفحة الرئيسية الاتصال المتعطل.',
      ],
      [
        'As Elif, count the dry-roasted edamame again. The offer returns to the shop at once.',
        'باسم إليف، أعد عدّ الإدامامي المحمص. يعود العرض إلى المتجر فورًا.',
      ],
    ],
  },
  {
    id: 'something-went-wrong',
    title: ['A delivery that failed', 'توصيلة لم تنجح'],
    steps: [
      [
        'Storefront: as Noor, open the order that nobody was at home for.',
        'المتجر: باسم نور، افتح الطلب الذي لم يكن أحد في المنزل لاستلامه.',
      ],
      [
        'Admin console: as Jordan, the same order waits in the list of problems.',
        'لوحة الإدارة: باسم جوردان، ينتظر الطلب نفسه في قائمة المشكلات.',
      ],
      [
        'Supplier portal: as Imani, send the food out again.',
        'بوابة المورّد: باسم إيماني، أرسل الطعام مرة أخرى.',
      ],
    ],
  },
];
