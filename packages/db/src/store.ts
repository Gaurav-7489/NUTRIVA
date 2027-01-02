import { CamelCasePlugin, type Dialect, Kysely, type RawBuilder, sql } from 'kysely';
import type { Database } from './generated/database.ts';

/** The handle repositories receive. Inside a use case it is the current transaction. */
export type Db = Kysely<Database>;

export interface Store {
  /** For reads outside a transaction. Mutations go through `transaction`. */
  readonly db: Db;
  /** Commits when `work` resolves and rolls everything back when it throws. */
  transaction<Result>(work: (tx: Db) => Promise<Result>): Promise<Result>;
}

/** The only place that knows which driver is in use. The demo passes an embedded database. */
export function createStore(dialect: Dialect): Store {
  // JSON columns hold application data. Renaming their keys would corrupt snapshots.
  const db = new Kysely<Database>({
    dialect,
    plugins: [new CamelCasePlugin({ maintainNestedObjectKeys: true })],
  });
  return { db, transaction: (work) => db.transaction().execute(work) };
}

/** Binds a value as `jsonb`. Explicit, because drivers disagree about how to send arrays. */
export function json<Value>(value: Value): RawBuilder<Value> {
  return sql`${JSON.stringify(value)}::jsonb`;
}

/** The name of the unique constraint that refused a write, or null for any other error. */
export function violatedUniqueConstraint(error: unknown): string | null {
  const { code, constraint } = (error ?? {}) as { code?: unknown; constraint?: unknown };
  return code === '23505' ? String(constraint ?? 'unique') : null;
}
