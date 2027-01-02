import type { SelectQueryBuilder } from 'kysely';
import { sql } from 'kysely';

export interface PageRequest {
  readonly cursor?: string | undefined;
  readonly limit: number;
}
export interface Page<Item> {
  readonly items: Item[];
  readonly total: number;
  readonly nextCursor: string | null;
}

export class CursorError extends Error {
  override readonly name = 'CursorError';
}

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

function decode(cursor: string): unknown {
  try {
    return JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw new CursorError('Unreadable cursor');
  }
}

/** Newest first. New rows arriving between two pages neither repeat nor hide an item. */
export async function pageByTime<Schema, Tables extends keyof Schema, Row extends { id: string }>(
  query: SelectQueryBuilder<Schema, Tables, Row>,
  timeColumn: string,
  idColumn: string,
  request: PageRequest,
  timeOf: (row: Row) => Date,
): Promise<Page<Row>> {
  const { total } = (await query
    .clearSelect()
    .select(sql<number>`count(*)`.as('total'))
    .executeTakeFirstOrThrow()) as { total: number };
  let page = query;
  if (request.cursor) {
    const position = decode(request.cursor);
    const [time, id] = Array.isArray(position) ? position : [];
    if (typeof time !== 'string' || Number.isNaN(Date.parse(time)) || typeof id !== 'string') {
      throw new CursorError('Unreadable cursor');
    }
    page = page.where(
      sql<boolean>`(${sql.ref(timeColumn)}, ${sql.ref(idColumn)}::text) < (${time}::timestamptz, ${id})`,
    );
  }
  const rows = (await page
    .orderBy(sql.ref(timeColumn), 'desc')
    .orderBy(sql`${sql.ref(idColumn)}::text`, 'desc')
    .limit(request.limit + 1)
    .execute()) as Row[];
  const items = rows.slice(0, request.limit);
  const last = items.at(-1);
  const nextCursor =
    rows.length > request.limit && last ? encode([timeOf(last).toISOString(), last.id]) : null;
  return { items, total, nextCursor };
}

/** Pages a list that was ranked in memory. */
export function pageOfList<Item>(list: readonly Item[], request: PageRequest): Page<Item> {
  const offset = request.cursor ? decode(request.cursor) : 0;
  if (typeof offset !== 'number' || !Number.isInteger(offset) || offset < 0)
    throw new CursorError('Unreadable cursor');
  const end = offset + request.limit;
  return {
    items: list.slice(offset, end),
    total: list.length,
    nextCursor: end < list.length ? encode(end) : null,
  };
}
