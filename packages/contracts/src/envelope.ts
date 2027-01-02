import { RUNTIME_MODES } from '@nutriva/domain';
import { z } from 'zod';

/** Every error code the API can return and the one HTTP status each belongs to. */
export const ERROR_STATUS = {
  VALIDATION_FAILED: 400,
  SIGN_IN_REQUIRED: 401,
  CODE_INCORRECT: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  METHOD_NOT_ALLOWED: 405,
  VERSION_CONFLICT: 409,
  INVALID_TRANSITION: 409,
  QUOTE_EXPIRED: 409,
  QUOTE_CHANGED: 409,
  CART_CLOSED: 409,
  IDEMPOTENCY_KEY_REUSED: 409,
  ALREADY_EXISTS: 409,
  PAYLOAD_TOO_LARGE: 413,
  OFFER_NOT_AVAILABLE: 422,
  BASKET_NOT_DELIVERABLE: 422,
  TERMS_NOT_ACCEPTED: 422,
  EVIDENCE_REQUIRED: 422,
  PUBLICATION_BLOCKED: 422,
  DEMO_CONTACT_REQUIRED: 422,
  IDEMPOTENCY_KEY_REQUIRED: 422,
  TOO_MANY_ATTEMPTS: 429,
  INTERNAL_ERROR: 500,
  SERVICE_UNAVAILABLE: 503,
} as const;
export type ErrorCode = keyof typeof ERROR_STATUS;
export const ERROR_CODES = Object.keys(ERROR_STATUS) as [ErrorCode, ...ErrorCode[]];

export const metaSchema = z.object({
  requestId: z.string(),
  mode: z.enum(RUNTIME_MODES),
  /** True while any of the data is fictional. Screens must say so. */
  simulated: z.boolean(),
});
export type ResponseMeta = z.infer<typeof metaSchema>;

export const successSchema = <Data extends z.ZodType>(data: Data) => z.object({ data, meta: metaSchema });

export const errorSchema = z.object({
  error: z.object({
    code: z.enum(ERROR_CODES),
    /** For developers and logs. Screens translate the code instead. */
    message: z.string(),
    requestId: z.string(),
    fieldErrors: z.record(z.string(), z.array(z.string())).optional(),
    /** Structured context for codes that need it, such as the replacement quote. */
    details: z.unknown().optional(),
  }),
});
export type ErrorBody = z.infer<typeof errorSchema>['error'];

export const HEADERS = {
  mode: 'x-nutriva-mode',
  requestId: 'x-request-id',
  cartToken: 'x-cart-token',
  idempotencyKey: 'idempotency-key',
} as const;
export const API_PREFIX = '/api/v1';
