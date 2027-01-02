import { serve } from '@hono/node-server';
import { provision } from '@nutriva/backend';
import { readServerEnvironment } from '@nutriva/config';
import { createServerApi } from './app.ts';

function start(): void {
  const environment = readServerEnvironment(process.env);
  const { mode, port, host } = environment;
  const provisioning = provision(environment);
  const api = createServerApi(mode, provisioning);
  const server = serve({ fetch: api.fetch, port, hostname: host }, () => {
    console.log(`[api] Listening on port ${port} in ${mode} mode.`);
    if (!provisioning.dependencies) {
      console.warn(`[api] Closed to everyone. Not set up yet: ${provisioning.missing.join(', ')}.`);
    }
  });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => server.close());
}

try {
  start();
} catch (error) {
  console.error(error instanceof Error ? `${error.name}: ${error.message}` : error);
  process.exitCode = 1;
}
