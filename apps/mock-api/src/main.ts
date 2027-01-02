import { resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { createJobRunner, type Dependencies } from '@nutriva/backend';
import { readMockApiEnvironment, requireMode } from '@nutriva/config';
import { operations } from '@nutriva/db';
import { openEmbeddedDatabase } from '@nutriva/db/embedded';
import { DEMO_POLICIES } from '@nutriva/domain';
import { createDemoProviders, FIXTURE_VERSION, seedDemo } from '@nutriva/test-fixtures';
import { createDemoApi } from './app.ts';

const HOST = '127.0.0.1';
/** A relative data directory starts here, so every command that opens the demo finds the same one. */
const REPOSITORY = resolve(import.meta.dirname, '../../..');

function fail(error: unknown): never {
  console.error(error instanceof Error ? `${error.name}: ${error.message}` : error);
  process.exit(1);
}

async function start(): Promise<void> {
  const { mode, port, dataDirectory } = readMockApiEnvironment(process.env);
  requireMode(mode, ['demo'], 'mock-api');

  const database = await openEmbeddedDatabase(resolve(REPOSITORY, dataDirectory));
  const dependencies: Dependencies = {
    mode,
    store: database.store,
    providers: createDemoProviders(),
    policies: DEMO_POLICIES,
    clock: () => new Date(),
    reportError: (error, subject) => console.error(`[mock-api] ${subject}`, error),
  };

  const held = (await operations.readEnvironment(database.store.db))?.fixtureVersion;
  if (!held) {
    console.log('[mock-api] Empty database. Loading the fictional data, which takes a few seconds.');
    await database.store.transaction((tx) => seedDemo({ ...dependencies, now: new Date() }, tx));
  } else if (held !== FIXTURE_VERSION) {
    console.log(`[mock-api] The data comes from ${held}. Run "pnpm demo:reset" to load ${FIXTURE_VERSION}.`);
  }

  // The embedded database has one owner, so the demo's background work has to happen in here.
  const runner = createJobRunner(dependencies);
  const server = serve({ fetch: createDemoApi(dependencies).fetch, port, hostname: HOST }, () => {
    runner.start();
    console.log(`[mock-api] http://${HOST}:${port} is ready. Everything in it is simulated.`);
  });

  const close = async (): Promise<void> => {
    server.close();
    await runner.stop();
    await database.close();
  };
  server.on('error', (error) => void close().then(() => fail(error)));
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => void close().then(() => process.exit(0), fail));
  }
}

await start().catch(fail);
