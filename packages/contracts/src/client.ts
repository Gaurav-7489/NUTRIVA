import type { z } from 'zod';
import { type EndpointId, type EndpointOf, endpoints, type ResponseOf } from './endpoints.ts';
import { type ErrorBody, errorSchema, HEADERS, type ResponseMeta, successSchema } from './envelope.ts';

type Simplify<Type> = { [Key in keyof Type]: Type[Key] };
type Part<Name extends string, Value> = [Value] extends [undefined]
  ? unknown
  : unknown extends Value
    ? unknown
    : { readonly [Key in Name]: Value };

/** Exactly the inputs an endpoint takes: nothing optional that matters, nothing that is ignored. */
export type RequestInput<Id extends EndpointId> = Simplify<
  Part<'params', z.output<EndpointOf<Id>['params']>> &
    Part<'body', z.input<EndpointOf<Id>['body']>> & {
      readonly query?: Partial<z.output<EndpointOf<Id>['query']>>;
      readonly idempotencyKey?: string;
    }
>;

export class ApiError extends Error {
  override readonly name = 'ApiError';
  readonly status: number;
  readonly code: ErrorBody['code'];
  readonly requestId: string;
  readonly fieldErrors: Readonly<Record<string, string[]>>;
  readonly details: unknown;

  constructor(status: number, body: ErrorBody, options?: ErrorOptions) {
    super(body.message, options);
    this.status = status;
    this.code = body.code;
    this.requestId = body.requestId;
    this.fieldErrors = body.fieldErrors ?? {};
    this.details = body.details;
  }
}

export interface ApiClientOptions {
  readonly baseUrl: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly fetch?: typeof globalThis.fetch;
  readonly timeoutMs?: number;
}

export interface ApiResult<Data> {
  readonly data: Data;
  readonly meta: ResponseMeta;
}

export type ApiClient = <Id extends EndpointId>(
  id: Id,
  input: RequestInput<Id>,
) => Promise<ApiResult<ResponseOf<Id>>>;

interface LooseInput {
  params?: Record<string, string>;
  query?: Record<string, unknown>;
  body?: unknown;
  idempotencyKey?: string;
}

function buildUrl(baseUrl: string, path: string, input: LooseInput): string {
  const filled = path.replace(/:(\w+)/g, (_, name: string) => encodeURIComponent(input.params?.[name] ?? ''));
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(input.query ?? {})) {
    if (value === undefined || value === null || (Array.isArray(value) && value.length === 0)) continue;
    search.set(name, Array.isArray(value) ? value.join(',') : String(value));
  }
  const query = search.toString();
  return `${baseUrl}${filled}${query ? `?${query}` : ''}`;
}

/**
 * Typed access to the API. Responses are checked against the same schemas the server uses, so a
 * mismatch between deployments fails here and not somewhere inside a screen.
 */
export function createApiClient(options: ApiClientOptions): ApiClient {
  const send = options.fetch ?? globalThis.fetch;
  return async (id, input) => {
    const endpoint = endpoints[id];
    const { body, idempotencyKey, ...address } = input as LooseInput;
    let response: Response;
    try {
      response = await send(buildUrl(options.baseUrl, endpoint.path, address), {
        method: endpoint.method,
        headers: {
          accept: 'application/json',
          ...options.headers,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(idempotencyKey ? { [HEADERS.idempotencyKey]: idempotencyKey } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
      });
    } catch (cause) {
      const message = 'The NUTRIVA API cannot be reached';
      throw new ApiError(503, { code: 'SERVICE_UNAVAILABLE', message, requestId: 'none' }, { cause });
    }

    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const failure = errorSchema.safeParse(payload);
      if (failure.success) throw new ApiError(response.status, failure.data.error);
      const requestId = response.headers.get(HEADERS.requestId) ?? 'none';
      const message = `Unexpected ${response.status} response`;
      throw new ApiError(response.status, { code: 'INTERNAL_ERROR', message, requestId });
    }
    const result = successSchema(endpoint.response as z.ZodType).parse(payload);
    return result as ApiResult<ResponseOf<typeof id>>;
  };
}
