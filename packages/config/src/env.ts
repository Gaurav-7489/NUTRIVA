import type { RuntimeMode } from '@nutriva/domain';
import { z } from 'zod';
import { parseMode } from './mode.ts';

export type Environment = Readonly<Record<string, string | undefined>>;

export class EnvironmentError extends Error {
  override readonly name = 'EnvironmentError';
}

const port = z.coerce.number().int().min(1).max(65_535);
const isLoopback = (hostname: string) => ['localhost', '127.0.0.1', '[::1]'].includes(hostname);

const webSchema = z.object({
  /** Reachable from the web server only. Browsers never call the API directly. */
  NUTRIVA_API_URL: z.url({ protocol: /^https?$/ }).transform((url) => url.replace(/\/+$/, '')),
});

const mockApiSchema = z.object({
  MOCK_API_PORT: port.default(4000),
  MOCK_API_DATA_DIR: z.string().min(1).default('.data/demo'),
});

const serverSchema = z.object({
  PORT: port.default(4100),
  HOST: z.string().min(1).default('0.0.0.0'),
  DATABASE_URL: z.string().min(1).optional(),
});

/** Names the variable and the rule. It never repeats the value, which could be a secret. */
function parse<Schema extends z.ZodType>(schema: Schema, env: Environment): z.output<Schema> {
  // An empty line in a .env file means "not set".
  const given = Object.fromEntries(
    Object.entries(env).filter(([, value]) => value !== undefined && value !== ''),
  );
  const result = schema.safeParse(given);
  if (result.success) return result.data;
  const problems = result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
  throw new EnvironmentError(`Invalid environment. ${problems.join('; ')}`);
}

export interface WebEnvironment {
  readonly mode: RuntimeMode;
  readonly apiUrl: string;
}

export function readWebEnvironment(env: Environment): WebEnvironment {
  const mode = parseMode(env.NUTRIVA_MODE);
  const { NUTRIVA_API_URL: apiUrl } = parse(webSchema, env);
  const { protocol, hostname } = new URL(apiUrl);
  const isLive = mode === 'staging' || mode === 'production';
  if (isLive && (protocol !== 'https:' || isLoopback(hostname))) {
    throw new EnvironmentError(`NUTRIVA_API_URL must be a public https address in ${mode} mode.`);
  }
  return { mode, apiUrl };
}

export interface MockApiEnvironment {
  readonly mode: RuntimeMode;
  readonly port: number;
  readonly dataDirectory: string;
}

export function readMockApiEnvironment(env: Environment): MockApiEnvironment {
  const mode = parseMode(env.NUTRIVA_MODE);
  const parsed = parse(mockApiSchema, env);
  return { mode, port: parsed.MOCK_API_PORT, dataDirectory: parsed.MOCK_API_DATA_DIR };
}

export interface ServerEnvironment {
  readonly mode: RuntimeMode;
  readonly port: number;
  readonly host: string;
  readonly databaseUrl: string | null;
}

export function readServerEnvironment(env: Environment): ServerEnvironment {
  const mode = parseMode(env.NUTRIVA_MODE);
  const parsed = parse(serverSchema, env);
  return { mode, port: parsed.PORT, host: parsed.HOST, databaseUrl: parsed.DATABASE_URL ?? null };
}
