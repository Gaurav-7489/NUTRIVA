import { requireActor } from '@nutriva/auth';
import {
  type Api,
  coreHandlers,
  createApi,
  type Dependencies,
  found,
  type HandlersOf,
  mountEndpoints,
} from '@nutriva/backend';
import { requireMode } from '@nutriva/config';
import { coreEndpoints, demoEndpoints } from '@nutriva/contracts';
import { FIXTURE_VERSION, SCENARIOS, saveLabel, seedDemo, UPLOADABLE_LABELS } from '@nutriva/test-fixtures';
import { inLocale, signInHandlers } from './sign-in.ts';

const demoHandlers: HandlersOf<typeof demoEndpoints> = {
  ...signInHandlers,

  resetDemo: async (context) => {
    await seedDemo(context, context.db);
    return { fixtureVersion: FIXTURE_VERSION, seededAt: context.now.toISOString() };
  },

  listScenarios: async (context) => ({
    items: SCENARIOS.map(({ id, title, steps }) => ({
      id,
      title: inLocale(context, title),
      steps: steps.map((step) => inLocale(context, step)),
    })),
  }),

  listSampleLabels: async (context) => ({
    items: UPLOADABLE_LABELS.map(({ id, title, description }) => ({
      id,
      title: inLocale(context, title),
      description: inLocale(context, description),
    })),
  }),

  useSampleLabel: async (context, { body }) => {
    const { supplierId } = requireActor(context.actor, 'supplier');
    const { id: labelId, printed } = found(
      UPLOADABLE_LABELS.find((label) => label.id === body.sampleLabelId),
      'Sample label',
    );
    const id = context.newId();
    await saveLabel(context.db, { id, labelId, supplierId, label: printed, at: context.now });
    return { evidenceId: id };
  },
};

/** The same service as the production host, plus the endpoints that only a demo may have. */
export function createDemoApi(dependencies: Dependencies): Api {
  requireMode(dependencies.mode, ['demo'], 'mock-api');
  const api = createApi(dependencies);
  mountEndpoints(api, coreEndpoints, coreHandlers, dependencies);
  mountEndpoints(api, demoEndpoints, demoHandlers, dependencies);
  return api;
}
