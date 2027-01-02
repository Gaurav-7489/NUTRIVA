import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { API_PREFIX, createApiClient } from '@nutriva/contracts';
import { describe, expect, it } from 'vitest';
import { findFreePort, type Running, runNode } from './support/process.ts';

const MOCK_API = 'apps/mock-api/src/main.ts';
const WANTED = 'Lupin beans in brine, please';

/** Gives a test its own port and its own empty data directory, and cleans up behind it. */
async function withDemo(work: (demo: Demo) => Promise<void>): Promise<void> {
  const parent = mkdtempSync(join(tmpdir(), 'nutriva-demo-'));
  const started: Running[] = [];
  const port = await findFreePort();
  const env = {
    NUTRIVA_MODE: 'demo',
    MOCK_API_PORT: String(port),
    MOCK_API_DATA_DIR: join(parent, 'demo'),
  };
  const baseUrl = `http://127.0.0.1:${port}${API_PREFIX}`;
  const guest = createApiClient({ baseUrl });
  const start = (script: string, ...parameters: string[]) => {
    const running = runNode(script, env, ...parameters);
    started.push(running);
    return running;
  };
  try {
    await work({
      start,
      serve: async () => {
        const running = start(MOCK_API);
        await running.saying('is ready');
        return running;
      },
      ask: async () => {
        await guest('requestProduct', { body: { wanted: WANTED } });
      },
      readRequests: async () => {
        const { token } = (await guest('signInAsPersona', { body: { personaId: 'jordan' } })).data;
        const jordan = createApiClient({ baseUrl, headers: { authorization: `Bearer ${token}` } });
        return (await jordan('listProductRequests', {})).data.items.map((request) => request.wanted);
      },
    });
  } finally {
    await Promise.all(started.map((running) => running.kill('SIGKILL')));
    rmSync(parent, { recursive: true });
  }
}

interface Demo {
  readonly start: (script: string, ...parameters: string[]) => Running;
  readonly serve: () => Promise<Running>;
  readonly ask: () => Promise<void>;
  readonly readRequests: () => Promise<string[]>;
}

describe.concurrent('the demo database on disk', { timeout: 90_000 }, () => {
  it('keeps every change, even when the process is killed', () =>
    withDemo(async ({ start, serve, ask, readRequests }) => {
      const first = await serve();
      expect(first.output()).toContain('Loading the fictional data');
      const before = await readRequests();
      await ask();

      // A second process would corrupt the files, so it is turned away.
      const second = start(MOCK_API);
      expect(await second.exitCode).toBe(1);
      expect(second.output()).toContain('DatabaseInUseError');

      await first.kill('SIGKILL');
      const restarted = await serve();
      expect(restarted.output()).not.toContain('Loading the fictional data');
      expect(await readRequests()).toEqual([WANTED, ...before]);
      expect(await restarted.kill('SIGTERM')).toBe(0);
    }));

  it('starts over on request, whether or not the API is running', () =>
    withDemo(async ({ start, serve, ask, readRequests }) => {
      // With nobody else using the files, the command opens them itself.
      const offline = start('scripts/demo.ts', 'reset');
      expect(await offline.exitCode, offline.output()).toBe(0);
      const running = await serve();
      expect(running.output()).not.toContain('Loading the fictional data');
      const before = await readRequests();
      await ask();

      const seed = start('scripts/demo.ts', 'seed');
      expect(await seed.exitCode, seed.output()).toBe(0);
      expect(await readRequests()).toContain(WANTED);

      const reset = start('scripts/demo.ts', 'reset');
      expect(await reset.exitCode, reset.output()).toBe(0);
      expect(await readRequests()).toEqual(before);
    }));
});
