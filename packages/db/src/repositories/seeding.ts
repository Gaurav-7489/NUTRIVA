import { type Insertable, sql } from 'kysely';
import type { Database } from '../generated/database.ts';
import type { Db } from '../store.ts';
import { readEnvironment } from './operations.ts';

/**
 * What fixtures need on top of the other repositories. It is a separate entry point, so a host that
 * runs the real service never contains code that empties a database.
 */

export class NotADemoDatabaseError extends Error {
  override readonly name = 'NotADemoDatabaseError';
}

/**
 * Empties a demo database. Any other database is refused, and so is one that holds data but does
 * not say what it is.
 */
export async function clearDemoData(db: Db): Promise<void> {
  const environment = await readEnvironment(db);
  if (environment && environment.mode !== 'demo') {
    throw new NotADemoDatabaseError(`This is a ${environment.mode} database. Only a demo can be reset.`);
  }
  if (!environment) {
    if (await db.selectFrom('identity.users').select('id').limit(1).executeTakeFirst()) {
      throw new NotADemoDatabaseError('This database holds users but is not marked as a demo.');
    }
    await db.insertInto('operations.environment').values({ mode: 'demo' }).execute();
  }
  const { rows } = await sql<{ name: string }>`
    select format('%I.%I', schemaname, tablename) as name from pg_tables
    where schemaname in ('identity', 'supply', 'catalogue', 'commerce', 'operations')
      and not (schemaname = 'operations' and tablename = 'environment')`.execute(db);
  await sql`truncate ${sql.raw(rows.map((row) => row.name).join(', '))}`.execute(db);
}

export async function markSeeded(db: Db, fixtureVersion: string, seededAt: Date): Promise<void> {
  await db.updateTable('operations.environment').set({ fixtureVersion, seededAt }).execute();
}

type Table = keyof Database;

/** Adds many rows in one statement. Every constraint and trigger still applies. */
export async function insertRows<Name extends Table>(
  db: Db,
  table: Name,
  rows: ReadonlyArray<Insertable<Database[Name]>>,
): Promise<void> {
  if (rows.length === 0) return;
  // The signature above is exact. Kysely cannot follow it through a table chosen at run time.
  await db
    .insertInto(table as 'identity.users')
    .values(rows as never)
    .execute();
}
