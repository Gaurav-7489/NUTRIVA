import { openAsBlob } from 'node:fs';
import { createJobRunner, type Dependencies, type JobRunner } from '@nutriva/backend';
import {
  API_PREFIX,
  type ApiClient,
  ApiError,
  type Cart,
  createApiClient,
  HEADERS,
  type Quote,
  type ResponseOf,
} from '@nutriva/contracts';
import { identity, newId, newToken, sha256 } from '@nutriva/db';
import { createMemoryDatabase, type EmbeddedDatabase } from '@nutriva/db/embedded';
import { type BasketStrategy, DEMO_POLICIES } from '@nutriva/domain';
import {
  createDemoProviders,
  idOf,
  PEOPLE,
  type PersonKey,
  type SupplierKey,
  type ZoneKey,
} from '@nutriva/test-fixtures';
import { expect, inject } from 'vitest';
import { createDemoApi } from '../../../apps/mock-api/src/app.ts';
import { NOW } from './snapshot.ts';

export { NOW };

type Headers = Record<string, string>;
export type Line = readonly [supplier: SupplierKey, variantKey: string, quantity: number];

const HOUR_MS = 60 * 60 * 1000;

/** A private copy of the demo, reached through its real HTTP interface. */
export class World {
  readonly database: EmbeddedDatabase;
  readonly dependencies: Dependencies;
  readonly runner: JobRunner;
  /** Failures nobody planned for. A test that expects some takes them out again. */
  readonly reported: string[] = [];
  readonly #api: ReturnType<typeof createDemoApi>;
  #now = NOW;

  private constructor(database: EmbeddedDatabase, changes: Partial<Dependencies>) {
    this.database = database;
    this.dependencies = {
      mode: 'demo',
      store: database.store,
      providers: createDemoProviders(),
      policies: DEMO_POLICIES,
      clock: () => this.#now,
      reportError: (error, subject) => this.reported.push(`${subject}: ${error}`),
      ...changes,
    };
    this.runner = createJobRunner(this.dependencies);
    this.#api = createDemoApi(this.dependencies);
  }

  static async open(changes: Partial<Dependencies> = {}): Promise<World> {
    return new World(await createMemoryDatabase(await openAsBlob(inject('snapshot'))), changes);
  }

  get db() {
    return this.database.store.db;
  }

  get now(): Date {
    return this.#now;
  }

  /** Moves the clock that every use case and every job reads. */
  passHours(hours: number): void {
    this.#now = new Date(this.#now.getTime() + hours * HOUR_MS);
  }

  send(path: string, init?: RequestInit): Promise<Response> {
    return Promise.resolve(this.#api.request(API_PREFIX + path, init));
  }

  guest(headers: Headers = {}): ApiClient {
    return createApiClient({
      baseUrl: API_PREFIX,
      headers,
      fetch: (input, init) => Promise.resolve(this.#api.request(input as string, init)),
    });
  }

  /** A session for anybody in the fixtures, without going through a sign-in screen. */
  async as(key: PersonKey, headers: Headers = {}): Promise<ApiClient> {
    return this.guest({ authorization: `Bearer ${await this.tokenFor(key)}`, ...headers });
  }

  async tokenFor(key: PersonKey): Promise<string> {
    const person = PEOPLE.find((entry) => entry.key === key);
    const token = newToken('demo');
    await identity.createSession(this.db, {
      id: newId(),
      userId: idOf.user(key),
      tokenHash: sha256(token),
      actorKind: person?.staffRole ? 'staff' : person?.supplier ? 'supplier' : 'customer',
      organisationId: person?.supplier ? idOf.organisation(person.supplier) : null,
      createdAt: this.#now,
      expiresAt: new Date(this.#now.getTime() + 30 * 24 * HOUR_MS),
    });
    return token;
  }

  /** Lets the background work catch up, as the demo does by itself every half second. */
  settle(): Promise<void> {
    return this.runner.drain();
  }

  async close(): Promise<void> {
    await this.database.close();
    expect(this.reported).toEqual([]);
  }
}

/** The refusal that a request ends with. Anything else, success included, fails the test. */
export async function refused(request: Promise<unknown>): Promise<ApiError> {
  try {
    await request;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error('The request was accepted');
}

export const aed = (amount: number) => ({ amountMinor: Math.round(amount * 100), currency: 'AED' as const });

/** Puts lines in the signed-in customer's own cart. */
export async function fillCart(customer: ApiClient, lines: readonly Line[]): Promise<Cart> {
  let { cart } = (await customer('createCart', {})).data;
  for (const [supplier, variantKey, quantity] of lines) {
    const body = { offerId: idOf.offer(supplier, variantKey), quantity, expectedVersion: cart.version };
    cart = (await customer('addCartItem', { params: { id: cart.id }, body })).data;
  }
  return cart;
}

export async function quoteFor(
  customer: ApiClient,
  cart: Cart,
  zone: ZoneKey,
  strategy: BasketStrategy = 'as_selected',
): Promise<Quote> {
  const body = { cartId: cart.id, cartVersion: cart.version, zoneId: idOf.zone(zone), strategy };
  return (await customer('createQuote', { body })).data;
}

export async function confirm(
  customer: ApiClient,
  quote: Quote,
  idempotencyKey: string = newId(),
): Promise<ResponseOf<'confirmQuote'>> {
  const body = { quoteId: quote.id, acceptedTermsVersion: quote.termsVersion };
  return (await customer('confirmQuote', { body, idempotencyKey })).data;
}

/** From an empty cart to a confirmed order. */
export async function buy(customer: ApiClient, zone: ZoneKey, lines: readonly Line[]) {
  return confirm(customer, await quoteFor(customer, await fillCart(customer, lines), zone));
}

export const tokenHeader = (cartToken: string): Headers => ({ [HEADERS.cartToken]: cartToken });
