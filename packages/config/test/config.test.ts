import { RUNTIME_MODES } from '@nutriva/domain';
import { describe, expect, it } from 'vitest';
import {
  capabilitiesFor,
  EnvironmentError,
  ModeError,
  parseMode,
  readMockApiEnvironment,
  readServerEnvironment,
  readWebEnvironment,
  requireMode,
} from '../src/index.ts';

describe('runtime modes (SEC-02)', () => {
  it('refuses to guess a mode', () => {
    for (const value of [undefined, '', 'prod', 'DEMO', ' demo']) {
      expect(() => parseMode(value)).toThrow(ModeError);
    }
  });

  it('gives demo powers to demo alone', () => {
    for (const mode of RUNTIME_MODES) {
      const { demoIdentity, reset, simulatedProviders } = capabilitiesFor(mode);
      expect([demoIdentity, reset, simulatedProviders]).toEqual(Array(3).fill(mode === 'demo'));
    }
  });

  it('keeps every live capability off in every mode', () => {
    for (const mode of RUNTIME_MODES) {
      expect(capabilitiesFor(mode)).toMatchObject({
        livePayments: false,
        liveMessaging: false,
        liveOrders: false,
      });
    }
  });

  it('stops a host that is started in the wrong mode', () => {
    expect(() => requireMode('production', ['demo'], 'mock-api')).toThrow(/mock-api runs only in demo mode/);
    expect(() => requireMode('demo', ['demo'], 'mock-api')).not.toThrow();
  });
});

describe('environment', () => {
  const web = { NUTRIVA_MODE: 'demo', NUTRIVA_API_URL: 'http://127.0.0.1:4000/api/v1/' };

  it('reads and tidies valid settings', () => {
    expect(readWebEnvironment(web)).toEqual({ mode: 'demo', apiUrl: 'http://127.0.0.1:4000/api/v1' });
    expect(readMockApiEnvironment({ NUTRIVA_MODE: 'demo', MOCK_API_PORT: '' })).toMatchObject({ port: 4000 });
    expect(readServerEnvironment({ NUTRIVA_MODE: 'staging' })).toMatchObject({ databaseUrl: null });
  });

  it.each(['http://api.example.com', 'https://localhost:4000', 'https://127.0.0.1'])(
    'refuses %s as a production API address',
    (NUTRIVA_API_URL) => {
      expect(() => readWebEnvironment({ NUTRIVA_MODE: 'production', NUTRIVA_API_URL })).toThrow(
        EnvironmentError,
      );
    },
  );

  it('names the broken variable without printing its value', () => {
    const secret = 'ftp://user:hunter2@example.com';
    expect(() => readWebEnvironment({ ...web, NUTRIVA_API_URL: secret })).toThrow(/NUTRIVA_API_URL/);
    expect(() => readWebEnvironment({ ...web, NUTRIVA_API_URL: secret })).not.toThrow(/hunter2/);
  });
});
