/**
 * Generates the TypeScript view of the database from the migrated schema, so the SQL migrations
 * stay the only definition. CHECK constraints become literal types. Run: pnpm generate:db
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createMemoryDatabase, type EmbeddedDatabase } from '@nutriva/db/embedded';

const TARGET = join(import.meta.dirname, '../packages/db/src/generated/database.ts');
const SCHEMAS = ['identity', 'supply', 'catalogue', 'commerce', 'operations'];

interface Column {
  schema: string;
  table: string;
  column: string;
  type: string;
  nullable: boolean;
  has_default: boolean;
  identity: string;
  generated: string;
}

const camel = (name: string) => name.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());

const TYPES: Record<string, string> = {
  uuid: 'string',
  text: 'string',
  date: 'string',
  tsvector: 'string',
  int2: 'number',
  int4: 'number',
  int8: 'number',
  numeric: 'number',
  bool: 'boolean',
  timestamptz: 'Date',
  jsonb: 'unknown',
  _text: 'string[]',
  _int4: 'number[]',
};

/** Reads `status = ANY (ARRAY['a'::text, 'b'::text])` and the array form `lanes <@ ARRAY[...]`. */
function literalUnions(definitions: readonly string[]): Map<string, { values: string[]; isList: boolean }> {
  const unions = new Map<string, { values: string[]; isList: boolean }>();
  for (const definition of definitions) {
    const list = /\(\(?(\w+) = ANY \(ARRAY\[([^\]]+)\]\)\)?\)$/.exec(definition);
    const single = /^CHECK \(\((\w+) = ('[^']+'::text)\)\)$/.exec(definition);
    const contained = /(\w+) <@ ARRAY\[((?:'[^']+'::text(?:, )?)+)\]/.exec(definition);
    const match =
      contained ?? (definition.includes(' OR ') || definition.includes(' AND ') ? null : (list ?? single));
    if (!match?.[1] || !match[2]) continue;
    const values = [...match[2].matchAll(/'([^']+)'::text/g)].map((entry) => entry[1] as string);
    unions.set(match[1], { values, isList: contained !== null });
  }
  return unions;
}

export async function renderDatabaseTypes(database: EmbeddedDatabase): Promise<string> {
  const { rows: columns } = await database.raw.query<Column>(
    `select n.nspname as schema, c.relname as table, a.attname as column, t.typname as type,
            not a.attnotnull as nullable, a.atthasdef as has_default,
            a.attidentity as identity, a.attgenerated as generated
     from pg_attribute a
     join pg_class c on c.oid = a.attrelid
     join pg_namespace n on n.oid = c.relnamespace
     join pg_type t on t.oid = a.atttypid
     where c.relkind = 'r' and a.attnum > 0 and not a.attisdropped and n.nspname = any($1)
     order by array_position($1, n.nspname::text), c.relname, a.attnum`,
    [SCHEMAS],
  );
  const { rows: checks } = await database.raw.query<{ owner: string; definition: string }>(
    `select n.nspname || '.' || c.relname as owner, pg_get_constraintdef(k.oid) as definition
     from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace
     where k.contype = 'c' and n.nspname = any($1) order by k.conname`,
    [SCHEMAS],
  );

  const tables = Map.groupBy(columns, (column) => `${column.schema}.${column.table}`);
  const interfaces: string[] = [];
  const index: string[] = [];
  for (const [name, tableColumns] of tables) {
    const unions = literalUnions(
      checks.filter((check) => check.owner === name).map((check) => check.definition),
    );
    const fields = tableColumns.map((column) => {
      const base = TYPES[column.type];
      if (!base) throw new Error(`No TypeScript type for ${name}.${column.column} (${column.type})`);
      const union = unions.get(column.column);
      const literal = union?.values.map((value) => `'${value}'`).join(' | ');
      const type = literal ? (union?.isList ? `(${literal})[]` : literal) : base;
      const full = column.nullable ? `${type} | null` : type;
      const isAlways = column.generated !== '' || column.identity === 'a';
      const wrapped = isAlways
        ? `GeneratedAlways<${full}>`
        : column.has_default
          ? `Generated<${full}>`
          : full;
      return `  ${camel(column.column)}: ${wrapped};`;
    });
    const [schema = '', table = ''] = name.split('.');
    const typeName = `${camel(`_${schema}`)}${camel(`_${table}`)}Table`;
    interfaces.push(`export interface ${typeName} {\n${fields.join('\n')}\n}`);
    index.push(`  '${schema}.${camel(table)}': ${typeName};`);
  }
  return [
    '// Generated from packages/db/migrations by scripts/generate-db-types.ts. Do not edit.',
    "import type { Generated, GeneratedAlways } from 'kysely';",
    '',
    interfaces.join('\n\n'),
    '',
    `export interface Database {\n${index.join('\n')}\n}`,
    '',
  ].join('\n');
}

if (import.meta.main) {
  const database = await createMemoryDatabase();
  writeFileSync(TARGET, await renderDatabaseTypes(database));
  await database.close();
  console.log(`Wrote ${TARGET}`);
}
