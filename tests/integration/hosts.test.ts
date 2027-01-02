import type { Api } from '@nutriva/backend';
import { ModeError } from '@nutriva/config';
import { API_PREFIX, coreEndpoints, demoEndpoints, type Endpoint } from '@nutriva/contracts';
import { identity, newId, newToken, sha256 } from '@nutriva/db';
import { idOf } from '@nutriva/test-fixtures';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServerApi } from '../../apps/api/src/app.ts';
import { createDemoApi } from '../../apps/mock-api/src/app.ts';
import { bundleServer, findDemoCode } from '../../scripts/build-server.ts';
import { runNode } from './support/process.ts';
import { World } from './support/world.ts';

let world: World;
beforeAll(async () => {
  world = await World.open();
});
afterAll(() => world.close());

const call = async (api: Api, endpoint: Endpoint, headers: Record<string, string> = {}) => {
  const path = API_PREFIX + endpoint.path.replace(/:\w+/g, () => newId());
  const response = await api.request(path, { method: endpoint.method, headers });
  return { status: response.status, body: await response.json() };
};

describe('the mode of a process', () => {
  it('has to be named, and has to suit the host', async () => {
    const mockApi = 'apps/mock-api/src/main.ts';
    const attempts = [
      [runNode(mockApi, {}), /NUTRIVA_MODE must be one of/],
      [runNode(mockApi, { NUTRIVA_MODE: 'production' }), /runs only in demo mode/],
      [runNode('apps/api/src/main.ts', {}), /NUTRIVA_MODE must be one of/],
      [runNode('apps/api/src/main.ts', { NUTRIVA_MODE: 'demo' }), /runs only in development, staging/],
      [runNode('apps/worker/src/main.ts', { NUTRIVA_MODE: 'production' }), /cannot start.*database/],
      [runNode('scripts/demo.ts', { NUTRIVA_MODE: 'staging' }, 'reset'), /runs only in demo mode/],
    ] as const;
    for (const [attempt, message] of attempts) {
      expect(await attempt.exitCode).toBe(1);
      expect(attempt.output()).toMatch(message);
    }
    const worker = runNode('apps/worker/src/main.ts', { NUTRIVA_MODE: 'demo' });
    expect(await worker.exitCode).toBe(0);
    expect(worker.output()).toMatch(/Not needed in a demo/);
  });

  it('is checked again by the service itself', () => {
    expect(() => createDemoApi({ ...world.dependencies, mode: 'staging' })).toThrow(ModeError);
    expect(() => createServerApi('demo', { dependencies: world.dependencies, missing: [] })).toThrow(
      ModeError,
    );
  });
});

describe('the production host before anything is set up', () => {
  const api = createServerApi('production', { dependencies: null, missing: ['database'] });

  it('is alive but not ready, and says what is missing', async () => {
    expect((await api.request('/health')).status).toBe(200);
    const ready = await api.request('/ready');
    expect(ready.status).toBe(503);
    expect(await ready.json()).toEqual({ status: 'not_ready', mode: 'production', missing: ['database'] });
  });

  it('answers nothing, and has no demo endpoints at all', async () => {
    for (const [id, endpoint] of Object.entries(coreEndpoints)) {
      const { status, body } = await call(api, endpoint);
      expect([status, body.error.code], id).toEqual([503, 'SERVICE_UNAVAILABLE']);
    }
    for (const [id, endpoint] of Object.entries(demoEndpoints)) {
      expect((await call(api, endpoint)).status, id).toBe(404);
    }
  });
});

describe('the production host with a database', () => {
  it('ignores demo sessions and accepts its own', async () => {
    for (const mode of ['development', 'staging', 'production'] as const) {
      const api = createServerApi(mode, { dependencies: { ...world.dependencies, mode }, missing: [] });
      const demoToken = await world.tokenFor('morgan');
      const ask = (token: string) =>
        call(api, coreEndpoints.getIdentity, { authorization: `Bearer ${token}` });
      expect((await ask(demoToken)).body).toMatchObject({
        data: { kind: 'guest' },
        meta: { mode, simulated: false },
      });

      const token = newToken('live');
      await identity.createSession(world.db, {
        id: newId(),
        userId: idOf.user('noor'),
        tokenHash: sha256(token),
        actorKind: 'customer',
        organisationId: null,
        createdAt: world.now,
        expiresAt: new Date(world.now.getTime() + 60_000),
      });
      expect((await ask(token)).body.data.kind).toBe('customer');
      for (const [id, endpoint] of Object.entries(demoEndpoints)) {
        expect((await call(api, endpoint, { authorization: `Bearer ${demoToken}` })).status, id).toBe(404);
      }
    }
  });
});

describe('a production bundle', () => {
  it('contains no demo code, and the check would notice it', async () => {
    const bundle = (entry: string) => bundleServer(entry, 'unused.js', false);
    const [api, worker, mockApi] = await Promise.all([
      bundle('apps/api/src/main.ts'),
      bundle('apps/worker/src/main.ts'),
      bundle('apps/mock-api/src/main.ts'),
    ]);
    expect(findDemoCode(api)).toEqual([]);
    expect(findDemoCode(worker)).toEqual([]);
    // The real service is in there, so an empty bundle cannot pass.
    expect(Object.keys(api.inputs)).toContain('packages/backend/src/modules/checkout.ts');
    expect(Object.keys(worker.inputs)).toContain('packages/backend/src/jobs/runner.ts');
    const found = findDemoCode(mockApi).join('\n');
    for (const part of ['test-fixtures', 'simulated', 'embedded', 'seeding', 'pglite']) {
      expect(found).toContain(part);
    }
  });
});
