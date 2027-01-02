import { RUNTIME_MODES, type RuntimeMode } from '@nutriva/domain';

/** What a runtime mode may do. Code asks for a capability and never compares mode names. */
export interface Capabilities {
  /** Persona sign-in, the demo code shown on screen, and demo routes. */
  readonly demoIdentity: boolean;
  /** Wiping and reseeding the database. */
  readonly reset: boolean;
  /** Label reader, payment, messaging and supplier feeds that only pretend. */
  readonly simulatedProviders: boolean;
  /** Real money, real messages and real orders. Each needs an approved gate: see docs/ROADMAP.md. */
  readonly livePayments: boolean;
  readonly liveMessaging: boolean;
  readonly liveOrders: boolean;
}

const LIVE_OFF = { livePayments: false, liveMessaging: false, liveOrders: false } as const;
const DEMO_ONLY = { demoIdentity: true, reset: true, simulatedProviders: true, ...LIVE_OFF } as const;
const LOCKED = { demoIdentity: false, reset: false, simulatedProviders: false, ...LIVE_OFF } as const;

const CAPABILITIES: Readonly<Record<RuntimeMode, Capabilities>> = {
  demo: DEMO_ONLY,
  development: LOCKED,
  staging: LOCKED,
  production: LOCKED,
};

export function capabilitiesFor(mode: RuntimeMode): Capabilities {
  return CAPABILITIES[mode];
}

export class ModeError extends Error {
  override readonly name = 'ModeError';
}

/** There is no default. A process that does not know its mode must not start. */
export function parseMode(value: string | undefined): RuntimeMode {
  const mode = RUNTIME_MODES.find((entry) => entry === value);
  if (!mode) {
    throw new ModeError(
      `NUTRIVA_MODE must be one of ${RUNTIME_MODES.join(', ')}. Received: ${value ?? 'nothing'}`,
    );
  }
  return mode;
}

export function requireMode(actual: RuntimeMode, allowed: readonly RuntimeMode[], host: string): void {
  if (!allowed.includes(actual)) {
    throw new ModeError(`${host} runs only in ${allowed.join(', ')} mode. NUTRIVA_MODE is ${actual}.`);
  }
}
