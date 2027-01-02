/** Writes docs/openapi.json and the endpoint table in docs/API_SPEC.md. Run: pnpm generate:api */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { coreEndpoints, demoEndpoints, type Endpoint } from '@nutriva/contracts';
import { buildOpenApiDocument } from '@nutriva/contracts/openapi';

const DOCS = join(import.meta.dirname, '../docs');
const START = '<!-- endpoints:start -->';
const END = '<!-- endpoints:end -->';

const accessLabel = ({ access }: Endpoint) =>
  access.kind === 'staff' ? `staff: \`${access.permission}\`` : access.kind;

function table(endpoints: Record<string, Endpoint>): string {
  const byTag = Map.groupBy(Object.entries(endpoints), ([, endpoint]) => endpoint.tag);
  return [...byTag]
    .map(([tag, entries]) =>
      [
        `### ${tag}`,
        '',
        '| Endpoint | Access | Behaviour |',
        '|---|---|---|',
        ...entries.map(([, e]) => `| \`${e.method} ${e.path}\` | ${accessLabel(e)} | ${e.summary} |`),
      ].join('\n'),
    )
    .join('\n\n');
}

export function renderOpenApi(): string {
  return `${JSON.stringify(buildOpenApiDocument(), null, 1)}\n`;
}

/** Replaces the generated block and leaves the prose around it alone. */
export function renderApiSpec(current: string): string {
  const [before, rest] = current.split(START);
  const after = rest?.split(END)[1];
  if (before === undefined || after === undefined)
    throw new Error(`docs/API_SPEC.md needs ${START} and ${END}`);
  return `${before}${START}\n\n${table({ ...coreEndpoints, ...demoEndpoints })}\n\n${END}${after}`;
}

if (import.meta.main) {
  writeFileSync(join(DOCS, 'openapi.json'), renderOpenApi());
  const spec = join(DOCS, 'API_SPEC.md');
  writeFileSync(spec, renderApiSpec(readFileSync(spec, 'utf8')));
  console.log('Wrote docs/openapi.json and docs/API_SPEC.md');
}
