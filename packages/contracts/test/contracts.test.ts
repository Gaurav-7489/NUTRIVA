import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  ApiError,
  coreEndpoints,
  createApiClient,
  demoEndpoints,
  EVENT_TYPES,
  endpoints,
  eventPayloads,
  parseEvent,
  productSummarySchema,
  quoteRequestSchema,
  searchIntentSchema,
} from '../src/index.ts';
import { buildOpenApiDocument } from '../src/openapi.ts';

const id = '018f3c2a-7b1e-7c3d-8a4f-1b2c3d4e5f60';

describe('endpoint registry', () => {
  const all = Object.entries(endpoints);

  it('has one meaning for each method and path', () => {
    const routes = all.map(([, endpoint]) => `${endpoint.method} ${endpoint.path.replace(/:\w+/g, ':')}`);
    expect(new Set(routes).size).toBe(routes.length);
  });

  it('keeps every route that signs in without proof, or wipes data, out of the core registry', () => {
    const isDemoPath = (path: string) => path.startsWith('/demo/') || path.startsWith('/auth/demo/');
    expect(Object.values(coreEndpoints).filter((endpoint) => isDemoPath(endpoint.path))).toEqual([]);
    expect(Object.values(demoEndpoints).every((endpoint) => isDemoPath(endpoint.path))).toBe(true);
  });

  it('guards each workspace with its own access rule', () => {
    for (const [name, endpoint] of all) {
      if (endpoint.path.startsWith('/admin/')) expect(endpoint.access.kind, name).toBe('staff');
      if (endpoint.path.startsWith('/supplier/')) expect(endpoint.access.kind, name).toBe('supplier');
      if (endpoint.path.startsWith('/orders')) expect(endpoint.access.kind, name).toBe('customer');
    }
  });

  it('demands an idempotency key where a repeat would cost money', () => {
    expect(all.filter(([, endpoint]) => endpoint.idempotent).map(([name]) => name)).toEqual(['confirmQuote']);
  });

  it('never accepts a tenant, user or role from a request body', () => {
    for (const [name, endpoint] of all) {
      const schema = JSON.stringify(z.toJSONSchema(endpoint.body, { io: 'input', unrepresentable: 'any' }));
      for (const field of ['supplierId', 'organisationId', 'userId', 'customerId', 'actorId', 'role']) {
        expect(schema.includes(`"${field}":`), `${name} accepts ${field}`).toBe(false);
      }
    }
  });
});

describe('schemas', () => {
  it('refuses fields nobody asked for instead of ignoring them', () => {
    const body = { cartId: id, cartVersion: 1, zoneId: id, strategy: 'cheapest', discountMinor: 5_000 };
    expect(quoteRequestSchema.safeParse(body).success).toBe(false);
  });

  it('limits search to known filters', () => {
    const intent = { ...JSON.parse('{}'), sql: 'drop table users' };
    expect(searchIntentSchema.safeParse(intent).success).toBe(false);
  });

  it('removes anything private that slips into a response', () => {
    const shape = productSummarySchema.pick({ variantId: true, slug: true });
    expect(shape.parse({ variantId: id, slug: 'x', supplierCost: 100 })).toEqual({
      variantId: id,
      slug: 'x',
    });
  });

  it('reads comma-separated filters from a query string', () => {
    const query = coreEndpoints.listProducts.query.parse({
      category: 'snacks,bakery',
      available: 'true',
      limit: '12',
    });
    expect(query).toMatchObject({
      category: ['snacks', 'bakery'],
      available: true,
      limit: 12,
      storage: [],
      sort: 'relevance',
    });
    expect(coreEndpoints.listProducts.query.safeParse({ category: 'weapons' }).success).toBe(false);
  });
});

describe('events', () => {
  const envelope = {
    eventId: id,
    occurredAt: '2027-01-04T08:00:00.000Z',
    aggregateId: id,
    aggregateVersion: 1,
    tenantId: null,
    requestId: 'req-1',
  };

  it('accepts a well-formed event and refuses a malformed payload', () => {
    const event = {
      ...envelope,
      eventType: 'ProductRequested',
      payload: { requestId: id, reference: 'PR-1' },
    };
    expect(parseEvent(event)).toMatchObject({ eventType: 'ProductRequested' });
    expect(() => parseEvent({ ...event, payload: { reference: 5 } })).toThrow(z.ZodError);
    expect(() => parseEvent({ ...event, eventType: 'Unknown' })).toThrow(z.ZodError);
  });

  it('never carries contact details or amounts', () => {
    for (const type of EVENT_TYPES) {
      const schema = JSON.stringify(z.toJSONSchema(eventPayloads[type]));
      expect(schema, type).not.toMatch(/email|phone|contact|minor|price/i);
    }
  });
});

describe('typed client', () => {
  const meta = { requestId: 'r1', mode: 'demo', simulated: true };
  const respond = (body: unknown, status = 200) =>
    vi.fn(async (..._request: Parameters<typeof fetch>) => new Response(JSON.stringify(body), { status }));

  it('fills the path, serialises lists and returns checked data', async () => {
    const fetch = respond({ data: { items: [], total: 0, nextCursor: null }, meta });
    const call = createApiClient({ baseUrl: 'http://api.test/api/v1', fetch });
    const { data } = await call('listProducts', {
      query: { category: ['snacks', 'bakery'], storage: [], limit: 12 },
    });
    expect(data.total).toBe(0);
    expect(fetch.mock.calls[0]?.[0]).toBe(
      'http://api.test/api/v1/products?category=snacks%2Cbakery&limit=12',
    );
  });

  it('escapes path values', async () => {
    const fetch = respond({ error: { code: 'NOT_FOUND', message: 'No', requestId: 'r1' } }, 404);
    const call = createApiClient({ baseUrl: 'http://api.test', fetch });
    await expect(call('getProduct', { params: { ref: '../admin?x=1' } })).rejects.toThrow(ApiError);
    expect(fetch.mock.calls[0]?.[0]).toBe('http://api.test/products/..%2Fadmin%3Fx%3D1');
  });

  it('turns an error envelope into an error with its code and field messages', async () => {
    const error = {
      code: 'VALIDATION_FAILED',
      message: 'Bad',
      requestId: 'r2',
      fieldErrors: { wanted: ['Too short'] },
    };
    const call = createApiClient({ baseUrl: 'http://api.test', fetch: respond({ error }, 400) });
    await expect(call('requestProduct', { body: { wanted: 'xx' } })).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_FAILED',
      requestId: 'r2',
      fieldErrors: { wanted: ['Too short'] },
    });
  });

  it('reports an unreachable API as unavailable', async () => {
    const fetch = vi.fn(async () => Promise.reject(new TypeError('fetch failed')));
    const call = createApiClient({ baseUrl: 'http://api.test', fetch });
    await expect(call('getSystemStatus', {})).rejects.toMatchObject({
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
    });
  });

  it('refuses a response that breaks the contract', async () => {
    const call = createApiClient({
      baseUrl: 'http://api.test',
      fetch: respond({ data: { mode: 'demo' }, meta }),
    });
    await expect(call('getSystemStatus', {})).rejects.toThrow(z.ZodError);
  });
});

describe('OpenAPI document', () => {
  it('describes every endpoint and resolves every reference', () => {
    const document = buildOpenApiDocument() as {
      paths: Record<string, object>;
      components: { schemas: object };
    };
    const operations = Object.values(document.paths).flatMap((methods) => Object.keys(methods));
    expect(operations).toHaveLength(Object.keys(endpoints).length);
    const text = JSON.stringify(document);
    const referenced = [...text.matchAll(/"#\/components\/schemas\/(\w+)"/g)].map(
      (match) => match[1] as string,
    );
    expect(referenced.length).toBeGreaterThan(20);
    for (const name of referenced) expect(document.components.schemas).toHaveProperty(name);
    expect(text).not.toContain('$defs');
  });
});
