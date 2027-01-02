/** Loads or restores the fictional data. Run: pnpm demo:seed or pnpm demo:reset */
import { readMockApiEnvironment } from '@nutriva/config';
import { API_PREFIX, createApiClient } from '@nutriva/contracts';
import { DatabaseInUseError } from '@nutriva/db/embedded';
import { openDemoStore } from '../apps/mock-api/src/store.ts';

const command = process.argv[2];
// These commands exist for the demo only, so they choose that mode. Any other one is refused.
const environment = readMockApiEnvironment({
  ...process.env,
  NUTRIVA_MODE: process.env.NUTRIVA_MODE || 'demo',
});

/** The running mock API owns the database, so the reset goes through it like any other request. */
async function resetThroughApi(): Promise<void> {
  const options = { baseUrl: `http://127.0.0.1:${environment.port}${API_PREFIX}`, timeoutMs: 60_000 };
  const { token } = (await createApiClient(options)('signInAsPersona', { body: { personaId: 'morgan' } }))
    .data;
  await createApiClient({ ...options, headers: { authorization: `Bearer ${token}` } })('resetDemo', {});
}

async function run(): Promise<void> {
  if (command !== 'seed' && command !== 'reset') {
    throw new Error('Usage: node scripts/demo.ts <seed|reset>');
  }
  const keep = 'The demo data is already there. "pnpm demo:reset" starts over.';
  try {
    const { database, fixtureVersion, seed } = await openDemoStore(environment);
    try {
      if (command === 'seed' && fixtureVersion) return console.log(keep);
      await seed();
    } finally {
      await database.close();
    }
  } catch (error) {
    if (!(error instanceof DatabaseInUseError)) throw error;
    // A running mock API has always loaded the data before it answers.
    if (command === 'seed') return console.log(keep);
    await resetThroughApi();
  }
  console.log('The demo data is back at its starting point. Everybody is signed out.');
}

await run().catch((error: unknown) => {
  console.error(error instanceof Error ? `${error.name}: ${error.message}` : error);
  process.exitCode = 1;
});
