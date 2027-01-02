import {
  type Api,
  coreHandlers,
  createApi,
  mountEndpoints,
  Problem,
  type Provisioning,
} from '@nutriva/backend';
import { requireMode } from '@nutriva/config';
import { API_PREFIX, coreEndpoints } from '@nutriva/contracts';
import type { RuntimeMode } from '@nutriva/domain';

const reportError = (error: unknown, subject: string): void => console.error(`[api] ${subject}`, error);

/**
 * The service outside the demo. It has no demo endpoints, and it answers nothing until it has real
 * dependencies: an empty or made-up catalogue would be worse than none.
 */
export function createServerApi(mode: RuntimeMode, { dependencies, missing }: Provisioning): Api {
  requireMode(mode, ['development', 'staging', 'production'], 'api');
  const api = createApi(dependencies ?? { mode, reportError });
  api.get('/health', (http) => http.json({ status: 'ok', mode }));
  api.get('/ready', (http) =>
    dependencies
      ? http.json({ status: 'ready', mode })
      : http.json({ status: 'not_ready', mode, missing }, 503),
  );
  if (dependencies) {
    mountEndpoints(api, coreEndpoints, coreHandlers, dependencies);
    return api;
  }
  for (const { method, path } of Object.values(coreEndpoints)) {
    api.on(method, API_PREFIX + path, () => {
      throw new Problem('SERVICE_UNAVAILABLE', 'This environment has not been set up yet');
    });
  }
  return api;
}
