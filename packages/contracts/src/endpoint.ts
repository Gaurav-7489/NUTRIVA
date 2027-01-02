import type { AccessRule } from '@nutriva/auth';
import { z } from 'zod';
import type { ErrorCode } from './envelope.ts';
import { idSchema } from './schemas/common.ts';

export type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';

/** Names after a colon in the path. Each is a UUID, except `ref`, which is an ID or a slug. */
type PathParams<Path extends string> = Path extends `${string}:${infer Name}/${infer Rest}`
  ? { readonly [Key in Name]: string } & PathParams<Rest>
  : Path extends `${string}:${infer Name}`
    ? { readonly [Key in Name]: string }
    : unknown;

export interface Endpoint<
  Path extends string = string,
  Query extends z.ZodType = z.ZodType,
  Body extends z.ZodType = z.ZodType,
  Response extends z.ZodType = z.ZodType,
> {
  readonly method: HttpMethod;
  readonly path: Path;
  readonly tag: string;
  readonly summary: string;
  readonly access: AccessRule;
  readonly params: z.ZodType<PathParams<Path>>;
  readonly query: Query;
  readonly body: Body;
  readonly response: Response;
  readonly status: 200 | 201 | 202;
  /** Requires an Idempotency-Key. A repeated key returns the first answer instead of acting again. */
  readonly idempotent: boolean;
  /** Returns file bytes instead of a JSON envelope. */
  readonly isFile: boolean;
  /** Errors beyond the ones every endpoint can return. */
  readonly errors: readonly ErrorCode[];
}

const noQuery = z.object({});
const noBody = z.undefined();

interface Definition<Path extends string, Query, Body, Response> {
  method: HttpMethod;
  path: Path;
  tag: string;
  summary: string;
  access: AccessRule;
  query?: Query;
  body?: Body;
  response: Response;
  status?: 200 | 201 | 202;
  idempotent?: boolean;
  isFile?: boolean;
  errors?: readonly ErrorCode[];
}

export function defineEndpoint<
  const Path extends string,
  Response extends z.ZodType,
  Query extends z.ZodType = typeof noQuery,
  Body extends z.ZodType = typeof noBody,
>(definition: Definition<Path, Query, Body, Response>): Endpoint<Path, Query, Body, Response> {
  const names = [...definition.path.matchAll(/:(\w+)/g)].map((match) => match[1] as string);
  const params = z.object(
    Object.fromEntries(names.map((name) => [name, name === 'ref' ? z.string().min(1).max(120) : idSchema])),
  );
  return {
    status: 200,
    idempotent: false,
    isFile: false,
    errors: [],
    ...definition,
    params: params as unknown as z.ZodType<PathParams<Path>>,
    query: (definition.query ?? noQuery) as Query,
    body: (definition.body ?? noBody) as Body,
  };
}

/** What a file endpoint returns inside the server. Over HTTP it is the bytes and the media type. */
export const fileSchema = z.custom<{ mediaType: string; bytes: Uint8Array }>();
