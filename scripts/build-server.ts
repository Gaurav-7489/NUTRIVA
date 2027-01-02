/**
 * Bundles a server host into one file and refuses to do so if any demo code would be inside.
 * Run from an app: node ../../scripts/build-server.ts api
 */
import { resolve } from 'node:path';
import { build, type Metafile } from 'esbuild';

const REPOSITORY = resolve(import.meta.dirname, '..');
const DEMO_CODE = [
  /^apps\/mock-api\//,
  /^packages\/test-fixtures\//,
  /^packages\/integrations\/src\/simulated\//,
  /^packages\/db\/src\/embedded\//,
  /^packages\/db\/src\/repositories\/seeding\.ts$/,
  /\/@electric-sql\/pglite\//,
];

/** Every file that only a demo may contain: fixtures, pretend providers, the embedded database. */
export function findDemoCode({ inputs }: Metafile): string[] {
  return Object.keys(inputs).filter((path) => DEMO_CODE.some((pattern) => pattern.test(path)));
}

export async function bundleServer(entry: string, outfile: string, write = true): Promise<Metafile> {
  const { metafile } = await build({
    absWorkingDir: REPOSITORY,
    entryPoints: [entry],
    outfile,
    write,
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    sourcemap: true,
    metafile: true,
    logLevel: 'warning',
    // Some dependencies still call `require`, which an ES module does not have by itself.
    banner: {
      js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
    },
  });
  return metafile;
}

if (import.meta.main) {
  const app = process.argv[2];
  if (app !== 'api' && app !== 'worker') throw new Error('Usage: node scripts/build-server.ts <api|worker>');
  const outfile = `apps/${app}/dist/main.js`;
  // Checked before anything is written, so a bad bundle never exists.
  const found = findDemoCode(await bundleServer(`apps/${app}/src/main.ts`, outfile, false));
  if (found.length > 0) throw new Error(`The ${app} bundle would contain demo code:\n${found.join('\n')}`);
  const { outputs } = await bundleServer(`apps/${app}/src/main.ts`, outfile);
  console.log(`${outfile}: ${Math.round((outputs[outfile]?.bytes ?? 0) / 1024)} KB, no demo code`);
}
