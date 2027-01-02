import type { coreEndpoints } from '@nutriva/contracts';
import type { HandlersOf } from './context.ts';
import { cartHandlers } from './modules/cart.ts';
import { catalogueHandlers } from './modules/catalogue.ts';
import { checkoutHandlers } from './modules/checkout.ts';
import { demandHandlers } from './modules/demand.ts';
import { orderHandlers } from './modules/orders.ts';
import { reviewHandlers } from './modules/reviews.ts';
import { searchHandlers } from './modules/search.ts';
import { submissionHandlers } from './modules/submissions.ts';
import { supplierOfferHandlers } from './modules/supplier-offers.ts';
import { supplierHandlers } from './modules/suppliers.ts';
import { workspaceHandlers } from './modules/workspace.ts';

/** Every core endpoint has exactly one handler. Leaving one out is a type error. */
export const coreHandlers: HandlersOf<typeof coreEndpoints> = {
  ...catalogueHandlers,
  ...searchHandlers,
  ...cartHandlers,
  ...checkoutHandlers,
  ...orderHandlers,
  ...supplierHandlers,
  ...submissionHandlers,
  ...reviewHandlers,
  ...supplierOfferHandlers,
  ...demandHandlers,
  ...workspaceHandlers,
};
