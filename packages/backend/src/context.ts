import type { Actor } from '@nutriva/auth';
import type { Endpoint } from '@nutriva/contracts';
import { type Db, newId, newReference, type Store } from '@nutriva/db';
import type { CommercePolicies, Locale, RuntimeMode } from '@nutriva/domain';
import type { Providers } from '@nutriva/integrations';
import type { z } from 'zod';
import type { Problem } from './problem.ts';

/** What a host supplies once, when it starts. */
export interface Dependencies {
  readonly mode: RuntimeMode;
  readonly store: Store;
  readonly providers: Providers;
  readonly policies: CommercePolicies;
  readonly clock: () => Date;
  /** Receives failures nobody planned for. It is never given a request body. */
  readonly reportError: (error: unknown, subject: string) => void;
}

/** Everything a use case may touch. Identity and tenant come from the session, never the request. */
export interface Context {
  readonly requestId: string;
  readonly now: Date;
  readonly locale: Locale;
  readonly mode: RuntimeMode;
  readonly actor: Actor;
  /** The open transaction while something is being changed. There is no way around it. */
  readonly db: Db;
  readonly providers: Providers;
  readonly policies: CommercePolicies;
  readonly cartToken: string | null;
  readonly idempotencyKey: string | null;
  /** Names a new record. Fixtures repeat their names, so a reset brings back the same addresses. */
  readonly newId: () => string;
  readonly newReference: (prefix: string) => string;
}

/** Combines what the host supplies with what is known about one request. */
export function contextFor(
  { mode, providers, policies }: Pick<Dependencies, 'mode' | 'providers' | 'policies'>,
  request: Pick<Context, 'db' | 'now' | 'actor'> & Partial<Context>,
): Context {
  const { now } = request;
  return {
    requestId: newId(),
    locale: 'en',
    cartToken: null,
    idempotencyKey: null,
    newId: () => newId(now),
    newReference,
    mode,
    providers,
    policies,
    ...request,
  };
}

/** The system acting by itself. There is no request, no session and no person behind it. */
export function systemContext(dependencies: Dependencies, job: string, db: Db): Context {
  return contextFor(dependencies, { db, now: dependencies.clock(), actor: { kind: 'system', job } });
}

export interface InputOf<Target extends Endpoint> {
  readonly params: z.output<Target['params']>;
  readonly query: z.output<Target['query']>;
  readonly body: z.output<Target['body']>;
}

/**
 * A use case. It **returns** a problem to keep what it has written, such as the replacement for
 * an expired quote. It **throws** a problem to undo everything.
 */
export type Handler<Target extends Endpoint> = (
  context: Context,
  input: InputOf<Target>,
) => Promise<z.input<Target['response']> | Problem>;

/** One handler for every endpoint of a registry. A missing or extra one does not compile. */
export type HandlersOf<Registry extends Record<string, Endpoint>> = {
  readonly [Id in keyof Registry]: Handler<Registry[Id]>;
};
