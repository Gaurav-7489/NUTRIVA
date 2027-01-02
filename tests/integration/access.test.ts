import { type Actor, decideAccess, GUEST, permissionMatrix } from '@nutriva/auth';
import { type Endpoint, endpoints } from '@nutriva/contracts';
import { identity, newId } from '@nutriva/db';
import type { StaffRole } from '@nutriva/domain';
import { idOf, type PersonKey } from '@nutriva/test-fixtures';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { aed, buy, refused, World } from './support/world.ts';

let world: World;
beforeAll(async () => {
  world = await World.open();
});
afterAll(() => world.close());

const session = { userId: newId(), sessionId: newId() };
const staff = (role: StaffRole): Actor => ({ kind: 'staff', roles: [role], ...session });
const supplier: Actor = {
  kind: 'supplier',
  organisationId: newId(),
  supplierId: newId(),
  role: 'owner',
  ...session,
};
/** Everybody who can knock on a door, and what the permission table makes of them. */
const VISITORS: readonly [PersonKey | null, Actor][] = [
  [null, GUEST],
  ['noor', { kind: 'customer', ...session }],
  ['rowan', supplier],
  ['avery', staff('reviewer')],
  ['jordan', staff('operations')],
  ['casey', staff('support')],
  ['robin', staff('analyst')],
  ['morgan', staff('super_admin')],
];
const STATUS = { sign_in_required: 401, forbidden: 403 } as const;

describe('every endpoint', () => {
  it('turns away whoever may not use it, before it looks at the request', async () => {
    const wrong: string[] = [];
    let refusals = 0;
    for (const [person, actor] of VISITORS) {
      const headers: Record<string, string> = person
        ? { authorization: `Bearer ${await world.tokenFor(person)}` }
        : {};
      for (const [id, endpoint] of Object.entries(endpoints) as [string, Endpoint][]) {
        const decision = decideAccess(actor, endpoint.access);
        if (decision === 'allowed') continue;
        const path = endpoint.path.replace(/:\w+/g, () => newId());
        const response = await world.send(path, { method: endpoint.method, headers });
        refusals += 1;
        if (response.status !== STATUS[decision]) {
          wrong.push(`${person ?? 'guest'} ${id}: ${response.status}, expected ${STATUS[decision]}`);
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(refusals).toBeGreaterThan(250);
  });

  it('answers a mistake in the same shape: unknown address, wrong method, bad body', async () => {
    const read = async (path: string, init?: RequestInit) => {
      const response = await world.send(path, init);
      const { error } = (await response.json()) as { error: { code: string; requestId: string } };
      expect(error.requestId).toBe(response.headers.get('x-request-id'));
      return [response.status, error.code];
    };
    const json = { 'content-type': 'application/json' };
    expect(await read('/nowhere')).toEqual([404, 'NOT_FOUND']);
    expect(await read('/products', { method: 'DELETE' })).toEqual([405, 'METHOD_NOT_ALLOWED']);
    expect(await read('/search', { method: 'POST', headers: json, body: '{' })).toEqual([
      400,
      'VALIDATION_FAILED',
    ]);
    expect(await read('/search', { method: 'POST', body: '{"query":"tofu"}' })).toEqual([
      400,
      'VALIDATION_FAILED',
    ]);
    const huge = JSON.stringify({ query: 'x'.repeat(300_000) });
    expect(await read('/search', { method: 'POST', headers: json, body: huge })).toEqual([
      413,
      'PAYLOAD_TOO_LARGE',
    ]);
  });
});

describe('a supplier', () => {
  it('cannot see or touch anything that belongs to another supplier', async () => {
    const [rowan, imani, noor] = [await world.as('rowan'), await world.as('imani'), await world.as('noor')];
    const order = await buy(noor, 'marina', [['marrow-mint', 'egg-whites:500', 1]]);
    const supplierOrderId = order.supplierOrders[0]?.id ?? '';
    const evidenceId = (await imani('useSampleLabel', { body: { sampleLabelId: 'pistachio-yoghurt' } })).data
      .evidenceId;
    const job = (await imani('startExtraction', { body: { evidenceId } })).data;
    await world.settle();
    const draft = (await imani('createSubmission', { body: { extractionJobId: job.id } })).data;
    const offerId = idOf.offer('marrow-mint', 'egg-whites:500');
    const note = 'Somebody else is asking';
    const expectedVersion = draft.version;

    const attempts = {
      getSubmission: rowan('getSubmission', { params: { id: draft.id } }),
      updateSubmission: rowan('updateSubmission', {
        params: { id: draft.id },
        body: { expectedVersion, content: draft.content },
      }),
      submitSubmission: rowan('submitSubmission', { params: { id: draft.id }, body: { expectedVersion } }),
      createFromVariant: rowan('createSubmission', { body: { variantId: draft.variantId } }),
      createFromReading: rowan('createSubmission', { body: { extractionJobId: job.id } }),
      createFromEvidence: rowan('createSubmission', {
        body: { evidenceId, content: { ...draft.content, gtin: null, productName: 'Something else' } },
      }),
      getExtraction: rowan('getExtraction', { params: { id: job.id } }),
      startExtraction: rowan('startExtraction', { body: { evidenceId } }),
      getSupplierOrder: rowan('getSupplierOrder', { params: { id: supplierOrderId } }),
      transitionSupplierOrder: rowan('transitionSupplierOrder', {
        params: { id: supplierOrderId },
        body: { expectedStatus: 'awaiting_acceptance', nextStatus: 'rejected', reason: note },
      }),
      updateOffer: rowan('updateOffer', {
        params: { id: offerId },
        body: { expectedVersion: 1, price: aed(1) },
      }),
      updateStock: rowan('updateStock', { params: { id: offerId }, body: { onHand: 0 } }),
    };
    for (const [name, attempt] of Object.entries(attempts)) {
      expect((await refused(attempt)).code, name).toBe('NOT_FOUND');
    }
    const file = await world.send(`/evidence/${evidenceId}/content`, {
      headers: { authorization: `Bearer ${await world.tokenFor('rowan')}` },
    });
    expect(file.status).toBe(404);

    // Nothing has changed for its owner.
    expect((await imani('getSubmission', { params: { id: draft.id } })).data).toEqual(draft);
    const untouched = (await imani('getSupplierOrder', { params: { id: supplierOrderId } })).data;
    expect(untouched.status).toBe('awaiting_acceptance');
  });

  it('finds only its own records in every list', async () => {
    for (const [person, key] of [
      ['rowan', 'tidewell'],
      ['elif', 'lantern-lentil'],
    ] as const) {
      const client = await world.as(person);
      const orders = (await client('listSupplierOrders', {})).data.items;
      const submissions = (await client('listSubmissions', {})).data.items;
      expect(orders.length).toBeGreaterThan(0);
      expect(submissions.length).toBeGreaterThan(0);
      expect(new Set([...orders, ...submissions].map((record) => record.supplier.id))).toEqual(
        new Set([idOf.supplier(key)]),
      );
      const skus = (await client('listSupplierOffers', {})).data.items.map((offer) => offer.sku.slice(0, 3));
      expect(new Set(skus)).toEqual(new Set([key.slice(0, 3).toUpperCase()]));
    }
  });

  it('cannot name its own organisation in a request', async () => {
    const rowan = await world.as('rowan');
    const body = {
      variantId: idOf.variant('halloumi:225'),
      sku: 'SNEAKY',
      price: aed(1),
      onHand: 1,
      supplierId: idOf.supplier('marrow-mint'),
    };
    const { code, fieldErrors } = await refused(rowan('createOffer', { body }));
    expect(code).toBe('VALIDATION_FAILED');
    expect(Object.values(fieldErrors).flat().join()).toMatch(/supplierId/);
  });

  it('never learns who the customer is', async () => {
    const rowan = await world.as('rowan');
    const text = JSON.stringify((await rowan('listSupplierOrders', {})).data);
    for (const key of ['noor', 'lina', 'omar', 'sami'] as const) {
      expect(text).not.toContain(idOf.user(key));
      expect(text.toLowerCase()).not.toContain(`${key}@example.com`);
    }
    expect(text).not.toMatch(/Haddad|Castellan|Lindqvist/);
  });

  it('can still look, but put nothing forward, while it is suspended', async () => {
    const dana = await world.as('dana');
    const overview = (await dana('getSupplierOverview', {})).data;
    expect(overview.supplier).toMatchObject({ status: 'suspended' });
    expect(overview.supplier.statusReason).toMatch(/cold chain/);
    const { evidenceId } = (await dana('useSampleLabel', { body: { sampleLabelId: 'chilli-edamame' } })).data;
    expect((await refused(dana('startExtraction', { body: { evidenceId } }))).code).toBe('FORBIDDEN');
    const variantId = idOf.variant('laban:250');
    expect((await refused(dana('createSubmission', { body: { variantId } }))).code).toBe('FORBIDDEN');
  });
});

describe('a customer', () => {
  it('cannot open or confirm somebody else’s order', async () => {
    const [noor, omar] = [await world.as('noor'), await world.as('omar')];
    const order = (await noor('listOrders', {})).data.items.find((entry) => entry.status === 'delivered');
    const id = order?.id ?? '';
    const detail = (await noor('getOrder', { params: { id } })).data;
    const supplierOrderId = detail.supplierOrders[0]?.id ?? '';
    expect((await refused(omar('getOrder', { params: { id } }))).code).toBe('NOT_FOUND');
    expect((await refused(omar('confirmReceipt', { params: { id, supplierOrderId } }))).code).toBe(
      'NOT_FOUND',
    );
    expect((await noor('getOrder', { params: { id } })).data).toEqual(detail);
  });
});

describe('staff', () => {
  it('see in their overview only the work their role may do', async () => {
    const tasksOf = async (person: PersonKey) =>
      (await (await world.as(person))('getAdminOverview', {})).data.tasks.map((task) => task.kind);
    expect(await tasksOf('avery')).toEqual(['review_products', 'publish_products']);
    expect(await tasksOf('casey')).toEqual([]);
    expect(await tasksOf('morgan')).toHaveLength(8);
    expect(permissionMatrix().find(({ role }) => role === 'support')?.permissions).toEqual([
      'overview.read',
      'order.read',
    ]);
  });
});

describe('a label on file', () => {
  it('opens for its supplier and for reviewers, and cannot run anything in a browser', async () => {
    const rowan = await world.as('rowan');
    const { evidenceId } = (await rowan('useSampleLabel', { body: { sampleLabelId: 'vanilla-whey' } })).data;
    const open = async (person: PersonKey) =>
      world.send(`/evidence/${evidenceId}/content`, {
        headers: { authorization: `Bearer ${await world.tokenFor(person)}` },
      });
    const own = await open('rowan');
    expect(own.status).toBe(200);
    expect(own.headers.get('content-type')).toBe('image/svg+xml');
    expect(own.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(own.headers.get('cache-control')).toBe('private, no-store');
    expect(await own.text()).toContain('<svg');
    expect((await open('avery')).status).toBe(200);
    for (const person of ['imani', 'noor', 'casey', 'robin'] as const) {
      expect((await open(person)).status, person).toBe(404);
    }
  });
});

describe('a session', () => {
  it('stops working after signing out and after twelve hours', async () => {
    const own = await World.open();
    const signIn = async () => {
      const { token } = (await own.guest()('signInAsPersona', { body: { personaId: 'noor' } })).data;
      return own.guest({ authorization: `Bearer ${token}` });
    };
    const [first, second] = [await signIn(), await signIn()];
    await first('signOut', {});
    expect((await first('getIdentity', {})).data).toEqual({ kind: 'guest' });
    expect((await refused(first('listOrders', {}))).code).toBe('SIGN_IN_REQUIRED');

    expect((await second('getIdentity', {})).data).toMatchObject({ kind: 'customer', name: 'Noor Haddad' });
    own.passHours(12.1);
    expect((await second('getIdentity', {})).data).toEqual({ kind: 'guest' });
    await own.close();
  });

  it('never leaves its token in the database', async () => {
    const token = await world.tokenFor('noor');
    const dump = JSON.stringify(await world.db.selectFrom('identity.sessions').selectAll().execute());
    expect(dump).not.toContain(token);
    expect(await identity.findSession(world.db, token, world.now)).toBeUndefined();
  });
});
