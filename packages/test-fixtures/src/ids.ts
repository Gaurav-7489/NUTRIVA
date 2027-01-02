import { stableId } from '@nutriva/db';
import type { CategoryCode } from '@nutriva/domain';
import type { IngredientKey } from './catalogue/ingredients.ts';
import type { BrandKey } from './catalogue/reference.ts';
import type { PersonKey } from './people.ts';
import type { SupplierKey, ZoneKey } from './suppliers.ts';

/** The same key gives the same ID after every reset, so a link into the demo keeps working. */
export const idOf = {
  user: (key: PersonKey) => stableId('user', key),
  organisation: (key: SupplierKey) => stableId('organisation', key),
  supplier: (key: SupplierKey) => stableId('supplier', key),
  zone: (key: ZoneKey) => stableId('zone', key),
  category: (code: CategoryCode) => stableId('category', code),
  brand: (key: BrandKey) => stableId('brand', key),
  ingredient: (key: IngredientKey) => stableId('ingredient', key),
  product: (familyKey: string) => stableId('product', familyKey),
  variant: (variantKey: string) => stableId('variant', variantKey),
  revision: (variantKey: string, number: number) => stableId('revision', variantKey, String(number)),
  decision: (variantKey: string, outcome: string) => stableId('decision', variantKey, outcome),
  evidence: (labelId: string) => stableId('evidence', labelId),
  offer: (supplier: SupplierKey, variantKey: string) => stableId('offer', supplier, variantKey),
} as const;
