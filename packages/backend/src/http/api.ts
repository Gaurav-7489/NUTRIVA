import { type Actor, decideAccess } from '@nutriva/auth';
import {
  API_PREFIX,
  type Endpoint,
  ERROR_STATUS,
  type ErrorBody,
  HEADERS,
  type ResponseMeta,
} from '@nutriva/contracts';
import { CursorError, newId, operations, sha256, violatedUniqueConstraint } from '@nutriva/db';
import type { Locale } from '@nutriva/domain';
import { Hono, type Context as HttpContext } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { type Context, contextFor, type Dependencies, type Handler, type HandlersOf } from '../context.ts';
import { Problem } from '../problem.ts';
import { resolveActor } from './session.ts';

const MAX_BODY_BYTES = 256 * 1024;
type Variables = { Variables: { requestId: string } };
export type Api = Hono<Variables>;

/** An application that answers every request, even an unknown one, in the documented envelope. */
export function createApi(dependencies: Dependencies): Api {
  const { mode, reportError } = dependencies;
  const app: Api = new Hono();

  app.use(async (http, next) => {
    const requestId = newId();
    http.set('requestId', requestId);
    http.header(HEADERS.requestId, requestId);
    http.header(HEADERS.mode, mode);
    http.header('cache-control', 'no-store');
    http.header('x-content-type-options', 'nosniff');
    await next();
  });
  app.use(
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (http) => fail(http, new Problem('PAYLOAD_TOO_LARGE', `At most ${MAX_BODY_BYTES} bytes`)),
    }),
  );
  app.notFound((http) => fail(http, new Problem('NOT_FOUND', 'There is no such endpoint')));
  app.onError((error, http) => {
    const problem = asProblem(error);
    if (problem) return fail(http, problem);
    reportError(error, `${http.req.method} ${http.req.path} ${http.get('requestId')}`);
    return fail(http, new Problem('INTERNAL_ERROR', 'Something went wrong. Quote the request ID.'));
  });
  return app;
}

/** Failures that are the caller's to fix. Everything else is ours and is reported. */
function asProblem(error: unknown): Problem | null {
  if (error instanceof Problem) return error;
  if (error instanceof CursorError) {
    return new Problem('VALIDATION_FAILED', error.message, { fieldErrors: { cursor: [error.message] } });
  }
  // Two identical requests passed the same check together. The database let only one of them win.
  return violatedUniqueConstraint(error) ? new Problem('ALREADY_EXISTS', 'This already exists') : null;
}

function fail(http: HttpContext, problem: Problem): Response {
  const { code, message, fieldErrors, details } = problem;
  const error: ErrorBody = {
    code,
    message,
    requestId: http.get('requestId'),
    ...(fieldErrors ? { fieldErrors: { ...fieldErrors } } : {}),
    ...(details === undefined ? {} : { details }),
  };
  return http.json({ error }, ERROR_STATUS[code]);
}

/** Connects a registry of endpoints to its handlers. */
export function mountEndpoints<Registry extends Record<string, Endpoint>>(
  app: Api,
  registry: Registry,
  handlers: HandlersOf<Registry>,
  dependencies: Dependencies,
): void {
  for (const [id, endpoint] of Object.entries(registry)) {
    const handler = handlers[id as keyof Registry] as unknown as Handler<Endpoint>;
    app.on(endpoint.method, API_PREFIX + endpoint.path, (http) =>
      answer(http as HttpContext<Variables>, id, endpoint, handler, dependencies),
    );
  }
  const paths = new Set(Object.values(registry).map((endpoint) => endpoint.path));
  for (const path of paths) {
    const methods = Object.values(registry).filter((endpoint) => endpoint.path === path);
    app.all(API_PREFIX + path, (http) => {
      http.header('allow', methods.map((endpoint) => endpoint.method).join(', '));
      return fail(http, new Problem('METHOD_NOT_ALLOWED', `${http.req.method} is not supported here`));
    });
  }
}

async function answer(
  http: HttpContext<Variables>,
  id: string,
  endpoint: Endpoint,
  handler: Handler<Endpoint>,
  dependencies: Dependencies,
): Promise<Response> {
  const { mode, store, clock } = dependencies;
  const now = clock();
  const token = /^Bearer (\S+)$/i.exec(http.req.header('authorization') ?? '')?.[1] ?? null;
  const actor = await resolveActor(store.db, mode, token, now);
  const access = decideAccess(actor, endpoint.access);
  if (access === 'sign_in_required') throw new Problem('SIGN_IN_REQUIRED', 'Sign in to continue');
  if (access === 'forbidden') throw new Problem('FORBIDDEN', 'This account may not do that');

  const input = {
    params: parsePath(endpoint, http.req.param()),
    query: parseInput(endpoint.query, http.req.query(), 'query'),
    body: parseInput(endpoint.body, await readBody(http), 'body'),
  };
  const idempotencyKey = http.req.header(HEADERS.idempotencyKey) ?? null;
  const request = {
    requestId: http.get('requestId'),
    now,
    locale: readLocale(http),
    actor,
    cartToken: http.req.header(HEADERS.cartToken) ?? null,
    idempotencyKey,
  };

  const act = (db: Context['db']) => handler(contextFor(dependencies, { ...request, db }), input);
  const result =
    endpoint.method === 'GET'
      ? await act(store.db)
      : await store.transaction((tx) =>
          endpoint.idempotent
            ? onlyOnce(tx, { id, actor, key: idempotencyKey, body: input.body, now }, () => act(tx))
            : act(tx),
        );
  // A returned problem is already committed. Throwing it now only chooses the answer.
  if (result instanceof Problem) throw result;
  if (endpoint.isFile) return sendFile(result as { mediaType: string; bytes: Uint8Array });

  // Parsing strips every field the contract does not name, so a private column cannot leak out.
  const data = endpoint.response.parse(result);
  const meta: ResponseMeta = { requestId: http.get('requestId'), mode, simulated: mode === 'demo' };
  return http.json({ data, meta }, endpoint.status);
}

/** Runs the work once per key. Any repeat, even one sent at the same moment, gets the first answer. */
async function onlyOnce(
  db: Context['db'],
  request: { id: string; actor: Actor; key: string | null; body: unknown; now: Date },
  work: () => Promise<unknown>,
): Promise<unknown> {
  const { id, actor, key, body, now } = request;
  if (!key) throw new Problem('IDEMPOTENCY_KEY_REQUIRED', `Send an ${HEADERS.idempotencyKey} header`);
  if (key.length < 8 || key.length > 200) {
    throw new Problem('VALIDATION_FAILED', 'An idempotency key has 8 to 200 characters');
  }
  const scope = `${id}:${'userId' in actor ? actor.userId : actor.kind}`;
  const requestHash = sha256(JSON.stringify(body ?? null));
  const earlier = await operations.claimIdempotencyKey(db, { scope, key, requestHash, now });
  if (earlier) {
    if (earlier.requestHash === requestHash) return earlier.response;
    throw new Problem('IDEMPOTENCY_KEY_REUSED', 'This key was used for a different request');
  }
  const result = await work();
  if (result instanceof Problem) await operations.releaseIdempotencyKey(db, scope, key);
  else await operations.storeIdempotentResponse(db, scope, key, result);
  return result;
}

function parsePath(endpoint: Endpoint, values: Record<string, string>): unknown {
  const result = endpoint.params.safeParse(values);
  if (!result.success) throw new Problem('NOT_FOUND', 'That address does not identify anything');
  return result.data;
}

function parseInput(schema: z.ZodType, value: unknown, part: 'query' | 'body'): unknown {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of result.error.issues) {
    const field = issue.path.join('.') || part;
    fieldErrors[field] = [...(fieldErrors[field] ?? []), issue.message];
  }
  throw new Problem('VALIDATION_FAILED', z.prettifyError(result.error), { fieldErrors });
}

async function readBody(http: HttpContext): Promise<unknown> {
  const text = await http.req.text();
  if (text === '') return undefined;
  if (!http.req.header('content-type')?.startsWith('application/json')) {
    throw new Problem('VALIDATION_FAILED', 'Send the body as application/json');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Problem('VALIDATION_FAILED', 'The body is not valid JSON');
  }
}

const readLocale = (http: HttpContext): Locale =>
  http.req.header('accept-language')?.toLowerCase().startsWith('ar') ? 'ar' : 'en';

function sendFile({ mediaType, bytes }: { mediaType: string; bytes: Uint8Array }): Response {
  return new Response(new Uint8Array(bytes), {
    headers: {
      'content-type': mediaType,
      // Evidence is uploaded by outsiders. Opened directly, it must not run anything.
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}
