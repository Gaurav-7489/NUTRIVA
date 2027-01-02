import type { ApiClient } from '@nutriva/contracts';
import { createMemoryDatabase } from '@nutriva/db/embedded';
import { DEMO_POLICIES } from '@nutriva/domain';
import { createDemoProviders, PERSONAS, SCENARIOS, seedDemo } from '@nutriva/test-fixtures';
import { describe, expect, it } from 'vitest';
import { buy, refused, World } from './support/world.ts';

const signIn = async (world: World, personaId: string): Promise<ApiClient> => {
  const { token } = (await world.guest()('signInAsPersona', { body: { personaId } })).data;
  return world.guest({ authorization: `Bearer ${token}` });
};

describe('signing in to the demo', () => {
  it('works for every persona, in the application it belongs to', async () => {
    const world = await World.open();
    const kinds = { storefront: 'customer', supplier: 'supplier', admin: 'staff' } as const;
    const personas = (await world.guest()('listPersonas', {})).data.items;
    expect(personas.map((persona) => persona.id)).toEqual(PERSONAS.map((persona) => persona.id));
    for (const { id, app, name } of personas) {
      const identity = (await (await signIn(world, id))('getIdentity', {})).data;
      expect(identity).toMatchObject({ kind: kinds[app], name });
    }
    expect((await refused(signIn(world, 'nobody'))).code).toBe('NOT_FOUND');
    await world.close();
  });

  it('accepts only made-up contacts, and shows the code instead of sending it', async () => {
    const world = await World.open();
    const guest = world.guest();
    for (const contact of ['someone@gmail.com', '+971501234567', 'me@example.com.evil.test', '0501234567']) {
      expect((await refused(guest('requestOtp', { body: { contact } }))).code, contact).toBe(
        'DEMO_CONTACT_REQUIRED',
      );
    }
    for (const contact of ['Noor@Example.com', '050 000 0101', '00971500000101']) {
      const { challengeId, demoCode: code } = (await guest('requestOtp', { body: { contact } })).data;
      const { identity } = (await guest('confirmOtp', { body: { challengeId, code } })).data;
      expect(identity, contact).toMatchObject({ kind: 'customer', name: 'Noor Haddad' });
      const again = await refused(guest('confirmOtp', { body: { challengeId, code } }));
      expect(again.code).toBe('CODE_INCORRECT');
    }
    const stored = await world.db.selectFrom('identity.otpChallenges').selectAll().execute();
    expect(stored.every((challenge) => challenge.codeHash.length === 64)).toBe(true);
    await world.close();
  });

  it('stops somebody who guesses codes or asks for too many', async () => {
    const world = await World.open();
    const guest = world.guest();
    const ask = async () => (await guest('requestOtp', { body: { contact: 'guess@example.com' } })).data;
    const { challengeId, demoCode: code } = await ask();
    const wrong = code === '000000' ? '111111' : '000000';
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const body = { challengeId, code: wrong };
      expect((await refused(guest('confirmOtp', { body }))).code).toBe('CODE_INCORRECT');
    }
    // The right code comes too late.
    expect((await refused(guest('confirmOtp', { body: { challengeId, code } }))).code).toBe(
      'TOO_MANY_ATTEMPTS',
    );
    for (let count = 1; count < 5; count += 1) await ask();
    expect((await refused(ask())).code).toBe('TOO_MANY_ATTEMPTS');
    world.passHours(1.01);
    const fresh = await ask();
    world.passHours(0.2);
    const late = { challengeId: fresh.challengeId, code: fresh.demoCode };
    expect((await refused(guest('confirmOtp', { body: late }))).code).toBe('CODE_INCORRECT');
    await world.close();
  });
});

describe('a demo reset', () => {
  it('brings back the same data under the same addresses, and signs everybody out', async () => {
    const world = await World.open();
    const ids = async (client: ApiClient) =>
      (await client('listOrders', { query: { limit: 48 } })).data.items.map(
        ({ id, number, total, status }) => [id, number, total.amountMinor, status],
      );
    const noor = await world.as('noor');
    const before = await ids(noor);
    await buy(noor, 'marina', [['tidewell', 'tahini:600', 1]]);
    expect(await ids(noor)).toHaveLength(before.length + 1);
    const revision = (await noor('getSystemStatus', {})).data.revision;

    expect((await refused(noor('resetDemo', {}))).code).toBe('FORBIDDEN');
    const jordan = await world.as('jordan');
    const result = (await jordan('resetDemo', {})).data;
    expect(result.fixtureVersion).toMatch(/^demo-fixtures-/);

    expect((await noor('getIdentity', {})).data).toEqual({ kind: 'guest' });
    expect(await ids(await world.as('noor'))).toEqual(before);
    expect((await noor('getSystemStatus', {})).data.revision).not.toBe(revision);
    await world.close();
  });

  it('works on any day of the week and at any hour', async () => {
    const database = await createMemoryDatabase();
    const stage = { mode: 'demo', providers: createDemoProviders(), policies: DEMO_POLICIES } as const;
    const counts = new Set<string>();
    for (const now of ['2026-03-06T19:59:00Z', '2026-03-08T03:30:00Z']) {
      await database.store.transaction((tx) => seedDemo({ ...stage, now: new Date(now) }, tx));
      const { rows } = await database.raw.query<{ status: string; count: number }>(
        'select status, count(*) from commerce.supplier_orders group by status order by status',
      );
      counts.add(JSON.stringify(rows));
    }
    expect(counts.size).toBe(1);
    await database.close();
  });
});

describe('the walkthroughs', () => {
  it('are offered in the language of the reader', async () => {
    const world = await World.open();
    const arabic = world.guest({ 'accept-language': 'ar-AE' });
    const items = (await arabic('listScenarios', {})).data.items;
    expect(items.map((item) => item.title)).toEqual(SCENARIOS.map((scenario) => scenario.title[1]));
    await world.close();
  });
});
