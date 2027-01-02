import type { ServerEnvironment } from '@nutriva/config';
import type { Dependencies } from './context.ts';

/** What a host runs on, or what somebody still has to provide before it can serve anyone. */
export interface Provisioning {
  readonly dependencies: Dependencies | null;
  readonly missing: readonly string[];
}

/**
 * Everything outside the demo starts here, for the API and the worker alike. Stage 01 provisions
 * nothing, so both hosts stay closed. Stage 07 connects the database and sign-in, and Stage 08 the
 * providers, each behind its own gate: see docs/ROADMAP.md.
 */
export function provision(_environment: ServerEnvironment): Provisioning {
  return {
    dependencies: null,
    missing: [
      'database',
      'sign-in',
      'evidence storage',
      'label reader',
      'payments',
      'messages',
      'supplier feeds',
    ],
  };
}
