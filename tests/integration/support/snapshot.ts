import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createMemoryDatabase } from '@nutriva/db/embedded';
import { DEMO_POLICIES } from '@nutriva/domain';
import { createDemoProviders, seedDemo } from '@nutriva/test-fixtures';
import type { TestProject } from 'vitest/node';

/** Noon on a Wednesday in Dubai. Nothing in these tests depends on the day they run. */
export const NOW = new Date('2026-03-04T08:00:00.000Z');

declare module 'vitest' {
  interface ProvidedContext {
    snapshot: string;
  }
}

/** Seeds once. Every test file opens its own copy, which takes a fraction of a second. */
export default async function setup(project: TestProject) {
  const database = await createMemoryDatabase();
  const stage = {
    mode: 'demo',
    providers: createDemoProviders(),
    policies: DEMO_POLICIES,
    now: NOW,
  } as const;
  await database.store.transaction((tx) => seedDemo(stage, tx));
  const file = join(mkdtempSync(join(tmpdir(), 'nutriva-')), 'demo.tar');
  const dump = await database.raw.dumpDataDir('none');
  writeFileSync(file, new Uint8Array(await dump.arrayBuffer()));
  await database.close();
  project.provide('snapshot', file);
  return () => rmSync(dirname(file), { recursive: true });
}
