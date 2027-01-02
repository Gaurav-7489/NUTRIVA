import type { ErrorCode } from '@nutriva/contracts';

interface ProblemContext {
  readonly fieldErrors?: Readonly<Record<string, string[]>>;
  readonly details?: unknown;
}

/** An outcome the caller can do something about. Anything else that is thrown is a fault. */
export class Problem extends Error {
  override readonly name = 'Problem';
  readonly code: ErrorCode;
  readonly fieldErrors: ProblemContext['fieldErrors'];
  readonly details: unknown;

  constructor(code: ErrorCode, message: string, context: ProblemContext = {}) {
    super(message);
    this.code = code;
    this.fieldErrors = context.fieldErrors;
    this.details = context.details;
  }
}

/** Also used for records of another tenant, so nobody can find out that they exist. */
export const notFound = (what: string): Problem => new Problem('NOT_FOUND', `${what} was not found`);

export const invalidField = (field: string, message: string): Problem =>
  new Problem('VALIDATION_FAILED', `${field}: ${message}`, { fieldErrors: { [field]: [message] } });

export const staleVersion = (what: string): Problem =>
  new Problem('VERSION_CONFLICT', `${what} changed since it was loaded. Load it again.`);

/** Turns "maybe a record" into "a record, or 404". */
export function found<Record>(record: Record | null | undefined, what: string): Record {
  if (record === null || record === undefined) throw notFound(what);
  return record;
}
