import type { Actor } from '@nutriva/auth';
import { type Context, contextFor, coreHandlers, handleEvent, Problem } from '@nutriva/backend';
import { type CoreEndpointId, coreEndpoints, type ResponseOf } from '@nutriva/contracts';
import { type Db, operations, sha256, stableId } from '@nutriva/db';
import { idOf } from '../ids.ts';
import { PEOPLE, type PersonKey } from '../people.ts';

/** What the history is played with: everything a use case needs except the time and the person. */
export type Stage = Parameters<typeof contextFor>[0] & { readonly now: Date };

/**
 * Something a person, or the system, did in the past. It runs through the same use cases as the
 * live application, so the demo starts with nothing that NUTRIVA could not have produced itself.
 */
export interface Step {
  /** Unique. Every ID that the step creates follows from it. */
  readonly key: string;
  readonly at: Date;
  readonly actor: Actor;
  /** Returns the steps that could only be planned once this one had happened. */
  // biome-ignore lint/suspicious/noConfusingVoidType: most steps lead to nothing further
  readonly run: (context: Context) => Promise<readonly Step[] | void>;
}

const HOUR_MS = 60 * 60 * 1000;
export const hoursBefore = (now: Date, hours: number): Date => new Date(now.getTime() - hours * HOUR_MS);

export const SYSTEM: Actor = { kind: 'system', job: 'fixtures' };

export function actorOf(key: PersonKey): Actor {
  const person = PEOPLE.find((entry) => entry.key === key);
  if (!person) throw new Error(`There is no fixture person called ${key}`);
  const session = { userId: idOf.user(key), sessionId: stableId('fixture-session', key) };
  if (person.staffRole) return { kind: 'staff', roles: [person.staffRole], ...session };
  if (!person.supplier) return { kind: 'customer', ...session };
  return {
    kind: 'supplier',
    role: 'owner',
    supplierId: idOf.supplier(person.supplier),
    organisationId: idOf.organisation(person.supplier),
    ...session,
  };
}

type InputOf<Id extends CoreEndpointId> = {
  readonly params?: Record<string, string>;
  readonly query?: Record<string, unknown>;
  readonly body?: (typeof coreEndpoints)[Id]['body']['_zod']['input'];
};

/** Calls a use case with the checks an HTTP request would get. A refusal stops the seeding. */
export async function perform<Id extends CoreEndpointId>(
  context: Context,
  id: Id,
  input: InputOf<Id>,
): Promise<ResponseOf<Id>> {
  const endpoint = coreEndpoints[id];
  const handler = coreHandlers[id] as unknown as (context: Context, input: unknown) => Promise<unknown>;
  const result = await handler(context, {
    params: endpoint.params.parse(input.params ?? {}),
    query: endpoint.query.parse(input.query ?? {}),
    body: endpoint.body.parse(input.body),
  });
  if (result instanceof Problem) throw result;
  return result as ResponseOf<Id>;
}

/** The same letters and digits that real references use, chosen by the step instead of by chance. */
function stableReference(prefix: string, name: string): string {
  const letters = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
  const digest = Buffer.from(sha256(name), 'hex');
  const text = Array.from({ length: 8 }, (_, index) => letters[(digest[index] ?? 0) % letters.length]);
  return `${prefix}-${text.slice(0, 4).join('')}-${text.slice(4).join('')}`;
}

/** Plays every step in the order in which it happened, together with the reactions to it. */
export async function play(stage: Stage, db: Db, steps: readonly Step[]): Promise<void> {
  const waiting = [...steps];
  const seen = new Set<string>();
  while (waiting.length > 0) {
    waiting.sort((a, b) => a.at.getTime() - b.at.getTime());
    const { key, at, actor, run } = waiting.shift() as Step;
    if (seen.has(key)) throw new Error(`Two fixture steps are called ${key}`);
    if (at > stage.now) throw new Error(`Fixture step ${key} has not happened yet`);
    seen.add(key);

    let created = 0;
    const context = contextFor(stage, {
      db,
      now: at,
      actor,
      requestId: stableId('fixture-request', key),
      newId: () => stableId('fixture-record', key, String(created++)),
      newReference: (prefix) => stableReference(prefix, key),
    });
    try {
      waiting.push(...((await run(context)) ?? []));
      for (let event = await operations.claimNextEvent(db, at); event; ) {
        await handleEvent({ ...context, actor: SYSTEM }, event);
        event = await operations.claimNextEvent(db, at);
      }
    } catch (error) {
      throw new Error(`The fixture step ${key} failed`, { cause: error });
    }
  }
}
