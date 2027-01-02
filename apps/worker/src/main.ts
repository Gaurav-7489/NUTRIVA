import { createJobRunner, provision } from '@nutriva/backend';
import { capabilitiesFor, readServerEnvironment } from '@nutriva/config';

function start(): void {
  const environment = readServerEnvironment(process.env);
  if (capabilitiesFor(environment.mode).simulatedProviders) {
    console.log('[worker] Not needed in a demo. The mock API owns the database and does this work itself.');
    return;
  }
  const { dependencies, missing } = provision(environment);
  if (!dependencies) throw new Error(`The worker cannot start. Not set up yet: ${missing.join(', ')}.`);

  const runner = createJobRunner(dependencies);
  runner.start();
  console.log(`[worker] Running in ${environment.mode} mode.`);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void runner.stop());
}

try {
  start();
} catch (error) {
  console.error(error instanceof Error ? `${error.name}: ${error.message}` : error);
  process.exitCode = 1;
}
