import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { PGlite, types } from '@electric-sql/pglite';
import { PGliteDialect } from 'kysely';
import { createStore, type Store } from '../store.ts';
import { acquireLock } from './lock.ts';
import { migrate } from './migrations.ts';

export { DatabaseInUseError } from './lock.ts';
export { MigrationError, migrate, readMigrations } from './migrations.ts';

/**
 * PostgreSQL compiled to run inside this process. The demo and the tests use it so they exercise
 * the same migrations, constraints and triggers that a hosted database will.
 */
export interface EmbeddedDatabase {
  readonly store: Store;
  /** Direct access for tooling and for tests that check constraints. */
  readonly raw: PGlite;
  close(): Promise<void>;
}

const OPTIONS = {
  parsers: {
    // Every count and amount fits a safe integer, and money columns are checked as integers.
    [types.INT8]: Number,
    [types.NUMERIC]: Number,
    // A calendar date has no time zone. Parsing it as an instant would shift it.
    [types.DATE]: (value: string) => value,
  },
};

function wrap(raw: PGlite, release: () => void = () => {}): EmbeddedDatabase {
  return {
    raw,
    store: createStore(new PGliteDialect({ pglite: raw })),
    close: async () => {
      await raw.close();
      release();
    },
  };
}

/** Opens, or creates, the durable demo database and brings its schema up to date. */
export async function openEmbeddedDatabase(directory: string): Promise<EmbeddedDatabase> {
  const path = resolve(directory);
  mkdirSync(dirname(path), { recursive: true });
  const release = acquireLock(`${path}.lock`);
  try {
    const raw = await PGlite.create(path, OPTIONS);
    await migrate(raw);
    return wrap(raw, release);
  } catch (error) {
    release();
    throw error;
  }
}

/** A throwaway database. Pass a snapshot to start from data another test already prepared. */
export async function createMemoryDatabase(snapshot?: Blob): Promise<EmbeddedDatabase> {
  const raw = await PGlite.create({ ...OPTIONS, ...(snapshot ? { loadDataDir: snapshot } : {}) });
  if (!snapshot) await migrate(raw);
  return wrap(raw);
}
