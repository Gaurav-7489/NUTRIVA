import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PGlite } from '@electric-sql/pglite';
import { sha256 } from '../ids.ts';

const MIGRATIONS = join(import.meta.dirname, '../../migrations');

export interface Migration {
  readonly version: string;
  readonly name: string;
  readonly sql: string;
  readonly checksum: string;
}

export class MigrationError extends Error {
  override readonly name = 'MigrationError';
}

export function readMigrations(directory: string = MIGRATIONS): Migration[] {
  return readdirSync(directory)
    .filter((file) => file.endsWith('.sql'))
    .sort()
    .map((file) => {
      const sql = readFileSync(join(directory, file), 'utf8');
      const [version = '', ...name] = file.replace(/\.sql$/, '').split('_');
      return { version, name: name.join('_'), sql, checksum: sha256(sql) };
    });
}

/** Applies what is missing, one transaction per file. Applied files must never change. */
export async function migrate(
  database: PGlite,
  migrations: readonly Migration[] = readMigrations(),
): Promise<number> {
  await database.exec(`create table if not exists public.schema_migrations (
    version text primary key, name text not null, checksum text not null, applied_at timestamptz not null default now()
  )`);
  const { rows } = await database.query<{ version: string; checksum: string }>(
    'select version, checksum from public.schema_migrations',
  );
  const applied = new Map(rows.map((row) => [row.version, row.checksum]));

  let count = 0;
  for (const migration of migrations) {
    const checksum = applied.get(migration.version);
    if (checksum === migration.checksum) continue;
    if (checksum) {
      throw new MigrationError(
        `Migration ${migration.version}_${migration.name} changed after it was applied. ` +
          'Add a new migration instead. For a disposable demo database, delete its data directory.',
      );
    }
    await database.transaction(async (tx) => {
      await tx.exec(migration.sql);
      await tx.query('insert into public.schema_migrations (version, name, checksum) values ($1, $2, $3)', [
        migration.version,
        migration.name,
        migration.checksum,
      ]);
    });
    count += 1;
  }
  return count;
}
