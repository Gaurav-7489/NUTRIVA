import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { resolve } from 'node:path';

const REPOSITORY = resolve(import.meta.dirname, '../../..');

export interface Running {
  /** Everything it has printed so far. */
  readonly output: () => string;
  /** Resolves as soon as it prints this, and fails if it ends first. */
  readonly saying: (text: string) => Promise<void>;
  readonly exitCode: Promise<number | null>;
  readonly kill: (signal: NodeJS.Signals) => Promise<number | null>;
}

/** Starts a real process with only the environment that is given here. */
export function runNode(script: string, env: Record<string, string>, ...parameters: string[]): Running {
  const child: ChildProcess = spawn(process.execPath, [script, ...parameters], {
    cwd: REPOSITORY,
    env: { PATH: process.env.PATH ?? '', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  const collect = (chunk: Buffer) => {
    output += chunk.toString();
  };
  child.stdout?.on('data', collect);
  child.stderr?.on('data', collect);
  const exitCode = once(child, 'close').then(([code]) => code as number | null);
  return {
    output: () => output,
    exitCode,
    saying: async (text) => {
      let hasEnded = false;
      void exitCode.then(() => {
        hasEnded = true;
      });
      while (!output.includes(text)) {
        if (hasEnded) throw new Error(`${script} ended without saying "${text}":\n${output}`);
        await new Promise((resume) => setTimeout(resume, 20));
      }
    },
    kill: (signal) => {
      child.kill(signal);
      return exitCode;
    },
  };
}

export async function findFreePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  server.close();
  if (!address || typeof address === 'string') throw new Error('No port');
  return address.port;
}
