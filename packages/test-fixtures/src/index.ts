import type { Db } from '@nutriva/db';
import * as seeding from '@nutriva/db/seeding';
import type { Providers } from '@nutriva/integrations';
import { createSimulatedProviders } from '@nutriva/integrations/simulated';
import { idOf } from './ids.ts';
import { seedLiveCatalogue, seedOffers, seedSearch } from './seed/catalogue.ts';
import { historySteps } from './seed/history.ts';
import { ALL_LABELS } from './seed/labels.ts';
import { play, type Stage } from './seed/play.ts';
import { seedPeople, seedSuppliers, seedVocabulary } from './seed/reference.ts';
import { SUPPLIERS } from './suppliers.ts';

export { UPLOADABLE_LABELS, type UploadableLabel } from './catalogue/labels.ts';
export { LIVE_VARIANTS, liveVariant, type VariantFixture } from './catalogue/variants.ts';
export { idOf } from './ids.ts';
export { PEOPLE, PERSONAS, type PersonaSeed, type PersonKey } from './people.ts';
export { SCENARIOS } from './scenarios.ts';
export { saveLabel } from './seed/catalogue.ts';
export { SUPPLIERS, type SupplierKey, ZONES, type ZoneKey } from './suppliers.ts';
export type { Words } from './words.ts';

/** Goes up whenever the fixtures change, so a running demo can tell which ones it holds. */
export const FIXTURE_VERSION = 'demo-fixtures-1';

/** Stand-ins for the outside world that know the fictional labels and the supplier that is down. */
export const createDemoProviders = (): Providers =>
  createSimulatedProviders({
    labels: ALL_LABELS,
    failingSupplierIds: new Set(
      SUPPLIERS.filter(({ stock }) => stock.connection === 'failing').map(({ key }) => idOf.supplier(key)),
    ),
  });

/**
 * Erases a demo database and fills it again. Runs inside the caller's transaction, so a failure
 * leaves the old data in place. Any database that is not marked as a demo is refused.
 */
export async function seedDemo(stage: Stage, db: Db): Promise<void> {
  const { now } = stage;
  await seeding.clearDemoData(db);
  await seedVocabulary(db);
  await seedPeople(db, now);
  await seedSuppliers(db, now);
  await seedLiveCatalogue(db, now);
  await seedSearch(db);
  await seedOffers(db, now);
  await play(stage, db, historySteps(now));
  await seeding.markSeeded(db, FIXTURE_VERSION, now);
}
