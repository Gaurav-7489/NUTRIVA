import { resolve } from 'node:path';
import type { Dependencies } from '@nutriva/backend';
import { type MockApiEnvironment, requireMode } from '@nutriva/config';
import { operations } from '@nutriva/db';
import { type EmbeddedDatabase, openEmbeddedDatabase } from '@nutriva/db/embedded';
import { DEMO_POLICIES } from '@nutriva/domain';
import { createDemoProviders, seedDemo } from '@nutriva/test-fixtures';

/** A relative data directory starts here, so every command that opens the demo finds the same one. */
const REPOSITORY = resolve(import.meta.dirname, '../../..');

export interface DemoStore {
  readonly database: EmbeddedDatabase;
  readonly dependencies: Dependencies;
  /** The fixtures it holds, or `null` while it is empty. */
  readonly fixtureVersion: string | null;
  /** Wipes everything and loads the fictional data again. */
  seed(): Promise<void>;
}

/** Opens the one demo database. Fails with `DatabaseInUseError` while another process has it. */
export async function openDemoStore({ mode, dataDirectory }: MockApiEnvironment): Promise<DemoStore> {
  requireMode(mode, ['demo'], 'The demo database');
  const database = await openEmbeddedDatabase(resolve(REPOSITORY, dataDirectory));
  const dependencies: Dependencies = {
    mode,
    store: database.store,
    providers: createDemoProviders(),
    policies: DEMO_POLICIES,
    clock: () => new Date(),
    reportError: (error, subject) => console.error(`[mock-api] ${subject}`, error),
  };
  return {
    database,
    dependencies,
    fixtureVersion: (await operations.readEnvironment(database.store.db))?.fixtureVersion ?? null,
    seed: async () => {
      await database.store.transaction((tx) => seedDemo({ ...dependencies, now: new Date() }, tx));
    },
  };
}
