import { z } from 'zod';
import type { Endpoint } from './endpoint.ts';
import { coreEndpoints, demoEndpoints } from './endpoints.ts';
import { API_PREFIX, ERROR_STATUS, type ErrorCode, errorSchema, HEADERS, successSchema } from './envelope.ts';
import * as catalogue from './schemas/catalogue.ts';
import * as commerce from './schemas/commerce.ts';
import * as common from './schemas/common.ts';
import * as operations from './schemas/operations.ts';
import * as search from './schemas/search.ts';
import * as supply from './schemas/supply.ts';

type Json = Record<string, unknown>;

/** Schemas that appear in several places become named components instead of being repeated. */
const COMPONENTS: Record<string, z.ZodType> = {
  Money: common.moneySchema,
  Zone: common.zoneSchema,
  Error: errorSchema,
  Measured: catalogue.measuredSchema,
  ProductSummary: catalogue.productSummarySchema,
  ProductFacts: catalogue.productFactsSchema,
  Offer: catalogue.offerSchema,
  SearchIntent: search.searchIntentSchema,
  SearchResponse: search.searchResponseSchema,
  Cart: commerce.cartSchema,
  Quote: commerce.quoteSchema,
  SupplierOrder: commerce.supplierOrderSchema,
  OrderSummary: commerce.orderSummarySchema,
  OrderDetail: commerce.orderDetailSchema,
  SubmissionContent: supply.submissionContentSchema,
  SubmissionSummary: supply.submissionSummarySchema,
  SubmissionDetail: supply.submissionDetailSchema,
  ReviewDetail: supply.reviewDetailSchema,
  SupplierDetail: supply.supplierDetailSchema,
  SupplierOffer: supply.supplierOfferSchema,
  Identity: operations.identitySchema,
};

const COMMON_ERRORS: readonly ErrorCode[] = ['VALIDATION_FAILED', 'INTERNAL_ERROR'];

export function buildOpenApiDocument(): Json {
  const registry = z.registry<{ id: string }>();
  for (const [id, schema] of Object.entries(COMPONENTS)) registry.add(schema, { id });
  const components: Json = {};

  const convert = (schema: z.ZodType, io: 'input' | 'output'): Json => {
    const converted = z.toJSONSchema(schema, { io, metadata: registry, unrepresentable: 'any' }) as Json;
    const { $defs, $schema: _dialect, id: _id, ...rest } = converted;
    Object.assign(components, $defs);
    return rest;
  };

  const paths: Record<string, Json> = {};
  const describe = (id: string, endpoint: Endpoint, isDemoOnly: boolean) => {
    const access =
      endpoint.access.kind === 'staff'
        ? `staff with \`${endpoint.access.permission}\``
        : endpoint.access.kind;
    const errors = [...COMMON_ERRORS, ...accessErrors(endpoint), ...endpoint.errors];
    const byStatus = Map.groupBy(errors, (code) => ERROR_STATUS[code]);
    const path = endpoint.path.replace(/:(\w+)/g, '{$1}');
    paths[path] ??= {};
    paths[path][endpoint.method.toLowerCase()] = {
      operationId: id,
      tags: [endpoint.tag],
      summary: endpoint.summary,
      description: `Access: ${access}.${isDemoOnly ? ' Exists only in demo mode.' : ''}`,
      security: endpoint.access.kind === 'public' ? [{}, { session: [] }] : [{ session: [] }],
      parameters: [
        ...parametersOf(convert(endpoint.params, 'input'), 'path'),
        ...parametersOf(convert(endpoint.query, 'input'), 'query'),
        ...(endpoint.idempotent
          ? [
              {
                name: HEADERS.idempotencyKey,
                in: 'header',
                required: true,
                schema: { type: 'string', minLength: 8 },
              },
            ]
          : []),
      ],
      ...(endpoint.body instanceof z.ZodUndefined
        ? {}
        : {
            requestBody: {
              required: true,
              content: { 'application/json': { schema: convert(endpoint.body, 'input') } },
            },
          }),
      responses: {
        [endpoint.status]: {
          description: 'Success',
          content: endpoint.isFile
            ? { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } }
            : { 'application/json': { schema: convert(successSchema(endpoint.response), 'output') } },
        },
        ...Object.fromEntries(
          [...byStatus].map(([status, codes]) => [
            status,
            {
              description: [...new Set(codes)].join(', '),
              content: { 'application/json': { schema: convert(errorSchema, 'output') } },
            },
          ]),
        ),
      },
    };
  };
  for (const [id, endpoint] of Object.entries(coreEndpoints)) describe(id, endpoint, false);
  for (const [id, endpoint] of Object.entries(demoEndpoints)) describe(id, endpoint, true);

  const document = {
    openapi: '3.1.0',
    info: {
      title: 'NUTRIVA API',
      version: '0.1.0',
      description: 'Generated from packages/contracts. NUTRIVA is a working name. Demo data is fictional.',
    },
    servers: [{ url: API_PREFIX }],
    paths,
    components: {
      securitySchemes: { session: { type: 'http', scheme: 'bearer' } },
      schemas: Object.fromEntries(Object.entries(components).sort(([a], [b]) => (a < b ? -1 : 1))),
    },
  };
  return JSON.parse(JSON.stringify(document).replaceAll('#/$defs/', '#/components/schemas/')) as Json;
}

function accessErrors(endpoint: Endpoint): ErrorCode[] {
  const hasRecord = endpoint.path.includes(':');
  return [
    ...(endpoint.access.kind === 'public' ? [] : (['SIGN_IN_REQUIRED'] as const)),
    ...(['public', 'signed_in'].includes(endpoint.access.kind) ? [] : (['FORBIDDEN'] as const)),
    ...(hasRecord ? (['NOT_FOUND'] as const) : []),
    ...(endpoint.idempotent ? (['IDEMPOTENCY_KEY_REQUIRED', 'IDEMPOTENCY_KEY_REUSED'] as const) : []),
  ];
}

function parametersOf(schema: Json, location: 'path' | 'query'): Json[] {
  const properties = (schema.properties ?? {}) as Record<string, Json>;
  const required = (schema.required ?? []) as string[];
  return Object.entries(properties).map(([name, value]) => ({
    name,
    in: location,
    required: location === 'path' || required.includes(name),
    schema: value,
    ...(value.type === 'array' ? { style: 'form', explode: false } : {}),
  }));
}
