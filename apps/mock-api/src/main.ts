import { serve } from '@hono/node-server';
import { createJobRunner } from '@nutriva/backend';
import { readMockApiEnvironment } from '@nutriva/config';
import { FIXTURE_VERSION } from '@nutriva/test-fixtures';
import { createDemoApi } from './app.ts';
import { openDemoStore } from './store.ts';

/** Never reachable from another machine: whoever can call it can become anybody in the demo. */
const HOST = '127.0.0.1';

function fail(error: unknown): never {
  console.error(error instanceof Error ? `${error.name}: ${error.message}` : error);
  process.exit(1);
}

async function start(): Promise<void> {
  const environment = readMockApiEnvironment(process.env);
  const { database, dependencies, fixtureVersion, seed } = await openDemoStore(environment);
  if (!fixtureVersion) {
    console.log('[mock-api] Empty database. Loading the fictional data, which takes a few seconds.');
    await seed();
  } else if (fixtureVersion !== FIXTURE_VERSION) {
    console.log(
      `[mock-api] This is ${fixtureVersion} data. Run "pnpm demo:reset" to load ${FIXTURE_VERSION}.`,
    );
  }

  // The embedded database has one owner, so the demo's background work has to happen in here.
  const runner = createJobRunner(dependencies);
  const { port } = environment;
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
